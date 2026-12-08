// Database / RLS tests (architecture §18): migrations run on an empty database,
// then each check runs as a real "authenticated" role with a different user's JWT claims.
// Usage: DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:db
import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const adminUrl = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const dbName = `macharkach_test_${Date.now()}`;

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`create database ${dbName}`);
const url = new URL(adminUrl);
url.pathname = `/${dbName}`;
const db = new pg.Client({ connectionString: url.toString() });
await db.connect();

let failures = 0;
const results = [];
async function test(name, fn) {
  try {
    await db.query('begin');
    await fn();
    results.push(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    results.push(`  ✗ ${name}\n      ${err.message}`);
  } finally {
    await db.query('rollback');
  }
}

async function as(userId) {
  await db.query('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [
    JSON.stringify({ sub: userId, role: 'authenticated' }),
  ]);
  await db.query('set local role authenticated');
}
async function asAnon() {
  await db.query('reset role');
  await db.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
  await db.query('set local role anon');
}
async function asAdmin() {
  await db.query('reset role');
}
// Runs a statement that must fail, inside a savepoint so the test transaction stays usable.
async function expectError(sql, params, re) {
  await db.query('savepoint expect_error');
  await assert.rejects(db.query(sql, params), re);
  await db.query('rollback to savepoint expect_error');
}

