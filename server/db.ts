import pg from 'pg';
import { isOnline } from './online';

// Keep dates as text: a JS Date would shift calendar days and drop microseconds (used by the paging cursor).
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1184, (v) => v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
pg.types.setTypeParser(20, Number);

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string): Db {
  // Online the connections are shared through a pooler that takes no options; the time zone is set on the database instead.
  const pool = new pg.Pool(
    isOnline()
      ? { connectionString, max: 4, idleTimeoutMillis: 5_000, connectionTimeoutMillis: 15_000 }
      : { connectionString, max: 10, options: '-c timezone=UTC' },
  );
  // An idle connection dropped by a database restart must not crash the server; the next query reconnects.
  pool.on('error', (err) => console.error('database connection lost:', err.message));
  return pool;
}

export async function transaction<T>(pool: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let broken: Error | undefined;
  try {
    await tx.query('begin');
    const result = await fn(tx);
    await tx.query('commit');
    return result;
  } catch (err) {
    await tx.query('rollback').catch((e: Error) => (broken = e));
    throw err;
  } finally {
    tx.release(broken);
  }
}

/** Runs as the signed-in user: Row Level Security applies to every statement (architecture §7). */
export function asUser<T>(pool: Db, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(pool, async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId })]);
    await tx.query('set local role authenticated');
    return fn(tx);
  });
}
