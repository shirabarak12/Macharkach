import { transaction, type Db } from '../db';
import { freshAccessToken, GoogleError, readEvents } from './client';
import { googleClient, unseal, type GoogleClient } from './config';

const DAY_MS = 86_400_000;
/** Two months back and a year ahead. */
const BACK = 62;
const AHEAD = 366;
/** While the app is open it asks every few minutes, from every tab. Google is asked once. */
const FRESH_SECONDS = 4 * 60;

export const sealPurpose = (userId: string) => `calendar:${userId}`;

async function readAll(client: GoogleClient | null, userId: string, sealed: string) {
  const refreshToken = client && unseal(client, sealPurpose(userId), sealed);
  if (!refreshToken) throw new GoogleError('expired', 'the saved permission cannot be opened');
  const now = Date.now();
  return readEvents(await freshAccessToken(client, refreshToken), new Date(now - BACK * DAY_MS), new Date(now + AHEAD * DAY_MS));
}

/**
 * Brings the events again. The old ones stay until new ones arrive, and a failure is written down, never hidden.
 * Returns whether Google was asked.
 */
export async function syncGoogle(pool: Db, userId: string, force: boolean): Promise<boolean> {
  const { rows } = await pool.query<{ id: string }>(
    `update public.google_connections set tried_at = now()
     where user_id = $1 and state = 'active' and ($2 or tried_at is null or tried_at < now() - make_interval(secs => $3)) returning id`,
    [userId, force, FRESH_SECONDS],
  );
  const id = rows[0]?.id;
  if (!id) return false;
  const token = await pool.query<{ refresh_token: string }>('select refresh_token from private.google_tokens where connection_id = $1', [id]);
  try {
    const events = await readAll(googleClient(), userId, token.rows[0]?.refresh_token ?? '');
    await transaction(pool, async (tx) => {
      // Disconnected, or connected again, while Google was answering: these events are not wanted any more.
      const still = await tx.query('select 1 from public.google_connections where id = $1 for update', [id]);
      if (!still.rowCount) return;
      await tx.query('delete from public.google_events where connection_id = $1', [id]);
      await tx.query(
        `insert into public.google_events (connection_id, user_id, title, start_date, end_date, starts_at, ends_at, free)
         select $1, $2, x.title, x.start_date, x.end_date, x.starts_at, x.ends_at, x.free
         from jsonb_to_recordset($3) x(title text, start_date date, end_date date, starts_at timestamptz, ends_at timestamptz, free boolean)`,
        [id, userId, JSON.stringify(events)],
      );
      await tx.query('update public.google_connections set synced_at = now(), failed = false where id = $1', [id]);
    });
  } catch (err) {
    if (!(err instanceof GoogleError)) throw err;
    console.error('Google calendar:', err.message);
    await pool.query(`update public.google_connections set failed = true, state = case when $2 then 'expired' else state end where id = $1`, [id, err.kind === 'expired']);
  }
  return true;
}
