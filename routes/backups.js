import { supabase } from '../lib/supabase.js';
import { createError } from '../lib/errors.js';

const MAX_BACKUPS = 10;

export default async function backupRoutes(fastify) {
  fastify.post('/', {
    onRequest: [fastify.authenticate],
    schema: {
      body: {
        type: 'object',
        required: ['payload'],
        properties: {
          payload: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    const { clinicId } = request.user;
    const { payload } = request.body;

    const { data: newBackup, error: insertError } = await supabase
      .from('backups')
      .insert({ clinic_id: clinicId, payload })
      .select('id, created_at')
      .single();

    if (insertError) throw insertError;

    const { data: allBackups, error: listError } = await supabase
      .from('backups')
      .select('id')
      .eq('clinic_id', clinicId)
      .order('created_at', { ascending: false });

    if (listError) throw listError;

    if (allBackups.length > MAX_BACKUPS) {
      const toDelete = allBackups.slice(MAX_BACKUPS).map((b) => b.id);
      const { error: deleteError } = await supabase
        .from('backups')
        .delete()
        .in('id', toDelete);
      if (deleteError) throw deleteError;
    }

    reply.status(201).send({ id: newBackup.id, createdAt: newBackup.created_at });
  });

  fastify.get('/', {
    onRequest: [fastify.authenticate],
  }, async (request, reply) => {
    const { clinicId } = request.user;

    const { data: backups, error } = await supabase
      .from('backups')
      .select('id, created_at')
      .eq('clinic_id', clinicId)
      .order('created_at', { ascending: false });

    if (error) throw error;

    reply.send({ backups });
  });
}
