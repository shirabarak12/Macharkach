import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { emailSchema, signInSchema, signUpSchema } from '../../shared/contracts';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../shared/legal';
import type { Db } from '../db';
import { HttpError } from '../errors';
import { hashPassword, verifyPassword } from '../password';
import { isOnline } from '../online';
import { AttemptLimiter } from '../rate-limit';
import { currentUser, endSession, startSession } from '../sessions';

const signUpBody = signUpSchema.and(z.object({ timezone: z.string().max(64).optional() }));

export function authRoutes(app: FastifyInstance, pool: Db) {
  const perAccount = new AttemptLimiter(pool, 'login', 10, 15 * 60);
  const perAddress = new AttemptLimiter(pool, 'login-ip', 60, 15 * 60);

  app.get('/api/auth/me', async (req) => ({ user: await currentUser(pool, req) }));

  app.post('/api/auth/login', async (req, reply) => {
    const input = signInSchema.parse(req.body);
    const email = emailSchema.parse(input.email).toLowerCase();
    // Vercel writes this header itself, so a visitor cannot invent an address.
    const ip = isOnline() ? String(req.headers['x-vercel-forwarded-for'] ?? 'unknown') : null;
    if ((ip && !(await perAddress.allow(ip))) || !(await perAccount.allow(email))) throw new HttpError(429, 'too_many_attempts');
    const { rows } = await pool.query<{ id: string; email: string; role: string; password_hash: string | null; blocked: boolean }>(
      'select id, email, role, password_hash, blocked_at is not null as blocked from auth.users where email = $1',
      [email],
    );
    const user = rows[0];
    const ok = await verifyPassword(input.password, user?.password_hash);
    // Wrong password, unknown address and blocked account all look the same.
    if (!user || !ok || user.blocked) throw new HttpError(401, 'invalid_credentials');
    await perAccount.clear(email);
    await startSession(pool, reply, user.id);
    return { user: { id: user.id, email: user.email, role: user.role } };
  });

  app.post('/api/auth/signup', async (req, reply) => {
    // On the internet only the administrator adds accounts.
    if (isOnline()) throw new HttpError(403, 'signup_closed');
    const input = signUpBody.parse(req.body);
    const meta = { terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION, adult_confirmed: true, timezone: input.timezone };
    const { rows } = await pool
      .query<{ id: string; email: string; role: string }>(
        `insert into auth.users (email, password_hash, raw_user_meta_data) values ($1, $2, $3) returning id, email, role`,
        [input.email.toLowerCase(), await hashPassword(input.password), JSON.stringify(meta)],
      )
      .catch((err: { code?: string }) => {
        // Do not say that the address is taken.
        if (err.code === '23505') throw new HttpError(400, 'signup_failed');
        throw err;
      });
    const user = rows[0];
    if (!user) throw new HttpError(500, 'server_error');
    await startSession(pool, reply, user.id);
    return reply.status(201).send({ user });
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await endSession(pool, req, reply);
    return { ok: true };
  });
}
