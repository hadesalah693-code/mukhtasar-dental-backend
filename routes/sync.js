import { supabase } from '../lib/supabase.js';
import { createError } from '../lib/errors.js';

async function requireSyncHeaders(request) {
  const deviceId = request.headers['x-device-id'];
  const appVersion = request.headers['x-app-version'];

  if (!deviceId || !appVersion) {
    throw createError(
      'X-Device-Id and X-App-Version headers are required.',
      400,
      'MISSING_HEADERS'
    );
  }
}

export default async function syncRoutes(fastify) {
  fastify.post('/push', {
    onRequest: [fastify.authenticate],
    preHandler: requireSyncHeaders,
    schema: {
      querystring: {
        type: 'object',
        properties: {
          force: { type: 'string', enum: ['true', 'false'] },
        },
      },
      body: {
        type: 'object',
        required: ['payload', 'baseVersion'],
        properties: {
          payload: { type: 'string' },
          baseVersion: { type: 'integer', minimum: 0 },
        },
      },
    },
  }, async (request, reply) => {
    const { clinicId } = request.user;
    const { payload, baseVersion } = request.body;
    const force = request.query.force === 'true';
    const deviceId = request.headers['x-device-id'];
    const appVersion = request.headers['x-app-version'];

    const { data: current } = await supabase
      .from('sync_data')
      .select('id, version')
      .eq('clinic_id', clinicId)
      .maybeSingle();

    const dbVersion = current?.version ?? 0;

    if (!force && baseVersion < dbVersion) {
      throw createError(
        `Sync conflict: client baseVersion (${baseVersion}) is behind server version (${dbVersion}). Use ?force=true to overwrite.`,
        409,
        'SYNC_CONFLICT'
      );
    }

    const newVersion = dbVersion + 1;
    const now = new Date().toISOString();

    if (current) {
      const { error } = await supabase
        .from('sync_data')
        .update({ payload, version: newVersion, device_id: deviceId, app_version: appVersion, updated_at: now })
        .eq('id', current.id);
      if (error) throw error;
    } else {
      const { error } = await supabase
        .from('sync_data')
        .insert({ clinic_id: clinicId, payload, version: newVersion, device_id: deviceId, app_version: appVersion });
      if (error) throw error;
    }

    reply.send({ version: newVersion });
  });

  fastify.get('/pull', {
    onRequest: [fastify.authenticate],
    preHandler: requireSyncHeaders,
    schema: {
      querystring: {
        type: 'object',
        required: ['sinceVersion'],
        properties: {
          sinceVersion: { type: 'integer', minimum: 0 },
        },
      },
    },
  }, async (request, reply) => {
    const { clinicId } = request.user;
    const sinceVersion = request.query.sinceVersion;

    const { data: current, error } = await supabase
      .from('sync_data')
      .select('payload, version, updated_at')
      .eq('clinic_id', clinicId)
      .maybeSingle();

    if (error) throw error;

    if (!current || current.version <= sinceVersion) {
      return reply.status(204).send();
    }

    reply.send({
      payload: current.payload,
      version: current.version,
      updatedAt: current.updated_at,
    });
  });
}
