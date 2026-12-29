import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Db } from './db';
import { HttpError, toHttp } from './errors';
import { HTTPS_ONLY, isOnline, SECURITY_HEADERS } from './online';
import type { Live } from './live';
import { authRoutes } from './routes/auth';
import { dataRoutes } from './routes/data';
import { googleRoutes } from './routes/google';
import { groupRoutes } from './routes/groups';
import { notesRoutes } from './routes/notes';
import { planningRoutes } from './routes/planning';
import { postponeRoutes } from './routes/postpone';
import { progressRoutes } from './routes/progress';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const dist = join(import.meta.dirname, '..', 'dist');

export async function buildApp(pool: Db, live: Live | null = null): Promise<FastifyInstance> {
  const online = isOnline();
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(online ? { ...SECURITY_HEADERS, ...HTTPS_ONLY } : SECURITY_HEADERS);
    // On this computer, only this computer: a foreign site that points its own name at 127.0.0.1 is refused.
    if (!online && !LOCAL_HOSTS.has(req.hostname)) throw new HttpError(403, 'host_not_allowed');
    if (req.url.startsWith('/api/')) {
      reply.header('cache-control', 'no-store');
      // Changes are accepted only from the app's own pages (CSRF).
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== `${online ? 'https' : 'http'}://${req.headers.host}`) {
        throw new HttpError(403, 'origin_not_allowed');
      }
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const { status, code } = toHttp(err);
    // The path has no personal text; request bodies are never logged.
    if (status >= 500) console.error(`${req.method} ${req.routeOptions.url ?? ''} failed:`, err instanceof Error ? err.message : err);
    return reply.status(status).send({ code });
  });

  app.get('/api/health', async () => {
    await pool.query('select 1');
    return { ok: true };
  });
  authRoutes(app, pool);
  dataRoutes(app, pool);
  notesRoutes(app, pool);
  planningRoutes(app, pool);
  postponeRoutes(app, pool);
  progressRoutes(app, pool);
  googleRoutes(app, pool);
  groupRoutes(app, pool, live);

  // Online, Vercel itself serves the screens and only /api reaches this server.
  const screens = !online && existsSync(dist);
  if (screens) {
    await app.register(fastifyStatic, {
      root: dist,
      setHeaders: (reply, path) => {
        // File names under assets/ change with their content; everything else must be re-checked.
        reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api/') || !screens) return reply.status(404).send({ code: 'not_found' });
    return reply.sendFile('index.html'); // client-side routes
  });
  return app;
}
