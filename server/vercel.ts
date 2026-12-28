import type { IncomingMessage, ServerResponse } from 'node:http';
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { buildApp } from './app';
import { cleanUp } from './clean-up';
import { createPool } from './db';

// The entry point on Vercel (docs/vercel.md). The database is updated at build time, not here.
// Before Neon is connected there is no address: the pool finds nothing, and the app shows its waiting screen.
const pool = createPool(process.env.DATABASE_URL || 'postgres://127.0.0.1:1/none');
attachDatabasePool(pool);
const ready = buildApp(pool).then(async (app) => {
  await app.ready();
  return app;
});
// Vercel has no server that is always on, so the clean-up runs whenever a server starts.
if (process.env.DATABASE_URL) waitUntil(cleanUp(pool));

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  (await ready).server.emit('request', req, res);
}
