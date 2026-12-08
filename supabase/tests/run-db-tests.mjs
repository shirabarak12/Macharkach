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
    await db.query(`insert into public.categories (name, color) values ('תחביב חדש', 'pink')`);
    await expectError(`insert into public.categories (name, color) values (' תחביב חדש ', 'blue')`, [], /categories_name_per_user/);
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

  // ---------------------------------------------------------------------------
  // M3: subtasks, recurrence, dependencies
  // ---------------------------------------------------------------------------
  const today = async () =>
    (await db.query(`select to_char((now() at time zone 'Asia/Jerusalem')::date, 'YYYY-MM-DD') as d`)).rows[0].d;
  const addDays = (day, n) => {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const recur = async (rule, template, taskId = null, version = null) =>
    (await db.query('select * from public.recurrence_create($1, $2, $3, $4, $5)',
      [JSON.stringify(rule), JSON.stringify(template), taskId, version, op()])).rows[0];
  const occurrences = async (title) =>
    (await db.query(
      `select id, title, status, to_char(occurrence_key, 'YYYY-MM-DD') as day, occurrence_detached, recurrence_id, deleted_at, version
       from public.tasks where title like $1 order by occurrence_key`, [title])).rows;
  const deps = async (taskId, pre, opId = op()) =>
    db.query('select public.dependency_set($1, $2::uuid[], $3)', [taskId, pre, opId]);

  await test('subtasks: own parent only, one level deep, hidden from the main list', async () => {
    await setupUsers();
    await as(userA);
    const parent = await save({ title: 'מעבר דירה' });
    const sub = await save({ title: 'לארוז ספרים', parent_id: parent.id });
    assert.equal(sub.parent_id, parent.id);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'נכד', parent_id: sub.id }), op()], /cannot have subtasks/);
    assert.deepEqual((await search()).map((t) => t.title), ['מעבר דירה']);
    const meta = (await db.query('select * from public.task_meta($1::uuid[])', [[parent.id]])).rows[0];
    assert.equal(meta.subtasks_total, 1);
    assert.equal(meta.subtasks_done, 0);
    // An update keeps the parent even when parent_id is not sent.
    const u = await save({ title: 'לארוז ספרים וכלים' }, sub.id, sub.version);
    assert.equal(u.parent_id, parent.id);
    await as(userB);
    await expectError('select public.task_save(null, $1, null, $2)', [JSON.stringify({ title: 'פריצה', parent_id: parent.id }), op()], /task not found/);
  });

  await test('daily recurrence creates occurrences up to today plus the next one, once', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    const first = await recur({ frequency: 'daily', interval: 1, start: d0, end_kind: 'none' }, { title: 'השקיה' });
    assert.equal(first.due_date.toISOString !== undefined, true);
    let occ = await occurrences('השקיה');
    assert.deepEqual(occ.map((o) => o.day), [d0, addDays(d0, 1)]);
    await db.query('select public.recurrence_catch_up()');
    await db.query('select public.recurrence_catch_up()');
    occ = await occurrences('השקיה');
    assert.equal(occ.length, 2);
  });

  await test('completing an occurrence completes only that occurrence', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    const first = await recur({ frequency: 'daily', start: d0, end_kind: 'none' }, { title: 'ויטמין' });
    await db.query('select public.task_complete($1, true, $2, $3)', [first.id, first.version, op()]);
    const occ = await occurrences('ויטמין');
    assert.deepEqual(occ.map((o) => o.status), ['completed', 'not_started']);
    const rule = (await db.query('select stopped_at from public.recurrence_rules')).rows[0];
    assert.equal(rule.stopped_at, null);
  });

  await test('editing the future series does not change past, completed or separately edited occurrences', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    const first = await recur({ frequency: 'daily', start: d0, end_kind: 'none' }, { title: 'הליכה' });
    // Pretend the series started 3 days ago.
    await asAdmin();
    await db.query(`update public.recurrence_rules set anchor_local = anchor_local - 3, generated_until = null`);
    await db.query(`update public.tasks set occurrence_key = occurrence_key - 3, due_date = due_date - 3 where id = $1`, [first.id]);
    await as(userA);
    await db.query('select public.recurrence_catch_up()');
    let occ = await occurrences('הליכה');
    assert.deepEqual(occ.map((o) => o.day), [-3, -2, -1, 0, 1].map((n) => addDays(d0, n)));
    // One past occurrence done, one edited on its own.
    await db.query('select public.task_complete($1, true, $2, $3)', [occ[0].id, occ[0].version, op()]);
    await save({ title: 'הליכה ארוכה', due_date: addDays(d0, -2) }, occ[1].id, occ[1].version);
    const rule = (await db.query('select * from public.recurrence_rules')).rows[0];
    await db.query('select public.recurrence_update_future($1, $2, $3, $4, $5, $6)', [
      rule.id, addDays(d0, -1), JSON.stringify({ frequency: 'daily', end_kind: 'none' }), JSON.stringify({ title: 'הליכה מהירה' }), rule.version, op(),
    ]);
    occ = await occurrences('הליכה%');
    const byDay = Object.fromEntries(occ.map((o) => [o.day, o.title]));
    assert.equal(byDay[addDays(d0, -3)], 'הליכה');
    assert.equal(byDay[addDays(d0, -2)], 'הליכה ארוכה');
    assert.equal(byDay[addDays(d0, -1)], 'הליכה מהירה');
    assert.equal(byDay[d0], 'הליכה מהירה');
    assert.equal(byDay[addDays(d0, 1)], 'הליכה מהירה');
    assert.equal(occ.length, 5);
    // The old rule is closed; a stale version is a conflict.
    await expectError('select public.recurrence_update_future($1, $2, $3, $4, $5, $6)', [
      rule.id, d0, JSON.stringify({ frequency: 'daily' }), JSON.stringify({ title: 'x' }), rule.version, op(),
    ], /changed or stopped/);
  });

  await test('weekly and monthly rules; months without day 31 are skipped', async () => {
    await setupUsers();
    await asAdmin();
    const ins = async (cols) =>
      (await db.query(
        `insert into public.recurrence_rules (owner_id, frequency, repeat_interval, weekdays, anchor_local, max_count, timezone, template)
         values ($1, $2, $3, $4, $5, $6, 'Asia/Jerusalem', '{"title":"x"}') returning id`,
        [userA, cols.freq, cols.interval ?? 1, cols.weekdays ?? null, cols.start, cols.count ?? null])).rows[0].id;
    const days = async (id, to) =>
      (await db.query(`select to_char(x.day, 'YYYY-MM-DD') as d from public.recurrence_rules r, private.rule_days(r, $2) x where r.id = $1`, [id, to])).rows.map((r) => r.d);
    const monthly = await ins({ freq: 'monthly', start: '2027-01-31' });
    assert.deepEqual(await days(monthly, '2027-06-30'), ['2027-01-31', '2027-03-31', '2027-05-31']);
    // Every 2 weeks on Sunday and Tuesday, from Sunday 2027-01-03.
    const weekly = await ins({ freq: 'weekly', interval: 2, weekdays: [0, 2], start: '2027-01-03' });
    assert.deepEqual(await days(weekly, '2027-01-31'), ['2027-01-03', '2027-01-05', '2027-01-17', '2027-01-19', '2027-01-31']);
    const every3 = await ins({ freq: 'daily', interval: 3, start: '2027-01-01' });
    assert.deepEqual(await days(every3, '2027-01-10'), ['2027-01-01', '2027-01-04', '2027-01-07', '2027-01-10']);
  });

  await test('a series that ends after N times creates no more than N', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    await recur({ frequency: 'daily', start: d0, end_kind: 'count', count: 1 }, { title: 'חד פעמי' });
    assert.equal((await occurrences('חד פעמי')).length, 1);
    await expectError('select public.recurrence_create($1, $2, null, null, $3)', [
      JSON.stringify({ frequency: 'daily', start: d0, end_kind: 'until', until: addDays(d0, -1) }), JSON.stringify({ title: 'x' }), op(),
    ], /end date/);
  });

  await test('an existing task can become the first occurrence; a subtask cannot repeat', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    const t = await save({ title: 'קניות שבועיות' });
    const first = await recur({ frequency: 'weekly', start: d0, end_kind: 'none' }, { title: 'קניות שבועיות' }, t.id, t.version);
    assert.equal(first.id, t.id);
    assert.ok(first.recurrence_id);
    const sub = await save({ title: 'חלב', parent_id: t.id });
    await expectError('select public.recurrence_create($1, $2, $3, $4, $5)', [
      JSON.stringify({ frequency: 'daily', start: d0 }), JSON.stringify({ title: 'חלב' }), sub.id, sub.version, op(),
    ], /subtask cannot repeat/);
  });

  await test('stopping a series moves open future occurrences to the recycle bin and keeps completed ones', async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    const first = await recur({ frequency: 'daily', start: d0 }, { title: 'יוגה' });
    await db.query('select public.task_complete($1, true, $2, $3)', [first.id, first.version, op()]);
    const rule = (await db.query('select * from public.recurrence_rules')).rows[0];
    const n = (await db.query('select public.recurrence_stop($1, $2, $3, false, $4) as n', [rule.id, d0, rule.version, op()])).rows[0].n;
    assert.equal(n, 1);
    const occ = await occurrences('יוגה');
    assert.deepEqual(occ.map((o) => [o.status, o.deleted_at === null]), [['completed', true], ['not_started', false]]);
    await db.query('select public.recurrence_catch_up()');
    assert.equal((await occurrences('יוגה')).length, 2);
  });

  await test('a circular dependency is refused', async () => {
    await setupUsers();
    await as(userA);
    const a = await save({ title: 'א' });
    const b = await save({ title: 'ב' });
    const c = await save({ title: 'ג' });
    await deps(b.id, [a.id]);
    await deps(c.id, [b.id]);
    await expectError('select public.dependency_set($1, $2::uuid[], $3)', [a.id, [c.id], op()], /circular dependency/);
    await expectError('select public.dependency_set($1, $2::uuid[], $3)', [a.id, [a.id], op()], /cannot depend on itself/);
    const meta = (await db.query('select * from public.task_meta($1::uuid[])', [[c.id]])).rows[0];
    assert.deepEqual(meta.prerequisites.map((p) => p.title), ['ב']);
    // Replacing the set removes the old prerequisite.
    await deps(c.id, [a.id]);
    const after = (await db.query('select * from public.task_meta($1::uuid[])', [[c.id]])).rows[0];
    assert.deepEqual(after.prerequisites.map((p) => p.title), ['א']);
  });

  await test('deleting a prerequisite needs confirmation to remove the dependency', async () => {
    await setupUsers();
    await as(userA);
    const pre = await save({ title: 'להזמין חומרים' });
    const t = await save({ title: 'לבנות מדף' });
    await deps(t.id, [pre.id]);
    await expectError('select public.task_delete($1, $2, $3)', [pre.id, pre.version, op()], /other tasks depend/);
    assert.equal((await search()).length, 2);
    await db.query('select public.task_delete($1, $2, $3, true)', [pre.id, pre.version, op()]);
    assert.equal((await db.query('select count(*)::int as n from public.task_dependencies')).rows[0].n, 0);
  });

  await test("dependencies and subtasks cannot cross to another user's tasks", async () => {
    await setupUsers();
    await as(userB);
    const tb = await save({ title: 'של ב' });
    await as(userA);
    const ta = await save({ title: 'של א' });
    await expectError('select public.dependency_set($1, $2::uuid[], $3)', [ta.id, [tb.id], op()], /task not found/);
    await expectError('select public.dependency_set($1, $2::uuid[], $3)', [tb.id, [ta.id], op()], /task not found/);
    await expectError(`insert into public.task_dependencies (task_id, depends_on_id, owner_id) values ($1, $2, $3)`, [ta.id, tb.id, userA], /permission denied/);
    assert.equal((await db.query('select * from public.task_meta($1::uuid[])', [[tb.id]])).rowCount, 0);
    await as(userB);
    assert.equal((await db.query('select * from public.task_dependencies')).rowCount, 0);
    assert.equal((await db.query('select * from public.recurrence_rules')).rowCount, 0);
  });

  await test("recurrence rules of another user cannot be read, changed or stopped", async () => {
    await setupUsers();
    await as(userA);
    const d0 = await today();
    await recur({ frequency: 'daily', start: d0 }, { title: 'פרטי' });
    const rule = (await db.query('select * from public.recurrence_rules')).rows[0];
    await as(userB);
    assert.equal((await db.query('select * from public.recurrence_rules')).rowCount, 0);
    await expectError('select public.recurrence_stop($1, $2, $3, false, $4)', [rule.id, d0, rule.version, op()], /series not found/);
    await expectError('select public.recurrence_update_future($1, $2, $3, $4, $5, $6)', [
      rule.id, d0, JSON.stringify({ frequency: 'daily' }), JSON.stringify({ title: 'x' }), rule.version, op(),
    ], /series not found/);
    await db.query('select public.recurrence_catch_up()');
    assert.equal((await db.query('select * from public.tasks')).rowCount, 0);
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
