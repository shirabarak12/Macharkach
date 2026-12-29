import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from './db';
import { isOnline } from './online';

const COOKIE = 'macharkach_session';
const DAYS = 30;

export type SessionUser = { id: string; email: string; role: 'user' | 'admin' };

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function readCookie(req: FastifyRequest, wanted: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === wanted && value) return value;
  }
  return null;
}

const readToken = (req: FastifyRequest) => readCookie(req, COOKIE);

// "Secure" only online: on this computer the address is http://localhost.
const setCookie = (reply: FastifyReply, value: string, maxAge: number) =>
  reply.header('set-cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isOnline() ? '; Secure' : ''}`);

/** Only the hash of the token is stored, so a copy of the database cannot be used to sign in. */
export async function startSession(pool: Db, reply: FastifyReply, userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `insert into private.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))`,
    [hash(token), userId, DAYS],
  );
  setCookie(reply, token, DAYS * 24 * 60 * 60);
}

export async function endSession(pool: Db, req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = readToken(req);
  if (token) await pool.query('delete from private.sessions where token_hash = $1', [hash(token)]);
  setCookie(reply, '', 0);
}

export async function currentUser(pool: Db, req: FastifyRequest): Promise<SessionUser | null> {
  const token = readToken(req);
  if (!token) return null;
  const { rows } = await pool.query<SessionUser>(
    `select u.id, u.email, u.role from private.sessions s join auth.users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now() and u.blocked_at is null`,
    [hash(token)],
  );
  return rows[0] ?? null;
}
