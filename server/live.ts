import type { ServerResponse } from 'node:http';
import pg from 'pg';
import type { Db } from './db';

const CHANNEL = 'macharkach_live';
const RETRY_MS = 2_000;
const PING_MS = 25_000;

export type Live = { add: (userId: string, res: ServerResponse) => void; stop: () => Promise<void> };

/**
 * Tells open browsers that something in one of their groups changed; they load it again themselves (architecture §12).
 * Needs a server that is always on and its own connection, so it runs on this computer and not on Vercel.
 */
export function startLive(connectionString: string, pool: Db): Live {
  const open = new Map<ServerResponse, string>();
  let client: pg.Client | null = null;
  let stopped = false;

  const tell = (users: Set<string> | null) => {
    for (const [res, userId] of open) if (!users || users.has(userId)) res.write('data: changed\n\n');
  };
  const onChange = async (payload = '') => {
    const [group, left] = payload.split(':');
    // Members at this very moment, and whoever has just left.
    const { rows } = await pool.query<{ user_id: string }>('select user_id from public.group_members where group_id = $1', [group]);
    tell(new Set([...rows.map((r) => r.user_id), ...(left ? [left] : [])]));
  };

  const listen = async () => {
    if (stopped) return;
    const c = new pg.Client({ connectionString });
    let again = false;
    const retry = () => {
      if (again) return;
      again = true;
      c.end().catch(() => undefined);
      setTimeout(() => void listen(), RETRY_MS).unref();
    };
    c.on('error', retry);
    c.on('end', retry);
    c.on('notification', (n) => void onChange(n.payload).catch((err: Error) => console.error('live update failed:', err.message)));
    try {
      await c.connect();
      await c.query(`listen ${CHANNEL}`);
      client = c;
      tell(null); // something may have changed while nobody was listening
    } catch {
      retry();
    }
  };
  void listen();
  const ping = setInterval(() => {
    for (const res of open.keys()) res.write(': still here\n\n');
  }, PING_MS);
  ping.unref();

  return {
    add: (userId, res) => {
      open.set(res, userId);
      res.on('close', () => open.delete(res));
      res.write(': connected\n\n');
    },
    stop: async () => {
      stopped = true;
      clearInterval(ping);
      for (const res of open.keys()) res.end();
      await client?.end().catch(() => undefined);
    },
  };
}