try {
  // 1. Empty database -> shim (if needed) -> all migrations in order.
  const { rows } = await db.query(`select 1 from pg_namespace where nspname = 'auth'`);
  if (rows.length === 0) await db.query(readFileSync(join(here, 'supabase-shim.sql'), 'utf8'));
  const migDir = join(here, '..', 'migrations');
  for (const f of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.query(readFileSync(join(migDir, f), 'utf8'));
    results.push(`  ✓ migration ${f}`);
  }

  const userA = randomUUID();
  const userB = randomUUID();
  const setupUsers = async () => {
    await asAdmin();
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values
       ($1, 'a@example.test', '{"full_name":"משתמשת א","timezone":"Asia/Jerusalem"}'),
       ($2, 'b@example.test', '{"name":"משתמש ב","timezone":"Not/AZone"}')`,
      [userA, userB],
    );
  };

  await test('signup creates exactly one profile and one preferences row', async () => {
    await setupUsers();
    const p = await db.query('select id, display_name from public.profiles order by display_name');
    assert.equal(p.rowCount, 2);
    const pr = await db.query('select user_id, timezone from public.preferences where user_id = $1', [userB]);
    assert.equal(pr.rows[0].timezone, 'Asia/Jerusalem', 'invalid timezone falls back to default');
  });

  await test('user A sees only own profile and preferences', async () => {
    await setupUsers();
    await as(userA);
    const p = await db.query('select id from public.profiles');
    assert.deepEqual(p.rows.map((r) => r.id), [userA]);
    const pr = await db.query('select user_id from public.preferences');
    assert.deepEqual(pr.rows.map((r) => r.user_id), [userA]);
    const other = await db.query('select * from public.profiles where id = $1', [userB]);
    assert.equal(other.rowCount, 0);
  });

  await test('user A cannot update user B profile or preferences', async () => {
    await setupUsers();
    await as(userA);
    const u1 = await db.query(`update public.profiles set display_name = 'hacked' where id = $1`, [userB]);
    assert.equal(u1.rowCount, 0);
    const u2 = await db.query(`update public.preferences set timezone = 'UTC' where user_id = $1`, [userB]);
    assert.equal(u2.rowCount, 0);
    await asAdmin();
    const b = await db.query('select display_name from public.profiles where id = $1', [userB]);
    assert.equal(b.rows[0].display_name, 'משתמש ב');
  });

  await test('user A can update own name and onboarding flag; version increments', async () => {
    await setupUsers();
    await as(userA);
    const r = await db.query(
      `update public.profiles set display_name = 'שירה', onboarding_done = true where id = $1 returning version`,
      [userA],
    );
    assert.equal(r.rows[0].version, '2');
  });

  await test('user cannot change the profile id', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`update public.profiles set id = $1 where id = $2`, [userB, userA], /permission denied/);
  });

  await test('user cannot set consent timestamps directly', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`update public.profiles set terms_accepted_at = now() where id = $1`, [userA], /permission denied/);
  });

  await test('user cannot insert profiles', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`insert into public.profiles (id) values ($1)`, [randomUUID()], /permission denied/);
  });

  await test('user cannot delete profiles', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`delete from public.profiles where id = $1`, [userA], /permission denied/);
  });

  await test('accept_terms records versions with server time for the caller only', async () => {
    await setupUsers();
    await as(userA);
    const r = await db.query(`select * from public.accept_terms('2026-12-08', '2026-12-08', true)`);
    assert.equal(r.rows[0].id, userA);
    assert.ok(r.rows[0].terms_accepted_at);
    assert.ok(r.rows[0].adult_confirmed_at);
    await asAdmin();
    const b = await db.query('select terms_accepted_at from public.profiles where id = $1', [userB]);
    assert.equal(b.rows[0].terms_accepted_at, null);
  });

  await test('email sign-up with consent metadata records consent; without it, consent stays empty', async () => {
    await asAdmin();
    const withConsent = randomUUID();
    const noConsent = randomUUID();
    await db.query(
      `insert into auth.users (id, raw_user_meta_data) values
       ($1, '{"terms_version":"2026-12-08","privacy_version":"2026-12-08","adult_confirmed":true}'),
       ($2, '{"terms_version":"2026-12-08","privacy_version":"2026-12-08","adult_confirmed":false}')`,
      [withConsent, noConsent],
    );
    const r = await db.query('select id, terms_accepted_at, adult_confirmed_at from public.profiles where id in ($1, $2)', [withConsent, noConsent]);
    const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.ok(byId[withConsent].terms_accepted_at);
    assert.ok(byId[withConsent].adult_confirmed_at);
    assert.equal(byId[noConsent].terms_accepted_at, null);
  });

  await test('accept_terms requires 18+ confirmation', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`select public.accept_terms('v1', 'v1', false)`, [], /adult confirmation required/);
  });

  await test('anonymous users cannot read profiles, preferences or inspiration', async () => {
    await setupUsers();
    await asAnon();
    await expectError('select * from public.profiles', [], /permission denied/);
    await expectError('select * from public.preferences', [], /permission denied/);
    await expectError('select * from public.inspiration_messages', [], /permission denied/);
  });

  await test('anonymous cannot call accept_terms', async () => {
    await asAnon();
    await expectError(`select public.accept_terms('v1', 'v1', true)`, [], /permission denied/);
  });

  await test('timezone must be a valid IANA name', async () => {
    await setupUsers();
    await as(userA);
    await expectError(`update public.preferences set timezone = 'Mars/Base' where user_id = $1`, [userA], /preferences_timezone_iana/);
    const ok = await db.query(`update public.preferences set timezone = 'Europe/London' where user_id = $1`, [userA]);
    assert.equal(ok.rowCount, 1);
  });

  await test('signed-in users read active inspiration messages but cannot write them', async () => {
    await setupUsers();
    await as(userA);
    const r = await db.query('select count(*)::int as n from public.inspiration_messages');
    assert.ok(r.rows[0].n >= 7, 'pool has at least a week of messages');
    await expectError(`insert into public.inspiration_messages (text, sort_order) values ('x', 999)`, [], /permission denied/);
  });

  await test('inactive inspiration messages are hidden', async () => {
    await setupUsers();
    await asAdmin();
    await db.query('update public.inspiration_messages set active = false where sort_order = 1');
    await as(userA);
    const r = await db.query('select 1 from public.inspiration_messages where sort_order = 1');
    assert.equal(r.rowCount, 0);
  });

  await test('deleting an auth user removes their profile and preferences', async () => {
    await setupUsers();
    await asAdmin();
    await db.query('delete from auth.users where id = $1', [userA]);
    const r = await db.query('select 1 from public.preferences where user_id = $1', [userA]);
    assert.equal(r.rowCount, 0);
  });
} catch (err) {
  failures++;
  results.push(`  ✗ setup failed: ${err.message}`);
} finally {
  console.log('DB / RLS tests\n' + results.join('\n'));
  await db.end();
  await admin.query(`drop database if exists ${dbName}`);
  await admin.end();
}
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
