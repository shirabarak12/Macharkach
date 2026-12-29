import { prepareKeyFile } from './ai/config';
import { buildApp } from './app';
import { cleanUp } from './clean-up';
import { createPool } from './db';
import { prepareGoogleFile } from './google/config';
import { startLive } from './live';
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
  prepareGoogleFile();
}

const live = startLive(url, pool);
const app = await buildApp(pool, live);
await app.listen({ port, host: process.env.HOST ?? '127.0.0.1' });
console.log(`Macharkach is ready: http://localhost:${port}`);

void cleanUp(pool);
setInterval(() => void cleanUp(pool), 24 * 60 * 60 * 1000).unref();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void live
      .stop() // open streams would keep the server from closing
      .then(() => app.close())
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
}
