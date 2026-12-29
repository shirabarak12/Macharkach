import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { GoogleResult, GoogleStatus } from '../../shared/google';
import { transaction, type Db } from '../db';
import { HttpError } from '../errors';
import { consentUrl, exchangeCode, GoogleError, revoke } from '../google/client';
import { googleClient, seal, unseal } from '../google/config';
import { sealPurpose, syncGoogle } from '../google/sync';
import { isOnline } from '../online';
import { AttemptLimiter } from '../rate-limit';
import { currentUser, readCookie, startSession } from '../sessions';

const COOKIE = 'macharkach_google';
const MINUTES = 10;

/** What this browser went to Google for. It waits in a sealed cookie, so an answer that another browser asked for is refused. */
const visitSchema = z.object({ purpose: z.enum(['calendar', 'link', 'login']), userId: z.string().nullable(), state: z.string(), nonce: z.string(), verifier: z.string(), until: z.number() });
type Visit = z.infer<typeof visitSchema>;
const callbackQuery = z.object({ code: z.string().max(2000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() });
const refreshBody = z.strictObject({ force: z.boolean() });

const random = () => randomBytes(32).toString('base64url');
const sameSite = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isOnline() ? '; Secure' : ''}`;
const redirectUri = (req: FastifyRequest) => `${isOnline() ? 'https' : 'http'}://${req.headers.host}/api/google/callback`;

export function googleRoutes(app: FastifyInstance, pool: Db) {
  const refreshes = new AttemptLimiter(pool, 'google', 30, 10 * 60);

  const signedIn = async (req: FastifyRequest) => {
    const user = await currentUser(pool, req);
    if (!user) throw new HttpError(401, 'not_signed_in');
    return user.id;
  };

  const status = async (userId: string): Promise<GoogleStatus> => {
    const { rows } = await pool.query<{ sign_in: boolean; email: string | null; state: 'active' | 'expired'; failed: boolean; synced_at: string | null }>(
      `select u.google_sub is not null as sign_in, c.email, c.state, c.failed, c.synced_at
       from auth.users u left join public.google_connections c on c.user_id = u.id where u.id = $1`,
      [userId],
    );
    const r = rows[0];
    return {
      available: googleClient() !== null,
      signIn: r?.sign_in ?? false,
      calendar: r?.email ? { email: r.email, state: r.state, failed: r.failed, synced_at: r.synced_at } : null,
    };
  };

  /** The address at Google to go to now. */
  const leave = (req: FastifyRequest, reply: FastifyReply, purpose: Visit['purpose'], userId: string | null) => {
    const client = googleClient();
    if (!client) throw new HttpError(503, 'google_unavailable');
    const visit: Visit = { purpose, userId, state: random(), nonce: random(), verifier: random(), until: Date.now() + MINUTES * 60_000 };
    reply.header('set-cookie', sameSite(seal(client, 'visit', JSON.stringify(visit)), MINUTES * 60));
    const challenge = createHash('sha256').update(visit.verifier).digest('base64url');
    return { url: consentUrl(client, { redirectUri: redirectUri(req), state: visit.state, nonce: visit.nonce, challenge, calendar: purpose === 'calendar' }) };
  };

  // For the sign-in screen, before anyone is known.
  app.get('/api/google/available', () => ({ available: googleClient() !== null }));
  app.post('/api/google/login', (req, reply) => leave(req, reply, 'login', null));

  app.get('/api/google', async (req) => status(await signedIn(req)));
  app.post('/api/google/connect', async (req, reply) => leave(req, reply, 'calendar', await signedIn(req)));
  app.post('/api/google/link', async (req, reply) => leave(req, reply, 'link', await signedIn(req)));

  // ---- Back from Google. A page of the browser, so every ending is a screen of the app. ----
  app.get('/api/google/callback', async (req, reply) => {
    const client = googleClient();
    const raw = readCookie(req, COOKIE);
    const opened = client && raw ? unseal(client, 'visit', raw) : null;
    const visit = opened ? visitSchema.parse(JSON.parse(opened)) : null;
    reply.header('set-cookie', sameSite('', 0));
    const me = await currentUser(pool, req);
    const end = (result: GoogleResult) => reply.redirect(me && visit?.purpose !== 'login' ? `/settings/google?result=${result}` : `/auth?google=${result}`);
    const query = callbackQuery.safeParse(req.query);
    if (!client || !visit || visit.until < Date.now() || !query.success || query.data.state !== visit.state) return end('failed');
    if (query.data.error === 'access_denied') return end('cancelled');
    if (!query.data.code) return end('failed');
    // The account that left for Google must still be the one that is signed in here.
    if (visit.purpose !== 'login' && me?.id !== visit.userId) return end('failed');

    let answer;
    try {
      answer = await exchangeCode(client, { code: query.data.code, verifier: visit.verifier, redirectUri: redirectUri(req), nonce: visit.nonce });
    } catch (err) {
      if (!(err instanceof GoogleError)) throw err;
      console.error('Google sign-in:', err.message);
      return end('failed');
    }

    if (visit.purpose === 'login') {
      // Only an account that was connected from inside. An equal email address proves nothing here: addresses are not checked.
      const { rows } = await pool.query<{ id: string }>('select id from auth.users where google_sub = $1 and blocked_at is null', [answer.sub]);
      if (!rows[0]) return end('unknown');
      await startSession(pool, reply, rows[0].id);
      return reply.redirect('/');
    }
    const userId = visit.userId ?? '';
    if (visit.purpose === 'link') {
      try {
        await pool.query('update auth.users set google_sub = $2 where id = $1', [userId, answer.sub]);
      } catch (err) {
        if ((err as { code?: string }).code === '23505') return end('taken');
        throw err;
      }
      return end('linked');
    }
    const { email, refreshToken } = answer;
    if (!answer.calendar) return end('no_calendar');
    if (!refreshToken) return end('failed');
    await transaction(pool, async (tx) => {
      await tx.query('delete from public.google_connections where user_id = $1', [userId]);
      const { rows } = await tx.query<{ id: string }>('insert into public.google_connections (user_id, email) values ($1, $2) returning id', [userId, email]);
      await tx.query('insert into private.google_tokens (connection_id, refresh_token) values ($1, $2)', [rows[0]?.id, seal(client, sealPurpose(userId), refreshToken)]);
    });
    await syncGoogle(pool, userId, true);
    return end('connected');
  });

  /** From the app itself every few minutes, or from the button (force). The answer says what really happened. */
  app.post('/api/google/refresh', async (req) => {
    const userId = await signedIn(req);
    const { force } = refreshBody.parse(req.body);
    if (force && !(await refreshes.allow(userId))) throw new HttpError(429, 'too_many_attempts');
    const asked = await syncGoogle(pool, userId, force);
    return { asked, ...(await status(userId)) };
  });

  /** Removes everything from here even when Google does not answer. */
  app.post('/api/google/disconnect', async (req) => {
    const userId = await signedIn(req);
    const { rows } = await pool.query<{ refresh_token: string }>(
      `with old as (select t.refresh_token from private.google_tokens t join public.google_connections c on c.id = t.connection_id where c.user_id = $1),
       gone as (delete from public.google_connections where user_id = $1)
       select refresh_token from old`,
      [userId],
    );
    const client = googleClient();
    const token = client && rows[0] ? unseal(client, sealPurpose(userId), rows[0].refresh_token) : null;
    return { revoked: token ? await revoke(token) : rows.length === 0 };
  });

  app.post('/api/google/unlink', async (req) => {
    await pool.query('update auth.users set google_sub = null where id = $1', [await signedIn(req)]);
    return { ok: true };
  });
}
