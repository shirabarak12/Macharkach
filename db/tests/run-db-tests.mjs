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
    JSON.stringify({ sub: userId }),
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
  // 1. Empty database -> all migrations in order.
  const migDir = join(here, '..', 'migrations');
  const upgraded = randomUUID(); // a user who was already there before stage 2
  for (const f of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    if (f.endsWith('_stage2.sql')) {
      await db.query(`insert into auth.users (id, email) values ($1, 'old@example.test')`, [upgraded]);
      await db.query(`insert into public.tasks (owner_id, title, importance, due_date) values ($1, 'משימה ישנה', 3, '2026-12-20')`, [upgraded]);
      await db.query(`insert into public.categories (user_id, name, color) values ($1, 'גינה', 'pistachio')`, [upgraded]);
      await db.query(`update public.categories set color = 'pink' where user_id = $1 and name = 'כללי'`, [upgraded]);
    }
    await db.query(readFileSync(join(migDir, f), 'utf8'));
    results.push(`  ✓ migration ${f}`);
  }

  await test('stage 2 keeps existing tasks and gives existing categories their new colours', async () => {
    const t = await db.query(`select title, to_char(due_date, 'YYYY-MM-DD') as due, scheduled_date from public.tasks where owner_id = $1`, [upgraded]);
    assert.deepEqual(t.rows, [{ title: 'משימה ישנה', due: '2026-12-20', scheduled_date: null }]);
    const c = await db.query('select name, color from public.categories where user_id = $1', [upgraded]);
    const colorOf = Object.fromEntries(c.rows.map((r) => [r.name, r.color]));
    assert.equal(c.rowCount, 13);
    assert.equal(colorOf['זוגיות'], 'couple');
    assert.equal(colorOf['משפחה וחברים'], 'family');
    assert.equal(colorOf['גינה'], 'health');
    assert.equal(colorOf['כללי'], 'couple', 'a colour the user picked stays close to it');
  });
  await db.query('delete from auth.users where id = $1', [upgraded]);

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
      `insert into auth.users (id, email, raw_user_meta_data) values
       ($1, 'c@example.test', '{"terms_version":"2026-12-08","privacy_version":"2026-12-08","adult_confirmed":true}'),
       ($2, 'd@example.test', '{"terms_version":"2026-12-08","privacy_version":"2026-12-08","adult_confirmed":false}')`,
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

  // ------------------------------------------------------------------ M2
  const op = () => randomUUID();
  const save = async (fields, id = null, version = null, opId = op()) =>
    (await db.query('select * from public.task_save($1, $2, $3, $4)', [id, JSON.stringify(fields), version, opId])).rows[0];
  const search = async (args = {}) => {
    const r = await db.query(
      `select * from public.search_tasks(p_query => $1, p_category => $2, p_status => $3, p_date => $4,
        p_today => $5, p_deleted => $6)`,
      [args.query ?? null, args.category ?? null, args.status ?? null, args.date ?? null, args.today ?? null, args.deleted ?? false],
    );
    return r.rows;
  };

  await test('new users get the 12 default categories with one "כללי"', async () => {
    await setupUsers();
    await as(userA);
    const r = await db.query('select name, is_default_general from public.categories');
    assert.equal(r.rowCount, 12);
    assert.deepEqual(r.rows.filter((c) => c.is_default_general).map((c) => c.name), ['כללי']);
  });

  await test('a task is saved with a title only', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'לקנות חלב' });
    assert.equal(t.title, 'לקנות חלב');
    assert.equal(t.status, 'not_started');
    assert.equal(t.owner_id, userA);
    assert.equal(t.version, '1');
  });

  await test('empty title and invalid dates are rejected', async () => {
    await setupUsers();
    await as(userA);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: '   ' }), op()], /tasks_title_check/);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'x', due_date: '2026-02-30' }), op()], /date|range/i);
    await expectError(
      'select public.task_save(null, $1, null, $2)',
      [JSON.stringify({ title: 'x', due_date: '2026-12-10', due_at: '2026-12-10T10:00:00Z' }), op()],
      /tasks_one_due/,
    );
    await expectError(
      'select public.task_save(null, $1, null, $2)',
      [JSON.stringify({ title: 'x', scheduled_start: '2026-12-10T10:00:00Z', scheduled_end: '2026-12-10T09:00:00Z' }), op()],
      /tasks_schedule_order/,
    );
  });

  await test('changing the scheduled time does not change the due date', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'מצגת', due_date: '2026-12-20', scheduled_start: '2026-12-10T08:00:00Z' });
    const u = await save({ title: 'מצגת', due_date: '2026-12-20', scheduled_start: '2026-12-12T08:00:00Z' }, t.id, t.version);
    assert.equal(u.due_date.toISOString().slice(0, 10) <= '2026-12-20', true);
    const d = await db.query(`select to_char(due_date, 'YYYY-MM-DD') as d from public.tasks where id = $1`, [t.id]);
    assert.equal(d.rows[0].d, '2026-12-20');
    const h = await db.query(`select event_type from public.task_history where task_id = $1 order by created_at`, [t.id]);
    assert.deepEqual(h.rows.map((x) => x.event_type), ['created', 'rescheduled']);
  });

  await test('a stale version is a conflict and nothing is overwritten', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'גרסה 1' });
    await save({ title: 'חלון א' }, t.id, t.version);
    await expectError('select public.task_save($1, $2, $3, $4)', [t.id, JSON.stringify({ title: 'חלון ב' }), t.version, op()], /task changed elsewhere/);
    const r = await db.query('select title, version from public.tasks where id = $1', [t.id]);
    assert.equal(r.rows[0].title, 'חלון א');
    assert.equal(r.rows[0].version, '2');
  });

  await test('the same operation id runs once; reuse with another payload is refused', async () => {
    await setupUsers();
    await as(userA);
    const id = op();
    const a = await save({ title: 'פעם אחת' }, null, null, id);
    const b = await save({ title: 'פעם אחת' }, null, null, id);
    assert.equal(a.id, b.id);
    const n = await db.query('select count(*)::int as n from public.tasks');
    assert.equal(n.rows[0].n, 1);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'אחר' }), id], /operation id reused/);
  });

  await test("user A cannot read, change, complete or delete user B's tasks", async () => {
    await setupUsers();
    await as(userB);
    const tb = await save({ title: 'סוד של ב', description: 'פרטי' });
    await as(userA);
    const visible = await db.query('select * from public.tasks');
    assert.equal(visible.rowCount, 0);
    await expectError('select public.task_save($1, $2, $3, $4)', [tb.id, JSON.stringify({ title: 'x' }), tb.version, op()], /task not found/);
    await expectError('select public.task_complete($1, true, $2, $3)', [tb.id, tb.version, op()], /task not found/);
    await expectError('select public.task_delete($1, $2, $3)', [tb.id, tb.version, op()], /task not found/);
    await expectError('select public.task_restore($1, $2)', [tb.id, op()], /task not found/);
    await expectError(`update public.tasks set title = 'x'`, [], /permission denied/);
    await expectError(`insert into public.tasks (owner_id, title) values ($1, 'x')`, [userA], /permission denied/);
    await expectError(`delete from public.tasks`, [], /permission denied/);
  });

  await test("search and filters never return another user's tasks", async () => {
    await setupUsers();
    await as(userB);
    await save({ title: 'חלב של ב', due_date: '2026-12-08' });
    const catB = (await db.query(`select id from public.categories where name = 'כללי'`)).rows[0].id;
    await as(userA);
    await save({ title: 'חלב של א', due_date: '2026-12-08' });
    const all = await search({ query: 'חלב' });
    assert.deepEqual(all.map((t) => t.title), ['חלב של א']);
    assert.equal((await search({ date: 'today', today: '2026-12-08' })).length, 1);
    assert.equal((await search({ category: catB })).length, 0);
  });

  await test("a task cannot use another user's category", async () => {
    await setupUsers();
    await as(userB);
    const catB = (await db.query(`select id from public.categories limit 1`)).rows[0].id;
    await as(userA);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'x', category_id: catB }), op()], /category not found/);
  });

  await test('search matches title and description, and treats % and _ literally', async () => {
    await setupUsers();
    await as(userA);
    await save({ title: 'דוח רבעוני', description: 'לשלוח לרואה החשבון' });
    await save({ title: 'הנחה 50%' });
    await save({ title: 'אחר' });
    assert.deepEqual((await search({ query: 'רואה' })).map((t) => t.title), ['דוח רבעוני']);
    assert.deepEqual((await search({ query: '%' })).map((t) => t.title), ['הנחה 50%']);
    assert.equal((await search({ query: '_' })).length, 0);
  });

  await test('filters combine: status, date and category', async () => {
    await setupUsers();
    await as(userA);
    const cat = (await db.query(`select id from public.categories where name = 'בריאות וכושר'`)).rows[0].id;
    await save({ title: 'ריצה', category_id: cat, due_date: '2026-12-08' });
    await save({ title: 'רופא', category_id: cat, due_date: '2026-12-01' });
    await save({ title: 'בלי תאריך' });
    await save({ title: 'הושלמה', status: 'completed', due_date: '2026-12-08' });
    const today = '2026-12-08';
    assert.deepEqual((await search({ date: 'today', today, status: 'open' })).map((t) => t.title), ['ריצה']);
    assert.deepEqual((await search({ date: 'overdue', today })).map((t) => t.title), ['רופא']);
    assert.deepEqual((await search({ date: 'none', today })).map((t) => t.title), ['בלי תאריך']);
    assert.equal((await search({ category: cat })).length, 2);
    assert.deepEqual((await search({ status: 'completed' })).map((t) => t.title), ['הושלמה']);
  });

  await test('"when" may be a day without an hour, and appears in the date filters', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'לשתול עציץ', scheduled_date: '2026-12-08' });
    const today = '2026-12-08';
    assert.deepEqual((await search({ date: 'today', today })).map((x) => x.title), ['לשתול עציץ']);
    assert.equal((await search({ date: 'week', today })).length, 1);
    assert.equal((await search({ date: 'none', today })).length, 0);
    assert.equal((await search({ date: 'overdue', today: '2026-12-10' })).length, 0);
    await save({ title: 'לשתול עציץ', scheduled_date: '2026-12-09' }, t.id, t.version);
    const h = await db.query('select event_type from public.task_history where task_id = $1 order by created_at, event_type', [t.id]);
    assert.deepEqual(h.rows.map((x) => x.event_type).sort(), ['created', 'rescheduled']);
    await expectError(
      'select public.task_save(null, $1, null, $2)',
      [JSON.stringify({ title: 'x', scheduled_date: '2026-12-10', scheduled_start: '2026-12-10T10:00:00Z' }), op()],
      /tasks_one_schedule/,
    );
  });

  await test('the 12 default categories have 12 different colours', async () => {
    await setupUsers();
    await as(userA);
    const r = await db.query('select count(*)::int as n, count(distinct color)::int as colours from public.categories');
    assert.deepEqual(r.rows[0], { n: 12, colours: 12 });
    await expectError(`insert into public.categories (name, color) values ('ישן', 'pistachio')`, [], /categories_color_check/);
  });

  await test('form of address and display: own row only, known values only', async () => {
    await setupUsers();
    await as(userA);
    await db.query(`update public.preferences set address_form = 'female', theme = 'dark'`);
    await expectError(`update public.preferences set address_form = 'other'`, [], /address_form_check/);
    await as(userB);
    const r = await db.query('select address_form, theme from public.preferences');
    assert.deepEqual(r.rows, [{ address_form: null, theme: 'light' }]);
  });

  await test('complete sets completed_at; reopening clears it', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'להשלים' });
    const c = (await db.query('select * from public.task_complete($1, true, $2, $3)', [t.id, t.version, op()])).rows[0];
    assert.equal(c.status, 'completed');
    assert.ok(c.completed_at);
    const o = (await db.query('select * from public.task_complete($1, false, $2, $3)', [t.id, c.version, op()])).rows[0];
    assert.equal(o.status, 'not_started');
    assert.equal(o.completed_at, null);
  });

  await test('delete goes to the recycle bin; restore brings back the same task without duplicates', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'למחוק' });
    await db.query('select public.task_delete($1, $2, $3)', [t.id, t.version, op()]);
    assert.equal((await search()).length, 0);
    assert.deepEqual((await search({ deleted: true })).map((x) => x.id), [t.id]);
    await db.query('select public.task_restore($1, $2)', [t.id, op()]);
    await db.query('select public.task_restore($1, $2)', [t.id, op()]);
    const all = await db.query('select id from public.tasks');
    assert.deepEqual(all.rows.map((x) => x.id), [t.id]);
    assert.equal((await search()).length, 1);
  });

  await test('restore is refused after 30 days in the recycle bin', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'ישן' });
    await asAdmin();
    await db.query(`update public.tasks set deleted_at = now() - interval '31 days' where id = $1`, [t.id]);
    await as(userA);
    assert.equal((await search({ deleted: true })).length, 0);
    await expectError('select public.task_restore($1, $2)', [t.id, op()], /task not found/);
  });

  await test('deleting a category moves its tasks to "כללי" and deletes no task', async () => {
    await setupUsers();
    await as(userA);
    const work = (await db.query(`select id from public.categories where name = 'עבודה וקריירה'`)).rows[0].id;
    const general = (await db.query(`select id from public.categories where is_default_general`)).rows[0].id;
    const t = await save({ title: 'מייל ללקוח', category_id: work });
    const moved = (await db.query('select public.category_delete($1) as n', [work])).rows[0].n;
    assert.equal(moved, 1);
    const r = await db.query('select category_id from public.tasks where id = $1', [t.id]);
    assert.equal(r.rows[0].category_id, general);
    await expectError('select public.category_delete($1)', [general], /cannot be deleted/);
  });

  await test("categories: unique names per user; cannot touch another user's", async () => {
    await setupUsers();
    await as(userA);
    await db.query(`insert into public.categories (name, color) values ('תחביב חדש', 'couple')`);
    await expectError(`insert into public.categories (name, color) values (' תחביב חדש ', 'work')`, [], /categories_name_per_user/);
    await expectError(`insert into public.categories (user_id, name) values ($1, 'פריצה')`, [userB], /row-level security|permission denied/);
    await as(userB);
    const own = await db.query(`select count(*)::int as n from public.categories where name = 'תחביב חדש'`);
    assert.equal(own.rows[0].n, 0);
    const catA = await db.query(`select id from public.categories where user_id = $1`, [userA]);
    assert.equal(catA.rowCount, 0);
    await asAdmin();
    const a1 = (await db.query(`select id from public.categories where user_id = $1 and name = 'תחביב חדש'`, [userA])).rows[0].id;
    await as(userB);
    const upd = await db.query(`update public.categories set name = 'x' where id = $1`, [a1]);
    assert.equal(upd.rowCount, 0);
    await expectError('select public.category_delete($1)', [a1], /category not found/);
  });

  await test('task history and idempotency records are private', async () => {
    await setupUsers();
    await as(userA);
    await save({ title: 'א' });
    await as(userB);
    assert.equal((await db.query('select * from public.task_history')).rowCount, 0);
    await expectError('select * from private.idempotency', [], /permission denied/);
  });

  // ---- Administrator (PRD FR18) ----
  const adminId = randomUUID();
  const setupAdmin = async () => {
    await setupUsers();
    await db.query(`insert into auth.users (id, email, role, password_hash) values ($1, 'admin@example.test', 'admin', 'h')`, [adminId]);
  };

  await test('accounts and sessions cannot be read by any signed-in user, admin included', async () => {
    await setupAdmin();
    for (const id of [userA, adminId]) {
      await as(id);
      await expectError('select * from auth.users', [], /permission denied/);
      await expectError('select * from private.sessions', [], /permission denied/);
    }
  });

  await test('admin functions are refused for regular users and for visitors', async () => {
    await setupAdmin();
    const calls = [
      ['select * from public.admin_list_users()', []],
      [`select public.admin_create_user('x@example.test', 'h', 'x')`, []],
      ['select public.admin_set_blocked($1, true)', [userB]],
      [`select public.admin_reset_password($1, 'h2')`, [userB]],
    ];
    await as(userA);
    for (const [sql, params] of calls) await expectError(sql, params, /admin only/);
    await asAnon();
    for (const [sql, params] of calls) await expectError(sql, params, /permission denied/);
  });

  await test('admin lists, adds, blocks and resets; blocking and reset end the sessions', async () => {
    await setupAdmin();
    const session = () => db.query(`insert into private.sessions (token_hash, user_id, expires_at) values ('t', $1, now() + interval '1 day')`, [userA]);
    const sessions = async () => {
      await asAdmin();
      return (await db.query('select 1 from private.sessions where user_id = $1', [userA])).rowCount;
    };
    await session();
    await as(adminId);
    assert.equal((await db.query('select * from public.admin_list_users()')).rowCount, 3);
    await db.query(`select public.admin_create_user(' New@Example.test ', 'h', 'חדש')`);
    const added = (await db.query('select * from public.admin_list_users()')).rows.find((u) => u.email === 'new@example.test');
    assert.equal(added.role, 'user');
    assert.equal(added.display_name, 'חדש');
    await db.query('select public.admin_set_blocked($1, true)', [userA]);
    assert.equal(await sessions(), 0);
    await session();
    await as(adminId);
    await db.query('select public.admin_set_blocked($1, false)', [userA]);
    await db.query(`select public.admin_reset_password($1, 'h2')`, [userA]);
    assert.equal(await sessions(), 0);
    const { rows } = await db.query('select password_hash, blocked_at from auth.users where id = $1', [userA]);
    assert.deepEqual(rows[0], { password_hash: 'h2', blocked_at: null });
  });

  await test('admin cannot block themselves, and a blocked admin loses the role', async () => {
    await setupAdmin();
    await as(adminId);
    await expectError('select public.admin_set_blocked($1, true)', [adminId], /cannot block yourself/);
    await asAdmin();
    await db.query('update auth.users set blocked_at = now() where id = $1', [adminId]);
    await as(adminId);
    await expectError('select * from public.admin_list_users()', [], /admin only/);
  });

  await test("admin cannot see or change other people's content", async () => {
    await setupAdmin();
    await as(userA);
    const t = await db.query(`select id, version from public.task_save(null, '{"title":"פרטי"}', null, $1)`, [randomUUID()]);
    await as(adminId);
    for (const table of ['tasks', 'task_history']) {
      assert.equal((await db.query(`select 1 from public.${table}`)).rowCount, 0, table);
    }
    const foreign = async (sql) => (await db.query(sql, [adminId])).rowCount;
    assert.equal(await foreign('select 1 from public.profiles where id <> $1'), 0);
    assert.equal(await foreign('select 1 from public.preferences where user_id <> $1'), 0);
    assert.equal(await foreign('select 1 from public.categories where user_id <> $1'), 0);
    await expectError('select public.task_delete($1, $2, $3)', [t.rows[0].id, t.rows[0].version, randomUUID()], /task not found/);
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
