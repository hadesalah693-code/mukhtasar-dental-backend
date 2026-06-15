import { supabase } from '../lib/supabase.js';
import { createError } from '../lib/errors.js';

export default async function licenseRoutes(fastify) {
  fastify.post('/activate', {
    onRequest: [fastify.authenticate],
    schema: {
      body: {
        type: 'object',
        required: ['key'],
        properties: {
          key: { type: 'string', minLength: 1 },
        },
      },
    },
  }, async (request, reply) => {
    const { clinicId } = request.user;
    const { key } = request.body;

    const { data: license } = await supabase
      .from('licenses')
      .select('id, key, tier, expires_at, used_by')
      .eq('key', key)
      .maybeSingle();

    if (!license) {
      throw createError('License key not found.', 404, 'LICENSE_NOT_FOUND');
    }

    if (license.used_by && license.used_by !== clinicId) {
      throw createError('This license key is already in use by another clinic.', 409, 'LICENSE_ALREADY_USED');
    }

    if (license.used_by === clinicId) {
      throw createError('This license key is already activated on your account.', 409, 'LICENSE_ALREADY_ACTIVATED');
    }

    if (new Date(license.expires_at) < new Date()) {
      throw createError('This license key has expired.', 402, 'LICENSE_EXPIRED');
    }

    const [{ error: licenseError }, { error: clinicError }] = await Promise.all([
      supabase
        .from('licenses')
        .update({ used_by: clinicId })
        .eq('id', license.id),
      supabase
        .from('clinics')
        .update({ tier: license.tier, license_key: key, license_expires_at: license.expires_at })
        .eq('id', clinicId),
    ]);

    if (licenseError) throw licenseError;
    if (clinicError) throw clinicError;

    reply.send({
      tier: license.tier,
      expiresAt: license.expires_at,
      message: 'License activated successfully.',
    });
  });

  fastify.get('/me', {
    onRequest: [fastify.authenticate],
  }, async (request, reply) => {
    const { clinicId } = request.user;

    const { data: clinic, error } = await supabase
      .from('clinics')
      .select('tier, license_key, license_expires_at')
      .eq('id', clinicId)
      .maybeSingle();

    if (error) throw error;
    if (!clinic) throw createError('Clinic not found.', 404, 'CLINIC_NOT_FOUND');

    const isExpired = clinic.license_expires_at
      ? new Date(clinic.license_expires_at) < new Date()
      : false;

    reply.send({
      tier: clinic.tier || 'free',
      licenseKey: clinic.license_key || null,
      expiresAt: clinic.license_expires_at || null,
      isActive: !!clinic.license_key && !isExpired,
      isExpired,
    });
  });
}
