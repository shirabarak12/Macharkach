import { prepareKeyFile } from './ai/config';
import { buildApp } from './app';
import { createPool } from './db';
import { migrate } from './migrate';
import { seedDemo } from './seed';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is missing. Start the app with: docker compose up');
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);
const pool = createPool(url);

const applied = await migrate(pool);
if (applied.length) console.log(`Database updated: ${applied.join(', ')}`);
if (process.env.SEED_DEMO !== 'false') {
  const file = await seedDemo(pool);
  if (file) console.log('Demo accounts created. The passwords are in local/demo-accounts.txt');
  prepareKeyFile();
}

const app = await buildApp(pool);
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
console.log(`Macharkach is ready: http://localhost:${port}`);

async function cleanUp() {
  try {
    await pool.query('select private.purge_deleted_tasks()');
    await pool.query(`delete from public.notes where deleted_at < now() - interval '30 days'`);
    await pool.query(`delete from public.ai_proposals where target_day < current_date - 2`);
    await pool.query('delete from private.sessions where expires_at < now()');
    await pool.query('delete from private.idempotency where expires_at < now()');
  } catch (err) {
    console.error('Daily clean-up failed:', err instanceof Error ? err.message : err);
  }
}
void cleanUp();
setInterval(() => void cleanUp(), 24 * 60 * 60 * 1000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app
      .close()
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}
