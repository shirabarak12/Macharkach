// Builds the folder that Vercel publishes, in its Build Output format, and updates the online database.
// https://vercel.com/docs/build-output-api
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { createPool } from '../server/db';
import { migrate } from '../server/migrate';
import { HTTPS_ONLY, isOnline, onlineSettingsProblem, SECURITY_HEADERS } from '../server/online';
import { resetDemoPasswords, seedDemo } from '../server/seed';

if (!isOnline()) throw new Error('This build is for Vercel. On this computer use: docker compose up -d --build --wait');
const root = join(import.meta.dirname, '..');
const out = join(root, '.vercel', 'output');
const api = join(out, 'functions', 'api.func');
const writeJson = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2));

// The direct address: a pooled connection is not meant for changing the structure of the database.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
const production = process.env.VERCEL_ENV === 'production';
const problem = production ? onlineSettingsProblem(process.env) : null;
if (problem) {
  console.error(`\nEnvironment Variables: ${problem}.\n`);
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(api, { recursive: true });
cpSync(join(root, 'dist'), join(out, 'static'), { recursive: true });
await build({
  entryPoints: [join(root, 'server', 'vercel.ts')],
  outfile: join(api, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['pg-native'],
  define: { 'process.env.VERCEL': '"1"' },
  // Some packages are CommonJS and still call require().
  banner: { js: `import { createRequire as nodeRequire } from 'node:module';\nconst require = nodeRequire(import.meta.url);` },
  logLevel: 'warning',
});
writeJson(join(api, '.vc-config.json'), {
  runtime: 'nodejs22.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  maxDuration: 120, // two AI models, 45 seconds each
  regions: ['fra1'], // Frankfurt: next to the database, and the closest to Israel
});
writeJson(join(out, 'config.json'), {
  version: 3,
  routes: [
    { src: '/(.*)', headers: { ...SECURITY_HEADERS, ...HTTPS_ONLY }, continue: true },
    { src: '/assets/(.*)', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api(?:/.*)?', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' }, // client-side routes
  ],
});

if (!production || !url) {
  console.log(production ? '\nNo database yet. Connect Neon in Storage, then Redeploy (docs/vercel.md).\n' : 'Not production: the database is not touched.');
} else {
  const pool = createPool(url);
  const { rows } = await pool.query<{ name: string }>('select quote_ident(current_database()) as name');
  await pool.query(`alter database ${rows[0]?.name ?? ''} set timezone = 'UTC'`);
  const applied = await migrate(pool);
  console.log(applied.length ? `Database updated: ${applied.join(', ')}` : 'The database is up to date.');
  if (await seedDemo(pool)) console.log('Demo accounts created, with the passwords from Environment Variables.');
  else if (process.env.RESET_DEMO_PASSWORDS === 'true') {
    await resetDemoPasswords(pool);
    console.log('The demo accounts have the passwords from Environment Variables again.');
  }
  await pool.end();
}
