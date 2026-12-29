// Builds the Vercel version and runs it the way Vercel does: static files, one function, and a database whose
// owner is not a superuser (as in Neon).
// Usage: DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:online
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const out = join(import.meta.dirname, '..', '..', '.vercel', 'output');

// ---- The small part of Vercel that the app relies on. Run with "serve" to keep it open. ----
async function serve(port) {
  const { default: handler } = await import(join(out, 'functions', 'api.func', 'index.mjs'));
  const { routes } = JSON.parse(readFileSync(join(out, 'config.json'), 'utf8'));
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };
  const listener = (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (file) => {
      res.setHeader('content-type', types[file.split('.').pop()] ?? 'application/octet-stream');
      res.end(readFileSync(file));
    };
    for (const r of routes) {
      if (r.handle === 'filesystem') {
        const file = join(out, 'static', path === '/' ? 'index.html' : path);
        if (file.startsWith(join(out, 'static')) && existsSync(file) && statSync(file).isFile()) return send(file);
        continue;
      }
      if (!new RegExp(`^${r.src}$`).test(path)) continue;
      for (const [k, v] of Object.entries(r.headers ?? {})) res.setHeader(k, v);
      if (r.continue) continue;
      if (r.dest === '/api') {
        req.headers['x-vercel-forwarded-for'] ??= '203.0.113.1';
        return void handler(req, res);
      }
      return send(join(out, 'static', r.dest));
    }
    res.writeHead(404).end();
  };
  createServer(listener).listen(port, '127.0.0.1', () => console.log('ready'));
}

