import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { supabase } from '../lib/supabase.js';
import { createError } from '../lib/errors.js';

const SALT_ROUNDS = 12;
const REFRESH_TOKEN_BYTES = 40;
const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

function generateRefreshToken() {
  return crypto.randomBytes(REFRESH_TOKEN_BYTES).toString('hex');
}

function refreshTokenExpiry() {
  return new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS).toISOString();
}

export default async function authRoutes(fastify) {
  fastify.post('/register', {
    schema: {
      body: {
        type: 'object',
        required: ['clinicName', 'email', 'password'],
        properties: {
          clinicName: { type: 'string', minLength: 1 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
        },
      },
    },
  }, async (request, reply) => {
    const { clinicName, email, password } = request.body;

    const { data: existing } = await supabase
      .from('clinics')
      .select('id')
      .eq('email', email)
      .maybeSingle();

    if (existing) {
      throw createError('An account with this email already exists.', 409, 'EMAIL_ALREADY_EXISTS');
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const { data: clinic, error } = await supabase
      .from('clinics')
      .insert({ name: clinicName, email, password_hash: passwordHash })
      .select('id, name, email')
      .single();

    if (error) throw error;

    reply.status(201).send({ clinic });
  });

  fastify.post('/login', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string' },
          password: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    const { email, password } = request.body;

    const { data: clinic } = await supabase
      .from('clinics')
      .select('id, name, email, password_hash')
      .eq('email', email)
      .maybeSingle();

    const credentialsError = createError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');

    if (!clinic) throw credentialsError;

    const passwordMatch = await bcrypt.compare(password, clinic.password_hash);
    if (!passwordMatch) throw credentialsError;

    const accessToken = fastify.jwt.sign(
      { clinicId: clinic.id, email: clinic.email },
      { expiresIn: ACCESS_TOKEN_EXPIRY }
    );

    const refreshToken = generateRefreshToken();

    const { error: tokenError } = await supabase
      .from('refresh_tokens')
      .insert({ clinic_id: clinic.id, token: refreshToken, expires_at: refreshTokenExpiry() });

    if (tokenError) throw tokenError;

    reply.send({
      accessToken,
      refreshToken,
      clinic: { id: clinic.id, name: clinic.name, email: clinic.email },
    });
  });

  fastify.post('/refresh', {
    schema: {
      body: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    const { refreshToken } = request.body;

    const { data: tokenRecord } = await supabase
      .from('refresh_tokens')
      .select('id, clinic_id, expires_at')
      .eq('token', refreshToken)
      .maybeSingle();

    if (!tokenRecord) {
      throw createError('Invalid or expired refresh token.', 401, 'INVALID_REFRESH_TOKEN');
    }

    if (new Date(tokenRecord.expires_at) < new Date()) {
      await supabase.from('refresh_tokens').delete().eq('id', tokenRecord.id);
      throw createError('Refresh token has expired. Please log in again.', 401, 'REFRESH_TOKEN_EXPIRED');
    }

    // RTR: revoke the used token immediately before issuing a new one
    await supabase.from('refresh_tokens').delete().eq('id', tokenRecord.id);

    const { data: clinic } = await supabase
      .from('clinics')
      .select('id, email')
      .eq('id', tokenRecord.clinic_id)
      .maybeSingle();

    if (!clinic) {
      throw createError('Clinic not found.', 404, 'CLINIC_NOT_FOUND');
    }

    const newAccessToken = fastify.jwt.sign(
      { clinicId: clinic.id, email: clinic.email },
      { expiresIn: ACCESS_TOKEN_EXPIRY }
    );

    const newRefreshToken = generateRefreshToken();

    const { error: tokenError } = await supabase
      .from('refresh_tokens')
      .insert({ clinic_id: clinic.id, token: newRefreshToken, expires_at: refreshTokenExpiry() });

    if (tokenError) throw tokenError;

    reply.send({ accessToken: newAccessToken, refreshToken: newRefreshToken });
  });

  fastify.post('/logout', {
    onRequest: [fastify.authenticate],
    schema: {
      body: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: { type: 'string' },
        },
      },
    },
  }, async (request, reply) => {
    const { refreshToken } = request.body;
    const { clinicId } = request.user;

    await supabase
      .from('refresh_tokens')
      .delete()
      .eq('token', refreshToken)
      .eq('clinic_id', clinicId);

    reply.status(204).send();
  });
}
