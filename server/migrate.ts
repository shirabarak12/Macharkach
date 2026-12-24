import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { transaction, type Db } from './db';

const dir = join(import.meta.dirname, '..', 'db', 'migrations');

/** Applies new migration files in order, each in its own transaction. */
export async function migrate(pool: Db): Promise<string[]> {
  await pool.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const { rows } = await pool.query<{ name: string }>('select name from public.schema_migrations');
  const done = new Set(rows.map((r) => r.name));
  const pending = readdirSync(dir).filter((f) => f.endsWith('.sql') && !done.has(f)).sort();
  for (const name of pending) {
    await transaction(pool, async (tx) => {
      await tx.query(readFileSync(join(dir, name), 'utf8'));
      await tx.query('insert into public.schema_migrations (name) values ($1)', [name]);
    });
  }
  return pending;
}
