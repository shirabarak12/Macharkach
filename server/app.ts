import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Db } from './db';
import { HttpError, toHttp } from './errors';
import { authRoutes } from './routes/auth';
import { dataRoutes } from './routes/data';
import { notesRoutes } from './routes/notes';
import { planningRoutes } from './routes/planning';
import { postponeRoutes } from './routes/postpone';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const dist = join(import.meta.dirname, '..', 'dist');

const SECURITY_HEADERS = {
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

export async function buildApp(pool: Db): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers(SECURITY_HEADERS);
    // Only this computer: a foreign site that points its own name at 127.0.0.1 is refused.
    if (!LOCAL_HOSTS.has(req.hostname)) throw new HttpError(403, 'host_not_allowed');
    if (req.url.startsWith('/api/')) {
      reply.header('cache-control', 'no-store');
      // Changes are accepted only from the app's own pages (CSRF).
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== `http://${req.headers.host}`) {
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

  if (existsSync(dist)) {
    await app.register(fastifyStatic, {
      root: dist,
      setHeaders: (reply, path) => {
        // File names under assets/ change with their content; everything else must be re-checked.
        reply.header('cache-control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api/') || !existsSync(dist)) return reply.status(404).send({ code: 'not_found' });
    return reply.sendFile('index.html'); // client-side routes
  });
  return app;
}
