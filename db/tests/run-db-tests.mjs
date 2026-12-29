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
      [JSON.stringify({ title: 'x', due_date: '2030-12-10', due_at: '2030-12-10T10:00:00Z' }), op()],
      /tasks_one_due/,
    );
    await expectError(
      'select public.task_save(null, $1, null, $2)',
      [JSON.stringify({ title: 'x', scheduled_start: '2030-12-10T10:00:00Z', scheduled_end: '2030-12-10T09:00:00Z' }), op()],
      /tasks_schedule_order/,
    );
  });

  await test('changing the scheduled time does not change the due date', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'מצגת', due_date: '2030-12-20', scheduled_start: '2030-12-10T08:00:00Z' });
    const u = await save({ title: 'מצגת', due_date: '2030-12-20', scheduled_start: '2030-12-12T08:00:00Z' }, t.id, t.version);
    assert.equal(u.due_date.toISOString().slice(0, 10) <= '2030-12-20', true);
    const d = await db.query(`select to_char(due_date, 'YYYY-MM-DD') as d from public.tasks where id = $1`, [t.id]);
    assert.equal(d.rows[0].d, '2030-12-20');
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
    await save({ title: 'חלב של ב', due_date: '2030-12-08' });
    const catB = (await db.query(`select id from public.categories where name = 'כללי'`)).rows[0].id;
    await as(userA);
    await save({ title: 'חלב של א', due_date: '2030-12-08' });
    const all = await search({ query: 'חלב' });
    assert.deepEqual(all.map((t) => t.title), ['חלב של א']);
    assert.equal((await search({ date: 'today', today: '2030-12-08' })).length, 1);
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
    await save({ title: 'ריצה', category_id: cat, due_date: '2030-12-08' });
    await save({ title: 'רופא', category_id: cat, due_date: '2030-12-01' });
    await save({ title: 'בלי תאריך' });
    await save({ title: 'הושלמה', status: 'completed', due_date: '2030-12-08' });
    const today = '2030-12-08';
    assert.deepEqual((await search({ date: 'today', today, status: 'open' })).map((t) => t.title), ['ריצה']);
    assert.deepEqual((await search({ date: 'overdue', today })).map((t) => t.title), ['רופא']);
    assert.deepEqual((await search({ date: 'none', today })).map((t) => t.title), ['בלי תאריך']);
    assert.equal((await search({ category: cat })).length, 2);
    assert.deepEqual((await search({ status: 'completed' })).map((t) => t.title), ['הושלמה']);
  });

  await test('"when" may be a day without an hour, and appears in the date filters', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'לשתול עציץ', scheduled_date: '2030-12-08' });
    const today = '2030-12-08';
    assert.deepEqual((await search({ date: 'today', today })).map((x) => x.title), ['לשתול עציץ']);
    assert.equal((await search({ date: 'week', today })).length, 1);
    assert.equal((await search({ date: 'none', today })).length, 0);
    assert.equal((await search({ date: 'overdue', today: '2030-12-10' })).length, 0);
    await save({ title: 'לשתול עציץ', scheduled_date: '2030-12-09' }, t.id, t.version);
    const h = await db.query('select event_type from public.task_history where task_id = $1 order by created_at, event_type', [t.id]);
    assert.deepEqual(h.rows.map((x) => x.event_type).sort(), ['created', 'rescheduled']);
    await expectError(
      'select public.task_save(null, $1, null, $2)',
      [JSON.stringify({ title: 'x', scheduled_date: '2030-12-10', scheduled_start: '2030-12-10T10:00:00Z' }), op()],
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

  // ------------------------------------------------------------------ Stage 3: subtasks and recurrence
  const today = async (plus = 0) =>
    (await db.query(`select ((now() at time zone 'Asia/Jerusalem')::date + $1::int)::text as d`, [plus])).rows[0].d;
  const rule = (start, r = {}) => ({ frequency: 'daily', interval: 1, weekdays: null, until: null, count: null, ...r, start });
  const template = (t = {}) => ({
    title: 'ספורט', description: null, category_id: null, urgency: null, duration_minutes: null, time: null,
    due_offset: null, due_time: null, status: 'not_started', subtasks: [], ...t,
  });
  const repeat = async (r, t = {}, id = null, version = null, opId = op()) =>
    (await db.query('select * from public.recurrence_create($1, $2, $3, $4, $5)', [id, JSON.stringify(r), JSON.stringify(template(t)), version, opId])).rows[0];
  const future = async (task, r, t = {}, rv = 1, opId = op()) =>
    (await db.query('select * from public.recurrence_change_future($1, $2, $3, $4, $5, $6)', [task.id, JSON.stringify(r), JSON.stringify(template(t)), task.version, rv, opId])).rows[0];
  const complete = async (t) =>
    (await db.query('select * from public.task_complete($1, true, $2, $3)', [t.id, t.version, op()])).rows[0];
  /** The occurrences that exist, in order, with their local day and hour. */
  const occurrences = async () =>
    (await db.query(`select id, title, status, version, deleted_at, occurrence_key::text as key, recurrence_id,
        coalesce(scheduled_date::text, to_char(scheduled_start at time zone 'Asia/Jerusalem', 'YYYY-MM-DD HH24:MI')) as at
      from public.tasks where recurrence_id is not null order by occurrence_key`)).rows;
  const days = async (r, to) =>
    (await db.query(
      `select day::text from private.rule_days(jsonb_populate_record(null::public.recurrence_rules, $1), $2)`,
      [JSON.stringify({ repeat_interval: 1, ...r }), to])).rows.map((x) => x.day);
  const subtasks = async (id) =>
    (await db.query('select * from public.tasks where parent_id = $1 and deleted_at is null order by created_at, id', [id])).rows;

  await test('the 31st moves to the last day of a short month and comes back', async () => {
    assert.deepEqual(await days({ frequency: 'monthly', start_date: '2027-01-31', month_day: 31 }, '2027-05-31'),
      ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
    assert.deepEqual(await days({ frequency: 'monthly', start_date: '2028-01-30', month_day: 30 }, '2028-03-30'), ['2028-01-30', '2028-02-29', '2028-03-30']);
    assert.deepEqual(await days({ frequency: 'monthly', start_date: '2027-11-30', month_day: 30, repeat_interval: 3 }, '2028-03-01'), ['2027-11-30', '2028-02-29']);
  });

  await test('daily and weekly days, intervals and an end date', async () => {
    assert.deepEqual(await days({ frequency: 'daily', start_date: '2027-01-01', repeat_interval: 3, until_date: '2027-01-08' }, '2027-02-01'),
      ['2027-01-01', '2027-01-04', '2027-01-07']);
    assert.deepEqual(await days({ frequency: 'weekly', start_date: '2027-01-04', repeat_interval: 2, weekdays: [0, 2] }, '2027-01-31'),
      ['2027-01-05', '2027-01-17', '2027-01-19', '2027-01-31']);
  });

  await test('the local hour stays the same when summer time starts and ends', async () => {
    await setupUsers();
    await asAdmin();
    for (const [start, hours] of [['2027-03-25', [7, 6]], ['2027-10-30', [6, 7]]]) {
      await db.query(`with r as materialized (select x as r from private.insert_rule($1, $2, $3, 'Asia/Jerusalem', null) x)
        select private.create_occurrence(r.r, $4::date + k) from r, generate_series(0, 1) k`,
        [userA, JSON.stringify(rule(start)), JSON.stringify(template({ time: '09:00', duration_minutes: 60 })), start]);
      const made = await db.query(`select extract(hour from scheduled_start at time zone 'UTC')::int as utc,
          to_char(scheduled_start at time zone 'Asia/Jerusalem', 'HH24:MI') as at from public.tasks where occurrence_key >= $1::date and occurrence_key <= $1::date + 1 order by occurrence_key`, [start]);
      assert.deepEqual(made.rows.map((x) => x.at), ['09:00', '09:00']);
      assert.deepEqual(made.rows.map((x) => x.utc), hours);
    }
  });

  await test('catching up creates the current day once, without a pile of missed ones', async () => {
    await setupUsers();
    await asAdmin();
    await db.query(`select private.insert_rule($1, $2, $3, 'Asia/Jerusalem', null)`, [userA, JSON.stringify(rule(await today(-10))), JSON.stringify(template())]);
    await as(userA);
    await db.query('select public.recurrence_catch_up()');
    const first = await occurrences();
    assert.deepEqual(first.map((o) => o.key), [await today(), await today(1), await today(2)]);
    await db.query('select public.task_delete($1, $2, $3)', [first[1].id, first[1].version, op()]);
    await asAdmin();
    await db.query('delete from public.tasks where id = $1', [first[2].id]); // emptied from the recycle bin
    await db.query('update public.recurrence_rules set checked_day = null');
    await as(userA);
    await db.query('select public.recurrence_catch_up()');
    await db.query('select public.recurrence_catch_up()');
    assert.deepEqual((await occurrences()).map((o) => o.id), [first[0].id, first[1].id]);
    assert.equal((await db.query('select version from public.recurrence_rules')).rows[0].version, '1');
  });

  await test('completing one occurrence does not complete the series', async () => {
    await setupUsers();
    await as(userA);
    const t = await repeat(rule(await today()), { subtasks: ['נעליים', 'מים'] });
    const [step] = await subtasks(t.id);
    await complete(step);
    await complete(t);
    const all = await occurrences();
    assert.deepEqual(all.map((o) => o.status), ['completed', 'not_started', 'not_started']);
    const next = await subtasks(all[1].id);
    assert.deepEqual(next.map((s) => [s.title, s.status]), [['נעליים', 'not_started'], ['מים', 'not_started']]);
    assert.deepEqual((await search()).map((x) => x.id), all.map((o) => o.id)); // subtasks are not in the list; nearest first
  });

  await test('ends after N times; the same request twice makes one series', async () => {
    await setupUsers();
    await as(userA);
    const id = op();
    const r = rule(await today(), { count: 2 });
    const a = await repeat(r, {}, null, null, id);
    const b = await repeat(r, {}, null, null, id);
    assert.equal(a.id, b.id);
    assert.equal((await occurrences()).length, 2);
    const info = async (t) => (await db.query('select public.task_recurrence($1) as r', [t])).rows[0].r;
    assert.equal((await info(a.id)).count, 2);
    assert.equal((await info((await occurrences())[1].id)).count, 1);
  });

  await test('changing one occurrence leaves the others; "all following" keeps past, completed and changed ones', async () => {
    await setupUsers();
    await as(userA);
    const start = await today(3);
    const weekly = (d, wd) => rule(d, { frequency: 'weekly', weekdays: [wd] });
    const dow = async (d) => (await db.query('select extract(dow from $1::date)::int as d', [d])).rows[0].d;
    const a = await repeat(weekly(start, await dow(start)), { time: '18:00' });
    let [first, second] = await occurrences();
    await save({ title: 'ספורט בחוץ', scheduled_date: await today(11) }, second.id, second.version);
    assert.deepEqual((await occurrences()).map((o) => o.title), ['ספורט', 'ספורט בחוץ']);
    const moved = await today(4);
    const r = await future(a, weekly(moved, await dow(moved)), { title: 'יוגה', time: '19:00', due_offset: 1 });
    assert.equal(r.id, first.id);
    const all = await occurrences();
    assert.deepEqual(all.map((o) => [o.title, o.at]), [['יוגה', `${moved} 19:00`], ['ספורט בחוץ', await today(11)], ['יוגה', `${await today(11)} 19:00`]]);
    assert.equal(new Set(all.map((o) => o.recurrence_id)).size, 1);
    await expectError('select public.recurrence_change_future($1, $2, $3, $4, 1, $5)',
      [r.id, JSON.stringify(rule(moved)), JSON.stringify(template()), a.version, op()], /changed elsewhere|conflict|version/i);
  });

  await test('"all following" from the middle: earlier ones stay, dates cannot go back before them', async () => {
    await setupUsers();
    await as(userA);
    await repeat(rule(await today()));
    const [, second, third] = await occurrences();
    await complete(third);
    await expectError('select public.recurrence_change_future($1, $2, $3, $4, 1, $5)',
      [second.id, JSON.stringify(rule(await today())), JSON.stringify(template()), second.version, op()], (e) => e.code === 'MK425');
    await future(second, rule(await today(1)), { title: 'חדש' });
    assert.deepEqual((await occurrences()).map((o) => [o.key, o.title, o.status]), [
      [await today(), 'ספורט', 'not_started'], [await today(1), 'חדש', 'not_started'], [await today(2), 'ספורט', 'completed'],
    ]);
  });

  await test('a monthly series of the 31st stays on the 31st when it is changed in a short month', async () => {
    await setupUsers();
    await asAdmin();
    const r = (await db.query(`select (private.insert_rule($1, $2, $3, 'Asia/Jerusalem', null)).id`, [userA, JSON.stringify(rule('2031-01-31', { frequency: 'monthly' })), JSON.stringify(template())])).rows[0].id;
    await db.query('select private.fill_series($1)', [r]);
    await as(userA);
    const [, feb] = await occurrences();
    assert.equal(feb.key, '2031-02-28');
    await future(feb, rule('2031-02-28', { frequency: 'monthly' }), { title: 'חשבונות' });
    assert.deepEqual((await occurrences()).map((o) => [o.key, o.title]), [['2031-01-31', 'ספורט'], ['2031-02-28', 'חשבונות'], ['2031-03-31', 'חשבונות']]);
  });

  await test('stopping a series: later open ones go to the recycle bin, completed ones stay, twice is the same as once', async () => {
    await setupUsers();
    await as(userA);
    const a = await repeat(rule(await today()));
    await complete((await occurrences())[1]);
    for (let i = 0; i < 2; i++) await db.query('select public.recurrence_stop($1, false, 1)', [a.id]);
    assert.deepEqual((await occurrences()).map((o) => [o.status, o.deleted_at !== null]), [['not_started', false], ['completed', false], ['not_started', true]]);
    await asAdmin();
    await db.query('update public.recurrence_rules set checked_day = null');
    await as(userA);
    await db.query('select public.recurrence_catch_up()');
    assert.equal((await occurrences()).length, 3);
  });

  await test('an existing task can start to repeat and keeps its subtasks', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'קניות', subtasks: ['חלב', 'לחם'] });
    assert.deepEqual((await subtasks(t.id)).map((s) => s.title), ['חלב', 'לחם']);
    const r = await repeat(rule(await today()), { title: 'קניות' }, t.id, t.version);
    assert.equal(r.id, t.id);
    const all = await occurrences();
    assert.equal(all.length, 3);
    assert.deepEqual((await subtasks(all[2].id)).map((s) => s.title), ['חלב', 'לחם']);
    await expectError('select public.recurrence_create(null, $1, $2, null, $3)', [JSON.stringify(rule(await today(-1))), JSON.stringify(template()), op()], /past/);
  });

  await test('a deleted category in a series becomes "כללי"', async () => {
    await setupUsers();
    await as(userA);
    const c = (await db.query(`select id from public.categories where name = 'בריאות'`)).rows[0]?.id ?? (await db.query('select id from public.categories where not is_default_general limit 1')).rows[0].id;
    const t = await repeat(rule(await today()), { category_id: c });
    await db.query('select public.category_delete($1)', [c]);
    await asAdmin();
    await db.query(`select private.create_occurrence(r, $2::date) from public.recurrence_rules r where r.id = $1`, [t.recurrence_id, await today(9)]);
    const general = await db.query(`select distinct c.is_default_general as g from public.tasks t join public.categories c on c.id = t.category_id where t.recurrence_id = $1`, [t.recurrence_id]);
    assert.deepEqual(general.rows, [{ g: true }]);
  });

  await test('a new date cannot be in the past; a date that passed since may stay', async () => {
    await setupUsers();
    await as(userA);
    const past = (f, id = null, v = null) => expectError('select public.task_save($1, $2, $3, $4)', [id, JSON.stringify({ title: 'x', ...f }), v, op()], (e) => e.code === 'MK426');
    await past({ scheduled_date: await today(-1) });
    await past({ due_date: await today(-1) });
    await past({ scheduled_start: `${await today(-1)}T10:00:00Z` });
    const t = await save({ title: 'x', scheduled_date: await today(), due_date: await today() });
    await past({ due_date: await today(-1) }, t.id, t.version);
    await asAdmin();
    const day = await today(-5);
    const old = (await db.query('update public.tasks set scheduled_date = $2, due_date = $2 where id = $1 returning version', [t.id, day])).rows[0];
    await as(userA);
    const kept = await save({ title: 'שם חדש', scheduled_date: day, due_date: day }, t.id, old.version);
    assert.equal(kept.title, 'שם חדש');
    await past({ scheduled_date: await today(-4), due_date: day }, t.id, kept.version);
    await expectError('select public.recurrence_create(null, $1, $2, null, $3)',
      [JSON.stringify(rule(await today())), JSON.stringify(template({ due_offset: -1 })), op()], (e) => e.code === 'MK426');
  });

  await test('subtasks: one level, found by name through their task, deleted with it', async () => {
    await setupUsers();
    await as(userA);
    const t = await save({ title: 'טיול' });
    const s = await save({ title: 'לארוז אוהל', parent_id: t.id });
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'x', parent_id: s.id }), op()], /subtask/);
    assert.deepEqual((await search({ query: 'אוהל' })).map((x) => x.id), [t.id]);
    assert.deepEqual((await search()).map((x) => x.id), [t.id]);
    await as(userB);
    assert.equal((await search({ query: 'אוהל' })).length, 0);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'x', parent_id: t.id }), op()], /task not found/);
    assert.equal((await subtasks(t.id)).length, 0);
    await asAdmin();
    await db.query('delete from public.tasks where id = $1', [t.id]);
    assert.equal((await db.query('select 1 from public.tasks where id = $1', [s.id])).rowCount, 0);
  });

  await test("nobody can read, change or stop another user's series", async () => {
    await setupUsers();
    await as(userA);
    const t = await repeat(rule(await today()));
    await expectError(`update public.recurrence_rules set until_date = null`, [], /permission denied/);
    await as(userB);
    assert.equal((await db.query('select 1 from public.recurrence_rules')).rowCount, 0);
    assert.equal((await db.query('select public.task_recurrence($1) as r', [t.id])).rows[0].r, null);
    await expectError('select public.recurrence_stop($1, true, 1)', [t.id], /task not found/);
    await expectError('select public.recurrence_create($1, $2, $3, 1, $4)', [t.id, JSON.stringify(rule(await today())), JSON.stringify(template()), op()], /task not found/);
    await expectError('select public.recurrence_change_future($1, $2, $3, $4, 1, $5)', [t.id, JSON.stringify(rule(await today())), JSON.stringify(template()), t.version, op()], /task not found/);
    await asAnon();
    await expectError('select public.recurrence_catch_up()', [], /permission denied/);
  });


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

  // ------------------------------------------------------------------ Stage 4: calendar
  const event = async (f, id = null, version = null, opId = op()) =>
    (await db.query('select * from public.event_save($1, $2, $3, $4)', [id, JSON.stringify({ title: 'פגישה', timezone: 'Asia/Jerusalem', ...f }), version, opId])).rows[0];
  const eventError = (f, re, id = null, version = null) =>
    expectError('select public.event_save($1, $2, $3, $4)', [id, JSON.stringify({ title: 'פגישה', timezone: 'Asia/Jerusalem', ...f }), version, op()], re);

  await test('events: create once, change with the right version, delete', async () => {
    await setupUsers();
    await as(userA);
    const day = await today(1);
    const f = { starts_at: `${day}T20:00Z`, ends_at: `${await today(2)}T01:00Z` };
    const opId = op();
    const e = await event(f, null, null, opId);
    assert.equal((await event(f, null, null, opId)).id, e.id);
    assert.equal((await db.query('select 1 from public.calendar_events')).rowCount, 1);
    const whole = await event({ start_date: day, end_date: day }, e.id, e.version);
    assert.equal(whole.starts_at, null);
    await eventError(f, /changed elsewhere/, e.id, e.version);
    await expectError('select public.event_delete($1, $2)', [e.id, e.version], /changed elsewhere/);
    await db.query('select public.event_delete($1, $2)', [e.id, whole.version]);
    await db.query('select public.event_delete($1, $2)', [e.id, whole.version]);
    assert.equal((await db.query('select 1 from public.calendar_events')).rowCount, 0);
  });

  await test('events: the end follows the start, hours or days, and nothing new in the past', async () => {
    await setupUsers();
    await as(userA);
    const [day, next, before] = [await today(1), await today(2), await today(-1)];
    await eventError({ starts_at: `${next}T10:00Z`, ends_at: `${day}T10:00Z` }, /events_order/);
    await eventError({ start_date: next, end_date: day }, /events_order/);
    await eventError({ start_date: day, end_date: next, starts_at: `${day}T10:00Z` }, /events_days_or_hours/);
    await eventError({ start_date: day }, /events_days_or_hours/);
    await eventError({ start_date: before, end_date: day }, /in the past/);
    const e = await event({ start_date: day, end_date: day });
    await asAdmin();
    await db.query('update public.calendar_events set start_date = $1 where id = $2', [before, e.id]);
    await as(userA);
    const kept = await event({ title: 'שם אחר', start_date: before, end_date: day }, e.id, Number(e.version) + 1);
    assert.equal(kept.title, 'שם אחר');
  });

  await test('events: the mark that it took place stays until it is taken off', async () => {
    await setupUsers();
    await as(userA);
    const day = { start_date: await today(1), end_date: await today(1) };
    const e = await event(day);
    assert.equal(e.completed_at, null);
    const marked = await event({ ...day, happened: true }, e.id, e.version);
    assert.ok(marked.completed_at);
    const renamed = await event({ ...day, title: 'שם אחר' }, e.id, marked.version);
    assert.deepEqual(renamed.completed_at, marked.completed_at);
    assert.equal((await event({ ...day, happened: false }, e.id, renamed.version)).completed_at, null);
  });

  await test("events and available hours of another user are out of reach", async () => {
    await setupUsers();
    await as(userA);
    const day = await today(1);
    const e = await event({ start_date: day, end_date: day });
    const hours = JSON.stringify([{ weekday: 0, kind: 'available', start: '09:00', end: '17:00' }, { weekday: 0, kind: 'break', start: '12:00', end: '13:00' }]);
    await db.query('select public.availability_save($1)', [hours]);
    await db.query('select public.availability_save($1)', [hours]); // replaces, never adds
    assert.equal((await db.query('select 1 from public.availability')).rowCount, 2);
    await expectError(`insert into public.availability values ($1, 1, 'break', '09:00', '10:00')`, [userA], /permission denied/);
    await expectError('delete from public.calendar_events', [], /permission denied/);
    await as(userB);
    assert.equal((await db.query('select 1 from public.calendar_events')).rowCount, 0);
    assert.equal((await db.query('select 1 from public.availability')).rowCount, 0);
    await eventError({ start_date: day, end_date: day }, /event not found/, e.id, e.version);
    await db.query('select public.event_delete($1, $2)', [e.id, e.version]).catch(() => undefined);
    await asAdmin();
    assert.equal((await db.query('select 1 from public.calendar_events where id = $1', [e.id])).rowCount, 1);
    await asAnon();
    await expectError('select public.availability_save($1)', ['[]'], /permission denied/);
  });

  await test('events: a deleted category leaves them in the general one', async () => {
    await setupUsers();
    await as(userA);
    const day = await today(1);
    const own = (await db.query(`select id from public.categories where not is_default_general limit 1`)).rows[0].id;
    const e = await event({ start_date: day, end_date: day, category_id: own });
    await db.query('select public.category_delete($1)', [own]);
    const { rows } = await db.query('select c.is_default_general as g from public.calendar_events e join public.categories c on c.id = e.category_id where e.id = $1', [e.id]);
    assert.deepEqual(rows, [{ g: true }]);
  });

  await test('recurrence: later times are planned in the calendar without repeating existing tasks', async () => {
    await setupUsers();
    await as(userA);
    const start = await today();
    await repeat(rule(start, { count: 10 }), { time: '18:00', duration_minutes: 60 });
    const existing = (await db.query('select count(*)::int as n from public.tasks where recurrence_id is not null')).rows[0].n;
    const { rows } = await db.query('select * from public.recurrence_planned($1, $2)', [start, await today(30)]);
    assert.equal(rows.length + existing, 10);
    assert.equal(rows[0].title, 'ספורט');
    assert.ok(rows.every((r) => r.start_time.startsWith('18:00') && r.duration_minutes === 60 && r.task_id));
    await as(userB);
    assert.equal((await db.query('select * from public.recurrence_planned($1, $2)', [start, await today(30)])).rowCount, 0);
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
    await as(userA);
    await db.query(`select public.note_save(null, 'פרטי', null, $1)`, [randomUUID()]);
    await db.query('select public.mood_save(1, 5)');
    await db.query(`select public.plan_store(current_date + 1, '{"items":[]}')`);
    await as(adminId);
    for (const table of ['tasks', 'task_history', 'notes', 'brain_dumps', 'mood_checks', 'ai_proposals']) {
      assert.equal((await db.query(`select 1 from public.${table}`)).rowCount, 0, table);
    }
    const foreign = async (sql) => (await db.query(sql, [adminId])).rowCount;
    assert.equal(await foreign('select 1 from public.profiles where id <> $1'), 0);
    assert.equal(await foreign('select 1 from public.preferences where user_id <> $1'), 0);
    assert.equal(await foreign('select 1 from public.categories where user_id <> $1'), 0);
    await expectError('select public.task_delete($1, $2, $3)', [t.rows[0].id, t.rows[0].version, randomUUID()], /task not found/);
  });
  // ---- Stage 5: notes, brain dumps, AI cap ----
  const row = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const addNote = (body = 'רעיון') => row('select * from public.note_save(null, $1, null, $2)', [body, randomUUID()]);
  const addDump = (items = [{}, {}, {}]) =>
    row('select * from public.brain_dump_store($1, $2, $3, null)', ['טקסט', '[]', JSON.stringify({ items, questions: [] })]);
  const approve = (id, items, op = randomUUID()) => row('select * from public.brain_dump_approve($1, $2, $3)', [id, JSON.stringify(items), op]);

  await test('notes: save, edit with version, delete, restore; other users see nothing', async () => {
    await setupUsers();
    await as(userA);
    const n = await addNote('  ללמוד גיטרה ');
    assert.equal(n.body, 'ללמוד גיטרה');
    const e = await row('select * from public.note_save($1, $2, $3, $4)', [n.id, 'חדש', n.version, randomUUID()]);
    await expectError('select public.note_save($1, $2, $3, $4)', [n.id, 'ישן', n.version, randomUUID()], /changed elsewhere/);
    await expectError('select public.note_save(null, $1, null, $2)', ['  ', randomUUID()], /check constraint/);
    await expectError(`insert into public.notes (user_id, body) values ($1, 'x')`, [userA], /permission denied/);
    await db.query('select public.note_delete($1, $2)', [n.id, e.version]);
    await as(userB);
    assert.equal((await db.query('select 1 from public.notes')).rowCount, 0);
    await expectError('select public.note_restore($1)', [n.id], /note not found/);
    await as(userA);
    await db.query('select public.note_restore($1)', [n.id]);
    assert.equal((await row('select deleted_at from public.notes')).deleted_at, null);
  });

  await test('a note becomes a task once, and stays a note when the task is not valid', async () => {
    await setupUsers();
    await as(userA);
    const n = await addNote();
    const call = 'select public.note_to_task($1, $2, $3, $4) as id';
    await expectError(call, [n.id, '{"title":""}', n.version, randomUUID()], /check constraint/);
    assert.equal((await row('select deleted_at from public.notes')).deleted_at, null);
    const args = [n.id, '{"title":"לקנות גיטרה"}', n.version, randomUUID()];
    const first = await row(call, args);
    assert.equal((await row(call, args)).id, first.id);
    assert.equal((await db.query('select 1 from public.tasks')).rowCount, 1);
    assert.notEqual((await row('select deleted_at from public.notes')).deleted_at, null);
  });

  await test('brain dump: nothing is saved before approval, and only the approved part after it', async () => {
    await setupUsers();
    await as(userA);
    const d = await addDump();
    const count = async (t) => (await db.query(`select 1 from public.${t}`)).rowCount;
    assert.deepEqual([await count('tasks'), await count('notes')], [0, 0]);
    const op = randomUUID();
    const items = [{ index: 0, task: { title: 'לקנות חלב' } }, { index: 2, note: 'רעיון' }];
    assert.deepEqual((await approve(d.id, items, op)).saved, [0, 2]);
    assert.deepEqual((await approve(d.id, items, op)).saved, [0, 2]); // the same request again
    assert.deepEqual([await count('tasks'), await count('notes')], [1, 1]);
    const sql = 'select public.brain_dump_approve($1, $2, $3)';
    await expectError(sql, [d.id, JSON.stringify([{ index: 0, task: { title: 'שוב' } }]), randomUUID()], /already approved/);
    await expectError(sql, [d.id, JSON.stringify([{ index: 3, note: 'x' }]), randomUUID()], /no such suggestion/);
    // One bad item: none of them is saved.
    await expectError(sql, [d.id, JSON.stringify([{ index: 1, task: { title: 'טוב', due_date: '2020-01-01' } }]), randomUUID()], /in the past/);
    assert.equal(await count('tasks'), 1);
  });

  await test('brain dump history: private, and deleting it keeps the approved tasks', async () => {
    await setupUsers();
    await as(userA);
    const d = await addDump();
    await approve(d.id, [{ index: 0, task: { title: 'לקנות חלב' } }]);
    await as(userB);
    assert.equal((await db.query('select 1 from public.brain_dumps')).rowCount, 0);
    await expectError('select public.brain_dump_approve($1, $2, $3)', [d.id, '[]', randomUUID()], /dump not found/);
    await db.query('select public.brain_dump_delete(null)');
    await as(userA);
    assert.equal((await db.query('select 1 from public.brain_dumps')).rowCount, 1);
    await db.query('select public.brain_dump_delete(null)');
    assert.equal((await db.query('select 1 from public.brain_dumps')).rowCount, 0);
    assert.equal((await db.query('select 1 from public.tasks')).rowCount, 1);
  });

  await test('answers replace the earlier suggestions only while nothing was approved from them', async () => {
    await setupUsers();
    await as(userA);
    const again = (id) => db.query(`select public.brain_dump_store('טקסט', '[]', '{"items":[],"questions":[]}', $1)`, [id]);
    const a = await addDump();
    await again(a.id);
    assert.equal((await db.query('select 1 from public.brain_dumps')).rowCount, 1);
    const b = await addDump();
    await approve(b.id, [{ index: 0, note: 'רעיון' }]);
    await again(b.id);
    assert.equal((await db.query('select 1 from public.brain_dumps')).rowCount, 3);
  });

  await test('AI cap: held before the call, counted per month, and out of reach for users', async () => {
    await setupUsers();
    await asAdmin();
    const reserve = async (cost) => (await row('select private.ai_reserve($1, $2, $3, 5) as id', [userA, 'm', cost])).id;
    const id = await reserve(3);
    assert.ok(id);
    assert.equal(await reserve(2.5), null);
    await db.query('update private.ai_usage set cost_usd = 1 where id = $1', [id]);
    assert.ok(await reserve(2.5));
    await db.query(`update private.ai_usage set created_at = now() - interval '40 days'`);
    assert.equal(Number((await row('select private.ai_month_cost() as c')).c), 0);
    await as(userA);
    await expectError('select * from private.ai_usage', [], /permission denied/);
    await expectError('select private.ai_reserve($1, $2, 0, 5)', [userA, 'm'], /permission denied/);
  });

  // ---- Stage 6: mood, proposals, steps ----
  const addTask = (fields) => row('select * from public.task_save(null, $1, null, $2)', [JSON.stringify(fields), randomUUID()]);
  const dayFrom = (n) => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  await test('mood: at least one value, 1 to 5, own only, delete one or all', async () => {
    await setupUsers();
    await as(userB);
    const other = await row('select * from public.mood_save(5, 1)');
    await as(userA);
    await expectError('select public.mood_save(null, null)', [], /mood_checks_not_empty/);
    await expectError('select public.mood_save(6, 1)', [], /check constraint/);
    const m = await row('select * from public.mood_save(2, null)');
    await row('select * from public.mood_save(null, 5)');
    const mine = () => db.query('select 1 from public.mood_checks').then((r) => r.rowCount);
    assert.equal(await mine(), 2);
    await db.query('select public.mood_delete($1)', [other.id]);
    await db.query('select public.mood_delete($1)', [m.id]);
    assert.equal(await mine(), 1);
    await expectError('update public.mood_checks set load = 1', [], /permission denied/);
    await db.query('select public.mood_delete(null)');
    assert.equal(await mine(), 0);
    await as(userB);
    assert.equal(await mine(), 1);
    await asAnon();
    await expectError('select public.mood_save(1, 1)', [], /permission denied/);
  });

  const at = (n, time) => `${dayFrom(n)}T${time}:00+02:00`;
  const storePlan = (tasks) => row('select * from public.plan_store($1, $2)', [dayFrom(1), JSON.stringify({ items: tasks.map((t) => ({ taskId: t.id })) })]);
  const approvePlan = (id, items, op = randomUUID()) => db.query('select public.plan_approve($1, $2, $3)', [id, JSON.stringify(items), op]);
  const item = (t, from, to) => ({ id: t.id, version: t.version, scheduled_start: at(1, from), scheduled_end: at(1, to), duration_minutes: 30 });

  await test('plan: only approved tasks change, once, and all of them or none', async () => {
    await setupUsers();
    await as(userA);
    const [a, b, c] = [await addTask({ title: 'א', due_date: dayFrom(3) }), await addTask({ title: 'ב' }), await addTask({ title: 'ג' })];
    const plan = await storePlan([a, b]);
    const planned = () => db.query('select title from public.tasks where scheduled_start is not null').then((r) => r.rows.map((x) => x.title));
    await expectError('select public.plan_approve($1, $2, $3)', [plan.id, JSON.stringify([item(a, '09:00', '09:30'), item(c, '10:00', '10:30')]), randomUUID()], /not in the proposal/);
    await expectError('select public.plan_approve($1, $2, $3)', [plan.id, JSON.stringify([item(a, '09:00', '09:30'), { ...item(b, '10:00', '10:30'), version: 9 }]), randomUUID()], /version|changed|conflict/i);
    assert.deepEqual(await planned(), []);
    await as(userB);
    await expectError('select public.plan_approve($1, $2, $3)', [plan.id, JSON.stringify([item(a, '09:00', '09:30')]), randomUUID()], /proposal not found/);
    await as(userA);
    const op = randomUUID();
    await approvePlan(plan.id, [item(a, '09:00', '09:30')], op);
    await approvePlan(plan.id, [item(a, '09:00', '09:30')], op);
    assert.deepEqual(await planned(), ['א']);
    const now = await row('select due_date, duration_minutes, version from public.tasks where id = $1', [a.id]);
    assert.equal(now.duration_minutes, 30);
    assert.ok(now.due_date);
    await expectError('select public.plan_approve($1, $2, $3)', [plan.id, JSON.stringify([item(b, '10:00', '10:30')]), randomUUID()], /proposal is closed/);
    await expectError('select private.reschedule($1, $2, $3)', [userA, '{}', randomUUID()], /permission denied/);
  });

  await test('morning proposal: once a day, and a new proposal closes the earlier one', async () => {
    await setupUsers();
    await as(userA);
    const claim = async () => (await row('select public.morning_claim() as mine')).mine;
    assert.deepEqual([await claim(), await claim()], [true, false]);
    await row(`select * from public.morning_store('{"items":[]}')`);
    await expectError(`select public.morning_store('{"items":[]}')`, [], /no morning proposal/);
    await db.query(`select public.plan_store(target_day, '{"items":[]}') from public.ai_proposals`);
    const states = await db.query('select origin, state from public.ai_proposals order by created_at, origin desc');
    assert.deepEqual(states.rows.map((r) => `${r.origin} ${r.state}`), ['morning rejected', 'asked open']);
    await as(userB);
    assert.equal((await db.query('select 1 from public.ai_proposals')).rowCount, 0);
  });

  await test('steps: added together with an estimate, only to an own task that did not change', async () => {
    await setupUsers();
    await as(userA);
    const t = await addTask({ title: 'גדולה', scheduled_start: at(1, '09:00') });
    const add = (version, op = randomUUID()) => db.query('select public.task_add_steps($1, $2, 90, $3, $4)', [t.id, '["אחת","שתיים"]', version, op]);
    const op = randomUUID();
    await add(t.version, op);
    await add(t.version, op);
    assert.deepEqual((await db.query('select title from public.tasks where parent_id = $1 order by created_at', [t.id])).rows.map((r) => r.title), ['אחת', 'שתיים']);
    const now = await row('select duration_minutes, scheduled_end - scheduled_start = interval \'90 minutes\' as fits from public.tasks where id = $1', [t.id]);
    assert.deepEqual(now, { duration_minutes: 90, fits: true });
    await expectError('select public.task_add_steps($1, $2, null, $3, $4)', [t.id, '["שלוש"]', t.version, randomUUID()], /version|changed|conflict/i);
    await as(userB);
    await expectError('select public.task_add_steps($1, $2, null, 1, $3)', [t.id, '["שלוש"]', randomUUID()], /task not found/);
  });

  await test('postponed: a later day or no day, by any way of saving; back on the same day cancels it', async () => {
    await setupUsers();
    await as(userA);
    let t = await addTask({ title: 'א', scheduled_date: dayFrom(0) });
    const move = async (fields) => (t = await row('select * from public.task_save($1, $2, $3, $4)', [t.id, JSON.stringify({ title: 'א', status: 'not_started', ...fields }), t.version, randomUUID()]));
    const count = async () => Number((await row('select count(*) as n from public.task_history where postponed and reversed_at is null')).n);
    await move({ scheduled_start: at(0, '20:00') });
    assert.equal(await count(), 0);
    await move({ scheduled_date: dayFrom(1) });
    assert.equal(await count(), 1);
    await move({ scheduled_date: dayFrom(0) });
    assert.equal(await count(), 0);
    await move({});
    assert.equal(await count(), 1);
    await move({ scheduled_date: dayFrom(4) });
    assert.equal(await count(), 1);
  });

  // ---- Stage 7: postponing, undo, copying ----
  const postponedToday = async () => (await row('select public.postponed_today() as n')).n;
  const undo = (op) => db.query('select public.tasks_postpone_undo($1)', [op]);

  await test('postpone: all or none, counted one by one, and undo takes back the tasks and the count', async () => {
    await setupUsers();
    await as(userA);
    const [a, b] = [await addTask({ title: 'א', scheduled_start: at(0, '20:00'), due_date: dayFrom(0) }), await addTask({ title: 'ב', scheduled_date: dayFrom(0) })];
    const move = (items, op) => db.query('select public.tasks_postpone($1, $2)', [JSON.stringify(items), op]);
    const op = randomUUID();
    const items = [{ id: a.id, version: a.version, scheduled_start: at(1, '20:00') }, { id: b.id, version: b.version }];
    await expectError('select public.tasks_postpone($1, $2)', [JSON.stringify([items[0], { ...items[1], version: 7 }]), randomUUID()], /task changed elsewhere/);
    assert.equal(await postponedToday(), 0);
    await move(items, op);
    await move(items, op);
    assert.equal(await postponedToday(), 2);
    const state = async () => (await db.query('select scheduled_date, scheduled_start, due_date::text as due from public.tasks order by title')).rows;
    assert.deepEqual([(await state())[1].scheduled_date, (await state())[0].due], [null, dayFrom(0)]);
    await as(userB);
    assert.equal(await postponedToday(), 0);
    await expectError('select public.tasks_postpone_undo($1)', [op], /nothing to undo/);
    await as(userA);
    await undo(op);
    assert.equal(await postponedToday(), 0);
    assert.equal(new Date((await state())[0].scheduled_start).toISOString(), new Date(at(0, '20:00')).toISOString());
    await expectError('select public.tasks_postpone_undo($1)', [op], /nothing to undo/);
  });

  await test('postpone: undo is refused after another change', async () => {
    await setupUsers();
    await as(userA);
    const t = await addTask({ title: 'א', scheduled_date: dayFrom(0) });
    const op = randomUUID();
    await db.query('select public.tasks_postpone($1, $2)', [JSON.stringify([{ id: t.id, version: t.version, scheduled_date: dayFrom(1) }]), op]);
    await db.query('select public.tasks_postpone($1, $2)', [JSON.stringify([{ id: t.id, version: Number(t.version) + 1, scheduled_date: dayFrom(2) }]), randomUUID()]);
    await expectError('select public.tasks_postpone_undo($1)', [op], /task changed elsewhere/);
    assert.equal(await postponedToday(), 2);
  });

  await test('copying: new tasks with their steps, once, and none when one is not valid', async () => {
    await setupUsers();
    await as(userA);
    const copy = (items, op) => db.query('select public.tasks_copy($1, $2)', [JSON.stringify(items), op]);
    const good = { title: 'א', scheduled_date: dayFrom(1), status: 'not_started', subtasks: ['צעד'] };
    await expectError('select public.tasks_copy($1, $2)', [JSON.stringify([good, { title: '' }]), randomUUID()], /./);
    const op = randomUUID();
    await copy([good, { ...good, title: 'ב', subtasks: [] }], op);
    await copy([good, { ...good, title: 'ב', subtasks: [] }], op);
    assert.deepEqual((await db.query('select title from public.tasks order by title')).rows.map((r) => r.title), ['א', 'ב', 'צעד']);
    assert.equal(await postponedToday(), 0);
    await asAnon();
    await expectError('select public.tasks_copy($1, $2)', ['[]', randomUUID()], /permission denied/);
  });

  await test('attempts: allowed up to the limit, per key, until the window ends; users cannot reach them', async () => {
    await asAdmin();
    const attempt = async (key) => (await db.query('select private.attempt($1, 3, 60) as ok', [key])).rows[0].ok;
    assert.deepEqual([await attempt('a'), await attempt('a'), await attempt('a'), await attempt('a')], [true, true, true, false]);
    assert.equal(await attempt('b'), true);
    await db.query(`update private.attempts set reset_at = now() - interval '1 second' where key = 'a'`);
    assert.equal(await attempt('a'), true);
    await setupUsers();
    await as(userA);
    await expectError(`select private.attempt('a', 3, 60)`, [], /permission denied/);
    await expectError('select * from private.attempts', [], /permission denied/);
  });

  // ---- Stage 8: groups ----
  const userC = randomUUID();
  const hashOf = (n) => String(n).repeat(64).slice(0, 64);
  const val = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
  /** A group of A and B; C is a stranger. */
  const setupGroup = async () => {
    await setupUsers();
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'c@example.test', '{"full_name":"זר"}')`, [userC]);
    await as(userA);
    const group = await val('select public.group_create($1, $2)', ['בית', randomUUID()]);
    await db.query('select public.invite_create($1, $2)', [group, hashOf(1)]);
    await as(userB);
    await db.query('select public.invite_accept($1)', [hashOf(1)]);
    await as(userA);
    return { group, list: await val('select id from public.group_lists', []) };
  };
  const shared = async (id) => row('select * from public.shared_tasks where id = $1', [id]);
  const addShared = async (list, title = 'לקנות חלב', more = {}) =>
    shared(await val('select public.shared_save(null, $1, null, $2)', [JSON.stringify({ list_id: list, title, ...more }), randomUUID()]));
  const assign = async (id, who) => db.query('select public.shared_assign($1, $2, $3)', [id, who, (await shared(id)).version]);
  const answer = async (id, yes) => db.query('select public.shared_answer($1, $2, $3)', [id, yes, (await shared(id)).version]);
  const copies = async () => (await db.query('select * from public.tasks where shared_task_id is not null')).rows;

  await test('groups: a stranger and an administrator see and change nothing, also with the ids', async () => {
    const { group, list } = await setupGroup();
    const t = await addShared(list);
    await asAdmin();
    await db.query(`update auth.users set role = 'admin' where id = $1`, [userC]);
    await as(userC);
    for (const table of ['groups', 'group_members', 'group_lists', 'shared_tasks', 'updates']) {
      assert.equal((await db.query(`select * from public.${table}`)).rowCount, 0, table);
    }
    assert.equal((await db.query('select id from public.group_invites')).rowCount, 0);
    assert.equal((await db.query('select * from public.group_people()')).rowCount, 0);
    const fields = JSON.stringify({ list_id: list, title: 'x' });
    for (const [sql, params] of [
      ['select public.group_rename($1, $2)', [group, 'x']],
      ['select public.group_leave($1)', [group]],
      ['select public.invite_create($1, $2)', [group, hashOf(9)]],
      ['select public.list_save(null, $1, $2)', [group, 'x']],
      ['select public.list_delete($1)', [list]],
      ['select public.shared_save(null, $1, null, $2)', [fields, randomUUID()]],
      ['select public.shared_save($1, $2, $3, $4)', [t.id, fields, t.version, randomUUID()]],
      ['select public.shared_assign($1, $2, $3)', [t.id, userC, t.version]],
      ['select public.shared_answer($1, true, $2)', [t.id, t.version]],
      ['select public.shared_complete($1, true, $2)', [t.id, t.version]],
      ['select public.shared_delete($1, $2)', [t.id, t.version]],
      ['select public.shared_restore($1)', [t.id]],
    ]) await expectError(sql, params, /not found/);
    await expectError('insert into public.group_members (group_id, user_id) values ($1, $2)', [group, userC], /permission denied/);
    await asAnon();
    await expectError('select * from public.shared_tasks', [], /permission denied/);
    await expectError('select public.group_create($1, $2)', ['x', randomUUID()], /permission denied/);
  });

  await test('groups: members see names but no addresses, profiles, private tasks or link secrets', async () => {
    await setupGroup();
    await addTask({ title: 'פרטי' });
    await as(userB);
    assert.deepEqual((await db.query('select name from public.group_people()')).rows.map((r) => r.name), ['משתמשת א', 'משתמש ב']);
    assert.equal((await db.query('select * from public.profiles')).rowCount, 1);
    assert.equal((await db.query('select * from public.tasks')).rowCount, 0);
    await expectError('select token_hash from public.group_invites', [], /permission denied/);
  });

  await test('invitation: one use, expires, can be cancelled, and a member does not use it up', async () => {
    const { group } = await setupGroup();
    await as(userC);
    for (const f of ['look', 'accept']) await expectError(`select public.invite_${f}($1)`, [hashOf(1)], /not found/);
    await as(userA);
    await db.query('select public.invite_create($1, $2)', [group, hashOf(2)]);
    await as(userB);
    assert.equal(await val('select public.invite_accept($1)', [hashOf(2)]), group);
    // Only who was there before is told, and once.
    await as(userA);
    assert.deepEqual((await db.query('select kind, actor_name, group_id from public.updates')).rows, [{ kind: 'joined', actor_name: 'משתמש ב', group_id: group }]);
    await as(userB);
    assert.equal((await db.query('select 1 from public.updates')).rowCount, 0);
    await as(userC);
    assert.deepEqual(await val('select public.invite_look($1)', [hashOf(2)]), { group_id: group, name: 'בית', member: false, members: 2 });
    await asAdmin();
    await db.query(`update public.group_invites set expires_at = now() where token_hash = $1`, [hashOf(2)]);
    await as(userC);
    await expectError('select public.invite_accept($1)', [hashOf(2)], /not found/);
    await as(userA);
    await db.query('select public.invite_create($1, $2)', [group, hashOf(3)]);
    await db.query('select public.invite_cancel(id) from public.group_invites where used_at is null');
    await as(userC);
    await expectError('select public.invite_accept($1)', [hashOf(3)], /not found/);
  });

  await test('assignment: only the one who was asked answers, and only then it can be planned', async () => {
    const { list } = await setupGroup();
    const t = await addShared(list, 'לקנות חלב', { due_date: dayFrom(2) });
    await assign(t.id, userB);
    assert.equal((await shared(t.id)).assignment, 'pending');
    await expectError('select public.shared_answer($1, true, $2)', [t.id, (await shared(t.id)).version], /nothing to answer/);
    await as(userB);
    assert.equal((await copies()).length, 0);
    assert.deepEqual((await db.query(`select kind from public.updates where kind <> 'joined'`)).rows, [{ kind: 'assigned' }]);
    await answer(t.id, true);
    const [mine] = await copies();
    assert.deepEqual([mine.title, mine.owner_id], ['לקנות חלב', userB]);
    await row('select * from public.task_save($1, $2, $3, $4)', [mine.id, JSON.stringify({ title: 'אחר', description: 'סוד', scheduled_date: dayFrom(1) }), mine.version, randomUUID()]);
    const [planned] = await copies();
    assert.deepEqual([planned.title, planned.description], ['לקנות חלב', 'סוד']);
    await as(userA);
    assert.equal((await copies()).length, 0);
    assert.equal(JSON.stringify(await shared(t.id)).includes('סוד'), false);
    // Someone else now: the first copy is gone and the new one needs a new answer.
    await assign(t.id, userA);
    assert.deepEqual([(await shared(t.id)).assignment, (await copies()).length], ['accepted', 1]);
    await assign(t.id, userB);
    assert.deepEqual([(await shared(t.id)).assignment, (await copies()).length], ['pending', 0]);
    await as(userB);
    assert.equal((await copies()).length, 0);
    await answer(t.id, false);
    assert.equal((await shared(t.id)).assignee_id, null);
    await as(userA);
    assert.deepEqual((await db.query(`select kind, actor_id from public.updates where kind <> 'joined'`)).rows, [{ kind: 'declined', actor_id: userB }]);
    await expectError('select public.shared_assign($1, $2, $3)', [t.id, userC, (await shared(t.id)).version], /member not found/);
  });

  await test('completing: from the group or from the own list, both sides agree and the others are told once', async () => {
    const { list } = await setupGroup();
    const t = await addShared(list);
    await assign(t.id, userA);
    const [mine] = await copies();
    await db.query('select public.task_complete($1, true, $2, $3)', [mine.id, mine.version, randomUUID()]);
    assert.equal((await shared(t.id)).completed_by, userA);
    assert.equal((await db.query(`select 1 from public.updates where kind <> 'joined'`)).rowCount, 0);
    await as(userB);
    assert.deepEqual((await db.query(`select kind from public.updates where kind <> 'joined'`)).rows, [{ kind: 'completed' }]);
    await db.query('select public.shared_complete($1, false, $2)', [t.id, (await shared(t.id)).version]);
    assert.equal((await db.query(`select 1 from public.updates where kind <> 'joined'`)).rowCount, 0);
    await as(userA);
    assert.equal((await copies())[0].status, 'not_started');
    await db.query('select public.shared_complete($1, true, $2)', [t.id, (await shared(t.id)).version]);
    assert.equal((await copies())[0].status, 'completed');
    assert.equal(await val(`select count(*) from public.task_history where event_type = 'completed'`, []), '2');
    await expectError('select public.shared_complete($1, false, $2)', [t.id, t.version], /changed elsewhere/);
  });

  await test('the own copy: deleting gives the task back, restoring takes it again unless the group moved on', async () => {
    const { list } = await setupGroup();
    const t = await addShared(list);
    await assign(t.id, userA);
    const [mine] = await copies();
    await db.query('select public.task_delete($1, $2, $3)', [mine.id, mine.version, randomUUID()]);
    assert.equal((await shared(t.id)).assignee_id, null);
    await db.query('select public.task_restore($1, $2)', [mine.id, randomUUID()]);
    assert.equal((await shared(t.id)).assignee_id, userA);
    // Deleted by the group and restored: the same copy comes back.
    await as(userB);
    await db.query('select public.shared_delete($1, $2)', [t.id, (await shared(t.id)).version]);
    await as(userA);
    assert.notEqual((await copies())[0].deleted_at, null);
    await expectError('select public.task_restore($1, $2)', [mine.id, randomUUID()], /the group changed/);
    await db.query('select public.shared_restore($1)', [t.id]);
    assert.deepEqual([(await copies())[0].id, (await copies())[0].deleted_at], [mine.id, null]);
    await expectError('select * from public.recurrence_create($1, $2, $3, $4, $5)', [
      mine.id, JSON.stringify(rule(dayFrom(0))), JSON.stringify(template()), (await copies())[0].version, randomUUID(),
    ], /tasks_shared_single/);
  });

  await test('leaving: access ends, tasks stay, old links are dead, the last one closes the group', async () => {
    const { group, list } = await setupGroup();
    const t = await addShared(list);
    await as(userB);
    await assign(t.id, userB);
    await db.query('select public.invite_create($1, $2)', [group, hashOf(4)]);
    await db.query('select public.group_leave($1)', [group]);
    for (const table of ['groups', 'shared_tasks', 'tasks', 'updates']) assert.equal((await db.query(`select * from public.${table}`)).rowCount, 0, table);
    for (const n of [1, 4]) await expectError('select public.invite_accept($1)', [hashOf(n)], /not found/);
    await as(userA);
    assert.equal((await shared(t.id)).assignee_id, userA);
    const left = await db.query(`select user_id, actor_id, group_id, shared_task_id from public.updates where kind = 'left'`);
    assert.deepEqual(left.rows, [{ user_id: userA, actor_id: userB, group_id: group, shared_task_id: null }]);
    await db.query('select public.group_leave($1)', [group]);
    await asAdmin();
    assert.equal((await db.query('select 1 from public.groups')).rowCount, 0);
    assert.equal((await db.query('select 1 from public.shared_tasks')).rowCount, 0);
  });

  await test('leaving: open tasks pass to the next by the order of joining, without the private planning', async () => {
    const { group, list } = await setupGroup();
    await db.query('select public.invite_create($1, $2)', [group, hashOf(7)]);
    await as(userC);
    await db.query('select public.invite_accept($1)', [hashOf(7)]);
    const made = {};
    await as(userB);
    for (const name of ['open', 'asked', 'done', 'binned']) made[name] = await addShared(list, name);
    for (const name of ['open', 'done', 'binned']) await assign(made[name].id, userB);
    const mine = (await copies()).find((c) => c.title === 'open');
    await addTask({ title: 'שלב פרטי', parent_id: mine.id });
    await db.query('select public.shared_complete($1, true, $2)', [made.done.id, (await shared(made.done.id)).version]);
    await db.query('select public.shared_delete($1, $2)', [made.binned.id, (await shared(made.binned.id)).version]);
    await as(userA);
    await assign(made.asked.id, userB); // not answered yet
    await as(userB);
    await db.query('select public.group_leave($1)', [group]);
    assert.equal((await db.query('select 1 from public.tasks')).rowCount, 0);
    // A, B, C: after B comes C.
    await as(userC);
    const holds = async () => Object.fromEntries(await Promise.all(Object.entries(made).map(async ([n, t]) => [n, (await shared(t.id)).assignee_id])));
    assert.deepEqual(await holds(), { open: userC, asked: userC, done: null, binned: null });
    assert.deepEqual((await db.query('select title from public.tasks order by title')).rows.map((r) => r.title), ['asked', 'open']);
    assert.deepEqual((await db.query(`select moved, moved_to from public.updates where kind = 'left'`)).rows, [{ moved: 2, moved_to: userC }]);
    // After the last one comes the first.
    await db.query('select public.group_leave($1)', [group]);
    await as(userA);
    assert.equal((await holds()).open, userA);
  });

  await test('lists: names, moving a task, and only an empty list can be deleted', async () => {
    const { group, list } = await setupGroup();
    await expectError('select public.list_delete($1)', [list], /in use/);
    await db.query('select public.list_save(null, $1, $2)', [group, ' קניות ']);
    const second = await val(`select id from public.group_lists where name = 'קניות'`, []);
    const t = await addShared(second);
    await expectError('select public.list_delete($1)', [second], /in use/);
    await db.query('select public.shared_delete($1, $2)', [t.id, t.version]);
    await db.query('select public.list_delete($1)', [second]);
    await db.query('select public.shared_restore($1)', [t.id]);
    assert.equal((await shared(t.id)).list_id, list);
    await as(userC);
    const other = await val('select public.group_create($1, $2)', ['אחרת', randomUUID()]);
    const otherList = await val('select id from public.group_lists where group_id = $1', [other]);
    await as(userA);
    const now = await shared(t.id);
    await expectError('select public.shared_save($1, $2, $3, $4)', [t.id, JSON.stringify({ list_id: otherList, title: 'x' }), now.version, randomUUID()], /list not found/);
    await expectError('select public.shared_save(null, $1, null, $2)', [JSON.stringify({ list_id: list, title: 'x', due_date: dayFrom(-1) }), randomUUID()], /past/);
  });

  await test('progress: a postponed task stays in the calculation, a deleted one and steps do not, and only my own', async () => {
    await setupUsers();
    await as(userB);
    await addTask({ title: 'של אחר', scheduled_date: dayFrom(0) });
    await as(userA);
    const planned = async (from, to) => (await db.query('select day::text as day, done from public.progress_tasks($1, $2) order by day', [dayFrom(from), dayFrom(to)])).rows.map((r) => `${r.day} ${r.done}`);
    let t = await addTask({ title: 'נדחתה', scheduled_date: dayFrom(0) });
    const move = async (fields) => (t = await row('select * from public.task_save($1, $2, $3, $4)', [t.id, JSON.stringify({ title: 'נדחתה', status: 'not_started', ...fields }), t.version, randomUUID()]));
    await move({ scheduled_date: dayFrom(9) });
    assert.deepEqual(await planned(0, 1), [`${dayFrom(0)} false`]);
    assert.deepEqual(await planned(9, 9), [`${dayFrom(9)} false`]);
    assert.deepEqual(await planned(0, 9), [`${dayFrom(9)} false`], 'counted once');
    assert.deepEqual((await db.query('select title, times from public.progress_postponed($1, $1)', [dayFrom(0)])).rows, [{ title: 'נדחתה', times: 1 }]);
    await db.query('select public.task_complete($1, true, $2, $3)', [t.id, t.version, randomUUID()]);
    assert.deepEqual(await planned(0, 1), [`${dayFrom(0)} true`]);
    const due = await addTask({ title: 'מועד אחרון בלבד', due_date: dayFrom(1) });
    await addTask({ title: 'בלי תאריך' });
    assert.equal((await planned(0, 1)).length, 2);
    await db.query('select public.task_delete($1, $2, $3)', [due.id, due.version, randomUUID()]);
    assert.equal((await planned(0, 1)).length, 1);
    await asAnon();
    await expectError('select * from public.progress_tasks($1, $1)', [dayFrom(0)], /permission denied/);
  });

  await test('active days: work counts, looking and deleting do not, and the day stays after the task is purged', async () => {
    await setupUsers();
    await as(userA);
    const days = async () => (await db.query('select day::text as day from public.active_days')).rows.map((r) => r.day);
    await db.query('select public.recurrence_catch_up()');
    await db.query('select * from public.progress_tasks($1, $1)', [dayFrom(0)]);
    assert.deepEqual(await days(), []);
    const t = await addTask({ title: 'א' });
    assert.deepEqual(await days(), [dayFrom(0)]);
    await asAdmin();
    await db.query('delete from public.active_days');
    await as(userA);
    await db.query('select public.task_delete($1, $2, $3)', [t.id, t.version, randomUUID()]);
    assert.deepEqual(await days(), []);
    await db.query('select public.event_save(null, $1, null, $2)', [JSON.stringify({ title: 'פגישה', timezone: 'Asia/Jerusalem', start_date: dayFrom(0), end_date: dayFrom(0) }), randomUUID()]);
    assert.deepEqual(await days(), [dayFrom(0)]);
    await asAdmin();
    await db.query('delete from public.tasks');
    await as(userA);
    assert.deepEqual(await days(), [dayFrom(0)]);
    await expectError('insert into public.active_days values ($1, $2)', [userA, dayFrom(-1)], /permission denied/);
    await as(userB);
    assert.deepEqual(await days(), []);
  });

  await test('reminder: once, 15 minutes before, again only for another hour, and never when it is off, done or deleted', async () => {
    await setupUsers();
    await as(userA);
    const inMinutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
    let t = await addTask({ title: 'א', scheduled_start: inMinutes(30) });
    const claim = (id = t.id, kind = 'task') => row('select public.reminder_claim($1, $2) as show', [kind, id]).then((r) => r.show);
    const next = async () => (await db.query('select title, shown from public.reminders_next()')).rows.map((r) => `${r.title} ${r.shown}`);
    const move = async (fields) => (t = await row('select * from public.task_save($1, $2, $3, $4)', [t.id, JSON.stringify({ title: 'א', status: 'not_started', ...fields }), t.version, randomUUID()]));
    await addTask({ title: 'בלי שעה', scheduled_date: dayFrom(0) });
    assert.deepEqual(await next(), ['א false']);
    assert.equal(await claim(), false, 'too early');
    await move({ scheduled_start: inMinutes(14) });
    await as(userB);
    assert.equal(await claim(), false, 'not mine');
    assert.deepEqual(await next(), []);
    await as(userA);
    assert.deepEqual([await claim(), await claim()], [true, false]);
    assert.deepEqual(await next(), ['א true']);
    await move({ scheduled_start: inMinutes(12) });
    assert.equal(await claim(), true);
    await move({ scheduled_start: inMinutes(10) });
    await db.query('update public.preferences set reminders_enabled = false where user_id = $1', [userA]);
    assert.equal(await claim(), false);
    await db.query('update public.preferences set reminders_enabled = true where user_id = $1', [userA]);
    await db.query('select public.task_complete($1, true, $2, $3)', [t.id, t.version, randomUUID()]);
    assert.deepEqual([await claim(), await next()], [false, []]);
    const e = await row('select * from public.event_save(null, $1, null, $2)', [JSON.stringify({ title: 'פגישה', timezone: 'Asia/Jerusalem', starts_at: inMinutes(5), ends_at: inMinutes(50) }), randomUUID()]);
    assert.deepEqual([await claim(e.id, 'event'), await claim(e.id, 'event')], [true, false]);
    await db.query('select public.event_delete($1, $2)', [e.id, e.version]);
    assert.deepEqual(await next(), []);
  });

  await test('weekly summary: one for a week, own only', async () => {
    await setupUsers();
    await as(userA);
    for (const n of [1, 2]) await db.query('select public.summary_store($1, $2)', [dayFrom(0), JSON.stringify({ n })]);
    assert.deepEqual((await db.query('select payload from public.weekly_summaries')).rows, [{ payload: { n: 2 } }]);
    await as(userB);
    assert.equal((await db.query('select 1 from public.weekly_summaries')).rowCount, 0);
    await db.query('select public.summary_delete($1)', [dayFrom(0)]);
    await as(userA);
    assert.equal((await db.query('select 1 from public.weekly_summaries')).rowCount, 1);
  });

  await test('Google: own events only, read only, and the permission is out of reach', async () => {
    await setupUsers();
    await asAdmin();
    const { rows: [c] } = await db.query(`insert into public.google_connections (user_id, email) values ($1, 'a@example.com') returning id`, [userA]);
    await db.query(`insert into private.google_tokens values ($1, 'sealed')`, [c.id]);
    const add = `insert into public.google_events (connection_id, user_id, title, start_date, end_date, starts_at, ends_at, free) values ($1, $2, 'x', $3, $4, $5, $6, false)`;
    await db.query(add, [c.id, userA, null, null, '2027-01-05T07:00Z', '2027-01-05T08:00Z']);
    await expectError(add, [c.id, userA, '2027-01-05', '2027-01-04', null, null], /google_events_days_or_hours/);
    const count = async (table) => (await db.query(`select 1 from public.${table}`)).rowCount;
    await as(userB);
    assert.deepEqual([await count('google_events'), await count('google_connections')], [0, 0]);
    await as(userA);
    assert.deepEqual([await count('google_events'), await count('google_connections')], [1, 1]);
    await expectError(`update public.google_events set title = 'y'`, [], /permission denied/);
    await expectError('delete from public.google_connections', [], /permission denied/);
    await expectError('select * from private.google_tokens', [], /permission denied/);
    const { rows: [g] } = await db.query('select id from public.google_events');
    const fields = JSON.stringify({ title: 'y', timezone: 'Asia/Jerusalem', start_date: '2027-01-05', end_date: '2027-01-05' });
    await expectError('select public.event_save($1, $2, 1, $3)', [g.id, fields, randomUUID()], /not found/);
    await asAdmin();
    await db.query('delete from public.google_connections where user_id = $1', [userA]);
    assert.equal(await count('google_events'), 0);
    assert.equal((await db.query('select 1 from private.google_tokens')).rowCount, 0);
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
