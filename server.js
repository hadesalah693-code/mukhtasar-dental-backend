import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';

import authRoutes from './routes/auth.js';
import syncRoutes from './routes/sync.js';
import licenseRoutes from './routes/license.js';
import backupRoutes from './routes/backups.js';

const fastify = Fastify({ logger: true });

await fastify.register(cors, {
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
});

await fastify.register(jwt, {
  secret: process.env.JWT_SECRET,
});

fastify.decorate('authenticate', async (request, reply) => {
  try {
    await request.jwtVerify();
  } catch (err) {
    reply.send(err);
  }
});

fastify.setErrorHandler((error, request, reply) => {
  const statusCode = error.statusCode || 500;

  let code = error.code || 'INTERNAL_ERROR';
  if (error.validation) code = 'VALIDATION_ERROR';

  if (statusCode >= 500) {
    fastify.log.error(error);
  }

  reply.status(statusCode).send({
    error: {
      code,
      message: error.message || 'An unexpected error occurred.',
    },
  });
});

fastify.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

fastify.register(authRoutes, { prefix: '/v1/auth' });
fastify.register(syncRoutes, { prefix: '/v1/sync' });
fastify.register(licenseRoutes, { prefix: '/v1/license' });
fastify.register(backupRoutes, { prefix: '/v1/backups' });

try {
  await fastify.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' });
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}