async function check() {
  const adminUrl = new URL(process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
  const name = `macharkach_online_${Date.now()}`;
  const url = new URL(adminUrl);
  Object.assign(url, { pathname: `/${name}`, username: name, password: randomBytes(12).toString('hex') });
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  // Roles belong to the whole server. A fresh one has none, and then the owner of the database creates them, as in Neon.
  const { rowCount: shared } = await admin.query(`select 1 from pg_roles where rolname = 'authenticated'`);
  await admin.query(`create role ${name} login createdb createrole bypassrls password '${url.password}'`);
  if (shared) await admin.query(`grant authenticated, anon to ${name} with admin option, set false, inherit false`);
  await admin.query(`create database ${name} owner ${name}`);

  const env = { ...process.env, VERCEL: '1', VERCEL_ENV: 'production', DATABASE_URL: url.toString(), DATABASE_URL_UNPOOLED: '', GOOGLE_CLIENT_ID: 'x.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'GOCSPX-test', ADMIN_PASSWORD: 'admin-password-1', DEMO_PASSWORD: 'demo-password-1', GEMINI_API_KEY: '' };
  execSync('npm run build', { env, stdio: 'pipe' }); // the screens are the same every time
  const buildOutput = (extra = {}) => execSync('node --import tsx scripts/build-vercel.ts', { env: { ...env, ...extra }, encoding: 'utf8', stdio: 'pipe' });
  const PORT = 4180;
  const base = `http://localhost:${PORT}`;
  let server;
  const start = async (extra = {}) => {
    server = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', String(PORT)], { env: { ...env, VERCEL: '', ...extra }, stdio: ['ignore', 'pipe', 'inherit'] });
    await once(server.stdout, 'data');
  };
  const stop = async () => {
    server.kill();
    await once(server, 'exit');
  };
  let cookie = '';
  const call = (method, path, body, headers = {}) =>
    fetch(base + path, {
      method,
      headers: { origin: `https://localhost:${PORT}`, cookie, connection: 'close', ...(body && { 'content-type': 'application/json' }), ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
  const login = (email, password, headers) => call('POST', '/api/auth/login', { email, password }, headers);
  const ok = (text) => console.log(`  ✓ ${text}`);

  try {
    assert.throws(() => buildOutput({ DEMO_PASSWORD: 'short' }));
    ok('a weak password stops the build');
    assert.match(buildOutput({ DATABASE_URL: '' }), /No database yet/);
    await start({ DATABASE_URL: '' });
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal((await call('GET', '/api/auth/me')).status, 200, 'without a session the database is not needed');
    assert.equal((await login('dana@macharkach.local', 'x')).status, 503);
    await stop();
    ok('before the database is connected the screens open and the server says "not ready"');

    assert.match(buildOutput(), /Demo accounts created/);
    assert.match(buildOutput(), /up to date/);
    await start();
    ok('the build prepares the database once, with an owner who is not a superuser');

    const page = await fetch(`${base}/tasks`);
    assert.match(await page.text(), /<div id="root"/);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(page.headers.get('strict-transport-security'), /max-age/);
    const missing = await fetch(`${base}/api/nothing`);
    assert.deepEqual([missing.status, await missing.json()], [404, { code: 'not_found' }]);
    ok('screens, security headers and unknown addresses');

    assert.equal((await login('dana@macharkach.local', env.DEMO_PASSWORD, { origin: base })).status, 403);
    assert.equal((await login('dana@macharkach.local', env.DEMO_PASSWORD, { origin: 'https://evil.example' })).status, 403);
    const signUp = { email: 'new@example.com', password: 'pass-12345', acceptTerms: true, adult: true };
    const closed = await call('POST', '/api/auth/signup', signUp);
    assert.deepEqual([closed.status, await closed.json()], [403, { code: 'signup_closed' }]);
    ok('other sites are refused, and sign-up is closed');

    const signedIn = await login('dana@macharkach.local', env.DEMO_PASSWORD);
    assert.equal(signedIn.status, 200);
    assert.match(signedIn.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    cookie = signedIn.headers.get('set-cookie').split(';')[0];
    const search = { query: null, category: null, status: null, date: null, today: '2027-01-01', deleted: false, cursor: null, limit: 100 };
    const tasks = await call('POST', '/api/tasks/search', search);
    const list = await tasks.text();
    assert.equal(tasks.status, 200, list);
    assert.equal(list.match(/"title"/g).length, 4);
    assert.ok(!list.includes('סטטיסטיקה'), "another user's task");
    assert.equal((await call('GET', '/api/admin/users')).status, 403);
    ok('a participant sees only their own tasks');

    const dana = cookie;
    assert.equal((await call('GET', '/api/live')).status, 204, 'no open line on Vercel');
    const stamp = async () => (await (await call('GET', '/api/live/stamp')).json()).stamp;
    const before = await stamp();
    const group = await (await call('POST', '/api/groups', { name: 'בית', operationId: randomUUID() })).json();
    assert.notEqual(await stamp(), before);
    const { token } = await (await call('POST', `/api/groups/${group.id}/invites`, {})).json();
    cookie = (await login('omer@macharkach.local', env.DEMO_PASSWORD)).headers.get('set-cookie').split(';')[0];
    assert.equal((await call('GET', `/api/groups/${group.id}`)).status, 404, 'not a member yet');
    assert.equal((await call('POST', '/api/invites/accept', { token })).status, 200);
    assert.equal((await call('GET', `/api/groups/${group.id}`)).status, 200);
    const seen = await stamp();
    cookie = dana;
    const { lists } = await (await call('GET', `/api/groups/${group.id}`)).json();
    const saved = await call('POST', '/api/shared/save', { id: null, fields: { listId: lists[0].id, title: 'חלב', description: '', dueDate: '' }, version: null, operationId: randomUUID() });
    assert.ok(saved.ok, await saved.text());
    cookie = (await login('omer@macharkach.local', env.DEMO_PASSWORD)).headers.get('set-cookie').split(';')[0];
    assert.notEqual(await stamp(), seen);
    ok('groups work without an open line: the other member sees that something changed');

    const leaving = await call('POST', '/api/google/connect', {});
    const consent = new URL((await leaving.json()).url);
    assert.equal(consent.host, 'accounts.google.com');
    assert.equal(consent.searchParams.get('redirect_uri'), `https://localhost:${PORT}/api/google/callback`);
    assert.match(leaving.headers.get('set-cookie'), /^macharkach_google=.*; Path=\/api\/google; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
    const denied = await fetch(`${base}/api/google/callback?error=access_denied&state=${consent.searchParams.get('state')}`, { redirect: 'manual', headers: { cookie: `${cookie}; ${leaving.headers.get('set-cookie').split(';')[0]}`, connection: 'close' } });
    assert.equal(denied.headers.get('location'), '/settings/google?result=cancelled');
    ok('the way to Google and back uses the address of the site');

    const adminLogin = await login('admin@macharkach.local', env.ADMIN_PASSWORD);
    cookie = adminLogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await call('GET', '/api/admin/users')).status, 200);
    assert.equal((await call('POST', '/api/admin/users', { name: 'חדשה', email: 'new@example.com', password: 'first-password' })).status, 201);
    assert.equal((await login('new@example.com', 'first-password')).status, 200);
    ok('the administrator adds an account, and it can sign in');

    const guesses = await Promise.all(Array.from({ length: 14 }, () => login('noam@macharkach.local', 'wrong')));
    assert.deepEqual(guesses.map((r) => r.status).sort(), [...Array(10).fill(401), ...Array(4).fill(429)]);
    await stop();
    await start();
    assert.equal((await login('noam@macharkach.local', env.DEMO_PASSWORD)).status, 429);
    const many = await Promise.all(Array.from({ length: 70 }, (_, i) => login(`u${i}@example.com`, 'wrong', { 'x-vercel-forwarded-for': '203.0.113.9' })));
    assert.equal(many.filter((r) => r.status === 429).length, 10);
    ok('guessing is stopped per account and per address, also after a new server starts');

    assert.match(buildOutput({ DEMO_PASSWORD: 'another-password-2', RESET_DEMO_PASSWORDS: 'true' }), /passwords from Environment Variables again/);
    assert.equal((await login('yael@macharkach.local', 'another-password-2')).status, 200);
    ok('new passwords can be set from Vercel');
  } finally {
    server?.kill();
    await admin.query(`drop database ${name} with (force)`);
    if (!shared) await admin.query('drop role authenticated, anon').catch(() => undefined);
    await admin.query(`drop owned by ${name} cascade`).catch(() => undefined);
    await admin.query(`drop role ${name}`).catch((e) => console.log(e.message));
    await admin.end();
  }
  console.log('\nall passed');
}

if (process.argv[2] === 'serve') await serve(Number(process.argv[3]));
else {
  console.log('Vercel version');
  await check();
  process.exit(0);
}
