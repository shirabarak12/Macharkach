import type { Page, Route } from '@playwright/test';
import { occurrenceDays, type RecurrenceRuleInput } from '../../shared/recurrence';

// A small in-memory stand-in for Supabase Auth + PostgREST, used only by E2E tests.
// It mimics the HTTP contract that @supabase/supabase-js uses. Real RLS is tested in supabase/tests.

export const MOCK_URL = 'https://e2e-mock.supabase.co';

export type MockUser = {
  id: string;
  email: string;
  password: string;
  displayName: string | null;
  consented: boolean;
  onboardingDone: boolean;
};

export const INSPIRATION = Array.from({ length: 30 }, (_, i) => ({
  id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
  sort_order: i + 1,
  text: `משפט השראה מספר ${i + 1}`,
}));

function b64url(obj: unknown) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function fakeJwt(user: MockUser) {
  const now = Math.floor(Date.now() / 1000);
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', exp: now + 864000, iat: now - 864000 })}.sig`;
}

const DEFAULT_CATEGORIES: Array<[string, string]> = [
  ['עבודה וקריירה', 'blue'], ['בית ומשק בית', 'butter'], ['לימודים והתפתחות מקצועית', 'lavender'], ['זוגיות', 'pink'],
  ['משפחה וחברים', 'pink'], ['בריאות וכושר', 'pistachio'], ['כספים ותשלומים', 'butter'], ['קניות וסידורים', 'blue'],
  ['פנאי ותחביבים', 'pistachio'], ['זמן לעצמי', 'lavender'], ['התפתחות אישית', 'pistachio'], ['כללי', 'lavender'],
];

export type MockCategory = { id: string; user_id: string; name: string; color: string; icon: null; is_default_general: boolean; sort_order: number; archived_at: string | null; created_at: string; updated_at: string; version: number };
export type MockTask = {
  id: string; owner_id: string; title: string; description: string | null; category_id: string | null; status: string;
  urgency: number | null; importance: number | null; due_date: string | null; due_at: string | null;
  scheduled_start: string | null; scheduled_end: string | null; duration_minutes: number | null; timezone: string | null;
  completed_at: string | null; deleted_at: string | null; created_by: string; created_at: string; updated_at: string; version: number;
  parent_id: string | null; recurrence_id: string | null; occurrence_key: string | null; occurrence_detached: boolean;
};
export type MockRule = {
  id: string; owner_id: string; frequency: string; repeat_interval: number; weekdays: number[] | null; anchor_local: string;
  until_date: string | null; max_count: number | null; timezone: string; template: Record<string, unknown>;
  generated_until: string | null; previous_rule_id: string | null; replaced_by: string | null; stopped_at: string | null;
  created_at: string; updated_at: string; version: number;
};

function localDayIn(iso: string, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}
function addDay(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export class MockSupabase {
  users = new Map<string, MockUser>();
  categories: MockCategory[] = [];
  tasks: MockTask[] = [];
  rules: MockRule[] = [];
  deps: Array<{ task_id: string; depends_on_id: string; owner_id: string }> = [];
  private clock = 0;
  current: MockUser | null = null;
  calls: Array<{ method: string; path: string; body: unknown }> = [];
  timezone = 'Asia/Jerusalem';
  /** The local day the recurring-task window uses; set it to match page.clock. */
  fixedToday: string | null = null;
  failInspiration = false;

  addUser(u: Partial<MockUser> & { email: string; password: string }) {
    const user: MockUser = {
      id: crypto.randomUUID(),
      displayName: null,
      consented: true,
      onboardingDone: true,
      ...u,
    };
    this.users.set(user.email, user);
    DEFAULT_CATEGORIES.forEach(([name, color], i) =>
      this.categories.push({
        id: crypto.randomUUID(), user_id: user.id, name, color, icon: null, is_default_general: name === 'כללי',
        sort_order: i + 1, archived_at: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', version: 1,
      }),
    );
    return user;
  }

  /** Seeds a task directly (test setup), as if created earlier. */
  addTask(user: MockUser, fields: Partial<MockTask> & { title: string }) {
    const t = this.newTask(user, fields);
    this.tasks.push(t);
    return t;
  }

  private newTask(user: MockUser, f: Partial<MockTask>): MockTask {
    this.clock += 1;
    const created = new Date(Date.UTC(2026, 11, 1) + this.clock * 1000).toISOString();
    return {
      id: crypto.randomUUID(), owner_id: user.id, title: '', description: null, category_id: null, status: 'not_started',
      urgency: null, importance: null, due_date: null, due_at: null, scheduled_start: null, scheduled_end: null,
      duration_minutes: null, timezone: null, completed_at: null, deleted_at: null, created_by: user.id,
      created_at: created, updated_at: created, version: 1,
      parent_id: null, recurrence_id: null, occurrence_key: null, occurrence_detached: false, ...f,
    } as MockTask;
  }

  private pgError(route: Route, code: string, message: string, status = 400, details: string | null = null) {
    return this.json(route, status, { code, message, details, hint: null });
  }

  today() {
    if (this.fixedToday) return this.fixedToday;
    return localDayIn(new Date().toISOString(), this.timezone);
  }

  private ruleInput(r: MockRule): RecurrenceRuleInput {
    return {
      frequency: r.frequency as RecurrenceRuleInput['frequency'], interval: r.repeat_interval, weekdays: r.weekdays, start: r.anchor_local,
      end_kind: r.max_count ? 'count' : r.until_date ? 'until' : 'none', until: r.until_date, count: r.max_count,
    };
  }

  /** Same window as the database: every occurrence up to today, plus the next one. */
  private windowDays(r: MockRule) {
    const today = this.today();
    const all = occurrenceDays(this.ruleInput(r), addDay(today > r.anchor_local ? today : r.anchor_local, 800), 2000);
    const past = all.filter((d) => d <= today);
    const next = all.find((d) => d > today);
    return next ? [...past, next] : past;
  }

  private occurrenceFields(r: MockRule, day: string): Partial<MockTask> {
    const t = r.template as { title: string; description?: string | null; category_id?: string | null; urgency?: number | null; importance?: number | null; duration_minutes?: number | null; due_time?: string | null };
    return {
      title: t.title, description: t.description ?? null, category_id: t.category_id ?? null, urgency: t.urgency ?? null,
      importance: t.importance ?? null, duration_minutes: t.duration_minutes ?? null, timezone: r.timezone,
      due_date: t.due_time ? null : day, due_at: null,
    };
  }

  private materialize(me: MockUser, r: MockRule) {
    if (r.stopped_at || r.replaced_by) return 0;
    let n = 0;
    for (const day of this.windowDays(r)) {
      if (r.generated_until && day <= r.generated_until) continue;
      if (this.tasks.some((t) => t.recurrence_id === r.id && t.occurrence_key === day)) continue;
      this.tasks.push(this.newTask(me, { ...this.occurrenceFields(r, day), recurrence_id: r.id, occurrence_key: day }));
      n++;
    }
    const last = this.windowDays(r).at(-1);
    if (last && (!r.generated_until || last > r.generated_until)) r.generated_until = last;
    return n;
  }

  private newRule(me: MockUser, rule: RecurrenceRuleInput, template: Record<string, unknown>, previous: string | null): MockRule {
    const r: MockRule = {
      id: crypto.randomUUID(), owner_id: me.id, frequency: rule.frequency, repeat_interval: rule.interval,
      weekdays: rule.frequency === 'weekly' ? rule.weekdays : null, anchor_local: rule.start,
      until_date: rule.end_kind === 'until' ? rule.until : null, max_count: rule.end_kind === 'count' ? rule.count : null,
      timezone: this.timezone, template, generated_until: null, previous_rule_id: previous, replaced_by: null, stopped_at: null,
      created_at: new Date().toISOString(), updated_at: '', version: 1,
    };
    this.rules.push(r);
    return r;
  }

  /** Seeds a recurring series (test setup). */
  addSeries(user: MockUser, rule: RecurrenceRuleInput, template: Record<string, unknown>) {
    const r = this.newRule(user, rule, template, null);
    this.materialize(user, r);
    return r;
  }

  private dependents(id: string) {
    return this.deps.filter((d) => d.depends_on_id === id && this.tasks.some((t) => t.id === d.task_id && !t.deleted_at)).length;
  }

  private ownTask(me: MockUser, id: string, allowDeleted = false) {
    const t = this.tasks.find((x) => x.id === id && x.owner_id === me.id);
    if (!t || (t.deleted_at && !allowDeleted)) return null;
    return t;
  }

  private authUser(u: MockUser) {
    return {
      id: u.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: u.email,
      email_confirmed_at: '2026-12-01T00:00:00Z',
      app_metadata: { provider: 'email' },
      user_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
    };
  }

  private session(u: MockUser) {
    return {
      access_token: fakeJwt(u),
      token_type: 'bearer',
      expires_in: 864000,
      expires_at: Math.floor(Date.now() / 1000) + 864000,
      refresh_token: `refresh-${u.id}`,
      user: this.authUser(u),
    };
  }

  private profileRow(u: MockUser) {
    const v = '2026-12-08';
    return {
      id: u.id,
      display_name: u.displayName,
      onboarding_done: u.onboardingDone,
      adult_confirmed_at: u.consented ? '2026-12-01T00:00:00Z' : null,
      terms_version: u.consented ? v : null,
      terms_accepted_at: u.consented ? '2026-12-01T00:00:00Z' : null,
      privacy_version: u.consented ? v : null,
      privacy_accepted_at: u.consented ? '2026-12-01T00:00:00Z' : null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      version: 1,
    };
  }

  private prefsRow(u: MockUser) {
    return {
      user_id: u.id,
      timezone: this.timezone,
      ai_enabled: true,
      proactive_enabled: true,
      challenge: null,
      life_areas: [],
      notification_settings: {},
      quiet_hours: null,
      theme: 'light',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      version: 1,
    };
  }

  /** The user the request's bearer token belongs to (like auth.uid()). */
  private requester(route: Route): MockUser | null {
    const auth = route.request().headers()['authorization'] ?? '';
    const token = auth.replace(/^Bearer /, '');
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    try {
      const { sub } = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as { sub: string };
      return [...this.users.values()].find((u) => u.id === sub) ?? null;
    } catch {
      return null;
    }
  }

  async install(page: Page) {
    await page.route(`${MOCK_URL}/**`, (route) => this.handle(route));
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  }

  private async handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });
    }
    let body: unknown;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    this.calls.push({ method, path: url.pathname + url.search, body });
    const path = url.pathname;

    // ---- Auth ----
    if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const { email, password } = body as { email: string; password: string };
      const u = this.users.get(email);
      if (!u || u.password !== password) {
        return this.json(route, 400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      this.current = u;
      return this.json(route, 200, this.session(u));
    }
    if (path === '/auth/v1/user' && method === 'GET') {
      const u = this.requester(route);
      return u ? this.json(route, 200, this.authUser(u)) : this.json(route, 401, { msg: 'unauthorized' });
    }
    if (path === '/auth/v1/logout') {
      this.current = null;
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (path === '/auth/v1/signup') {
      // Like Supabase with email confirmation on: no session, same answer for existing emails.
      return this.json(route, 200, {
        id: crypto.randomUUID(),
        aud: 'authenticated',
        role: '',
        email: (body as { email: string }).email,
        user_metadata: (body as { data?: unknown }).data ?? {},
        identities: [],
        created_at: new Date().toISOString(),
      });
    }
    if (path === '/auth/v1/recover') return this.json(route, 200, {});

    // ---- PostgREST (RLS emulated: only the requester's own rows) ----
    const me = this.requester(route);
    if (path.startsWith('/rest/v1/') && !me) return this.json(route, 401, { message: 'JWT required' });
    if (!me) return this.json(route, 404, {});
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');

    if (path === '/rest/v1/profiles') {
      if (method === 'GET') {
        const row = this.profileRow(me);
        return this.json(route, 200, single ? row : [row]);
      }
      if (method === 'PATCH') {
        const b = body as { display_name?: string | null; onboarding_done?: boolean };
        if ('display_name' in b) me.displayName = b.display_name ?? null;
        if (b.onboarding_done !== undefined) me.onboardingDone = b.onboarding_done;
        return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
      }
    }
    if (path === '/rest/v1/preferences') {
      if (method === 'GET') {
        const row = this.prefsRow(me);
        return this.json(route, 200, single ? row : [row]);
      }
      if (method === 'PATCH') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    }
    if (path === '/rest/v1/inspiration_messages') {
      if (this.failInspiration) return this.json(route, 500, { message: 'server error' });
      return this.json(route, 200, INSPIRATION);
    }
    if (path === '/rest/v1/rpc/accept_terms') {
      me.consented = true;
      return this.json(route, 200, this.profileRow(me));
    }
    if (path === '/rest/v1/categories') {
      const mine = this.categories.filter((c) => c.user_id === me.id);
      if (method === 'GET') return this.json(route, 200, mine.filter((c) => !c.archived_at));
      if (method === 'POST') {
        const b = body as { name: string; color: string };
        if (mine.some((c) => !c.archived_at && c.name.trim() === b.name.trim())) return this.pgError(route, '23505', 'duplicate', 409);
        this.categories.push({ id: crypto.randomUUID(), user_id: me.id, name: b.name, color: b.color, icon: null, is_default_general: false, sort_order: 0, archived_at: null, created_at: new Date().toISOString(), updated_at: '', version: 1 });
        return route.fulfill({ status: 201, headers: { 'access-control-allow-origin': '*' } });
      }
      if (method === 'PATCH') {
        const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
        const c = mine.find((x) => x.id === id && !x.archived_at);
        if (c) Object.assign(c, body as object);
        return this.json(route, 200, c ? [{ id: c.id }] : []);
      }
    }
    if (path === '/rest/v1/tasks' && method === 'GET' && url.searchParams.has('parent_id')) {
      const pid = (url.searchParams.get('parent_id') ?? '').replace(/^eq\./, '');
      return this.json(route, 200, this.tasks.filter((t) => t.parent_id === pid && t.owner_id === me.id && !t.deleted_at));
    }
    if (path === '/rest/v1/recurrence_rules' && method === 'GET') {
      const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
      const r = this.rules.find((x) => x.id === id && x.owner_id === me.id);
      if (single) return r ? this.json(route, 200, r) : this.json(route, 406, { code: 'PGRST116', message: 'no rows' });
      return this.json(route, 200, r ? [r] : []);
    }
    if (path === '/rest/v1/tasks' && method === 'GET') {
      const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
      const t = this.tasks.find((x) => x.id === id && x.owner_id === me.id && !x.deleted_at);
      if (single) return t ? this.json(route, 200, t) : this.json(route, 406, { code: 'PGRST116', message: 'no rows' });
      return this.json(route, 200, t ? [t] : []);
    }
    if (path === '/rest/v1/rpc/search_tasks') {
      const a = body as Record<string, string | boolean | number | null>;
      const today = String(a.p_today);
      const q = typeof a.p_query === 'string' ? a.p_query.toLowerCase() : '';
      const dayOf = (t: MockTask) => [t.due_date, t.due_at && localDayIn(t.due_at, this.timezone), t.scheduled_start && localDayIn(t.scheduled_start, this.timezone)].filter(Boolean) as string[];
      let rows = this.tasks.filter((t) => t.owner_id === me.id && (a.p_deleted ? Boolean(t.deleted_at) : !t.deleted_at && !t.parent_id));
      if (q) rows = rows.filter((t) => t.title.toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q));
      if (a.p_category) rows = rows.filter((t) => t.category_id === a.p_category);
      if (a.p_status === 'open') rows = rows.filter((t) => t.status !== 'completed');
      else if (a.p_status) rows = rows.filter((t) => t.status === a.p_status);
      if (a.p_date === 'today') rows = rows.filter((t) => dayOf(t).includes(today));
      if (a.p_date === 'week') rows = rows.filter((t) => dayOf(t).some((d) => d >= today && d <= addDay(today, 6)));
      if (a.p_date === 'overdue') rows = rows.filter((t) => t.status !== 'completed' && ((t.due_date && t.due_date < today) || (t.due_at && Date.parse(t.due_at) < Date.now())));
      if (a.p_date === 'none') rows = rows.filter((t) => !t.due_date && !t.due_at && !t.scheduled_start);
      rows.sort((x, y) => (x.created_at < y.created_at ? 1 : x.created_at > y.created_at ? -1 : x.id < y.id ? 1 : -1));
      if (a.p_cursor_created) {
        const cc = String(a.p_cursor_created);
        const ci = String(a.p_cursor_id);
        rows = rows.filter((t) => t.created_at < cc || (t.created_at === cc && t.id < ci));
      }
      return this.json(route, 200, rows.slice(0, Number(a.p_limit ?? 20)));
    }
    if (path === '/rest/v1/rpc/task_save') {
      const a = body as { p_id: string | null; p_fields: Partial<MockTask>; p_expected_version: number | null };
      if (!a.p_id && a.p_fields.parent_id) {
        const parent = this.ownTask(me, a.p_fields.parent_id);
        if (!parent) return this.pgError(route, 'MK404', 'task not found');
        if (parent.parent_id) return this.pgError(route, 'MK422', 'a subtask cannot have subtasks');
      }
      const f = a.p_fields;
      if (!f.title || !String(f.title).trim()) return this.pgError(route, '23514', 'tasks_title_check');
      if (f.category_id && !this.categories.some((c) => c.id === f.category_id && c.user_id === me.id && !c.archived_at)) {
        return this.pgError(route, 'MK404', 'category not found');
      }
      const status = f.status ?? 'not_started';
      if (!a.p_id) {
        const t = this.newTask(me, { ...f, status, completed_at: status === 'completed' ? new Date().toISOString() : null });
        this.tasks.push(t);
        return this.json(route, 200, t);
      }
      const t = this.ownTask(me, a.p_id);
      if (!t) return this.pgError(route, 'MK404', 'task not found');
      if (t.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'task changed elsewhere');
      const { parent_id: _ignored, ...rest } = f;
      void _ignored;
      Object.assign(t, rest, { status, occurrence_detached: Boolean(t.recurrence_id), version: t.version + 1, completed_at: status === 'completed' ? (t.completed_at ?? new Date().toISOString()) : null });
      return this.json(route, 200, t);
    }
    if (path === '/rest/v1/rpc/task_complete') {
      const a = body as { p_id: string; p_completed: boolean; p_expected_version: number };
      const t = this.ownTask(me, a.p_id);
      if (!t) return this.pgError(route, 'MK404', 'task not found');
      if (t.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'task changed elsewhere');
      t.status = a.p_completed ? 'completed' : t.status === 'completed' ? 'not_started' : t.status;
      t.completed_at = a.p_completed ? new Date().toISOString() : null;
      t.version += 1;
      return this.json(route, 200, t);
    }
    if (path === '/rest/v1/rpc/task_delete') {
      const a = body as { p_id: string; p_expected_version: number; p_remove_dependencies?: boolean };
      const t = this.ownTask(me, a.p_id);
      if (!t) return this.pgError(route, 'MK404', 'task not found');
      if (t.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'task changed elsewhere');
      const waiting = this.dependents(t.id);
      if (waiting > 0) {
        if (!a.p_remove_dependencies) return this.pgError(route, 'MK428', 'other tasks depend on this task', 400, String(waiting));
        this.deps = this.deps.filter((d) => d.depends_on_id !== t.id);
      }
      t.deleted_at = new Date().toISOString();
      t.version += 1;
      return this.json(route, 200, t);
    }
    if (path === '/rest/v1/rpc/task_restore') {
      const a = body as { p_id: string };
      const t = this.ownTask(me, a.p_id, true);
      if (!t) return this.pgError(route, 'MK404', 'task not found');
      if (t.deleted_at) {
        t.deleted_at = null;
        t.version += 1;
      }
      return this.json(route, 200, t);
    }
    if (path === '/rest/v1/rpc/category_delete') {
      const a = body as { p_id: string };
      const c = this.categories.find((x) => x.id === a.p_id && x.user_id === me.id && !x.archived_at);
      if (!c) return this.pgError(route, 'MK404', 'category not found');
      if (c.is_default_general) return this.pgError(route, 'MK422', 'cannot delete general');
      const general = this.categories.find((x) => x.user_id === me.id && x.is_default_general);
      let moved = 0;
      for (const t of this.tasks) if (t.owner_id === me.id && t.category_id === c.id) { t.category_id = general?.id ?? null; moved++; }
      c.archived_at = new Date().toISOString();
      return this.json(route, 200, moved);
    }
    if (path === '/rest/v1/rpc/recurrence_catch_up') {
      let n = 0;
      for (const r of this.rules.filter((x) => x.owner_id === me.id)) n += this.materialize(me, r);
      return this.json(route, 200, n);
    }
    if (path === '/rest/v1/rpc/recurrence_create') {
      const a = body as { p_rule: RecurrenceRuleInput; p_template: Record<string, unknown>; p_task_id: string | null; p_expected_version: number | null };
      if (a.p_rule.start < this.today()) return this.pgError(route, 'MK422', 'start date in the past');
      const rule = { ...a.p_rule, weekdays: a.p_rule.frequency === 'weekly' ? (a.p_rule.weekdays ?? []) : null };
      const r = this.newRule(me, rule, a.p_template, null);
      const first = this.windowDays(r)[0];
      if (!first) return this.pgError(route, 'MK422', 'the rule has no occurrences');
      if (a.p_task_id) {
        const t = this.ownTask(me, a.p_task_id);
        if (!t) return this.pgError(route, 'MK404', 'task not found');
        if (t.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'task changed elsewhere');
        Object.assign(t, this.occurrenceFields(r, first), { recurrence_id: r.id, occurrence_key: first, version: t.version + 1 });
      }
      this.materialize(me, r);
      return this.json(route, 200, this.tasks.find((t) => t.recurrence_id === r.id && t.occurrence_key === first));
    }
    if (path === '/rest/v1/rpc/recurrence_update_future') {
      const a = body as { p_rule_id: string; p_from_day: string; p_rule: RecurrenceRuleInput; p_template: Record<string, unknown>; p_expected_version: number };
      const old = this.rules.find((x) => x.id === a.p_rule_id && x.owner_id === me.id);
      if (!old) return this.pgError(route, 'MK404', 'series not found');
      if (old.replaced_by || old.stopped_at) return this.pgError(route, 'MK422', 'series was changed or stopped');
      if (old.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'series changed elsewhere');
      const start = a.p_rule.start && a.p_rule.start > a.p_from_day ? a.p_rule.start : a.p_from_day;
      const r = this.newRule(me, { ...a.p_rule, start, weekdays: a.p_rule.frequency === 'weekly' ? (a.p_rule.weekdays ?? []) : null }, a.p_template, old.id);
      Object.assign(old, { until_date: addDay(a.p_from_day, -1), max_count: null, replaced_by: r.id, version: old.version + 1 });
      const keep = new Set(occurrenceDays(this.ruleInput(r), addDay(this.today(), 800), 2000));
      this.tasks = this.tasks.filter(
        (t) => !(t.recurrence_id === old.id && (t.occurrence_key ?? '') >= a.p_from_day && !t.occurrence_detached && t.status !== 'completed' && !t.deleted_at && !keep.has(t.occurrence_key ?? '')),
      );
      for (const t of this.tasks) {
        if (t.recurrence_id !== old.id || (t.occurrence_key ?? '') < a.p_from_day) continue;
        if (!t.occurrence_detached && t.status !== 'completed' && !t.deleted_at) Object.assign(t, this.occurrenceFields(r, t.occurrence_key ?? ''), { version: t.version + 1 });
        t.recurrence_id = r.id;
      }
      this.materialize(me, r);
      return this.json(route, 200, r);
    }
    if (path === '/rest/v1/rpc/recurrence_stop') {
      const a = body as { p_rule_id: string; p_from_day: string; p_expected_version: number; p_remove_dependencies: boolean };
      const r = this.rules.find((x) => x.id === a.p_rule_id && x.owner_id === me.id);
      if (!r) return this.pgError(route, 'MK404', 'series not found');
      if (r.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'series changed elsewhere');
      const gone = this.tasks.filter((t) => t.recurrence_id === r.id && (t.occurrence_key ?? '') >= a.p_from_day && t.status !== 'completed' && !t.deleted_at);
      const waiting = gone.reduce((n, t) => n + this.dependents(t.id), 0);
      if (waiting > 0 && !a.p_remove_dependencies) return this.pgError(route, 'MK428', 'other tasks depend on this series', 400, String(waiting));
      const ids = new Set(gone.map((t) => t.id));
      this.deps = this.deps.filter((d) => !ids.has(d.depends_on_id));
      for (const t of gone) t.deleted_at = new Date().toISOString();
      Object.assign(r, { stopped_at: new Date().toISOString(), version: r.version + 1 });
      return this.json(route, 200, gone.length);
    }
    if (path === '/rest/v1/rpc/dependency_set') {
      const a = body as { p_task_id: string; p_prerequisites: string[] };
      if (!this.ownTask(me, a.p_task_id)) return this.pgError(route, 'MK404', 'task not found');
      if (a.p_prerequisites.includes(a.p_task_id)) return this.pgError(route, 'MK423', 'a task cannot depend on itself');
      if (a.p_prerequisites.some((id) => !this.ownTask(me, id))) return this.pgError(route, 'MK404', 'task not found');
      const reaches = (from: string, target: string, seen = new Set<string>()): boolean => {
        if (from === target) return true;
        if (seen.has(from)) return false;
        seen.add(from);
        return this.deps.filter((d) => d.task_id === from).some((d) => reaches(d.depends_on_id, target, seen));
      };
      const cycle = a.p_prerequisites.find((p) => reaches(p, a.p_task_id));
      if (cycle) return this.pgError(route, 'MK423', 'circular dependency', 400, cycle);
      this.deps = this.deps.filter((d) => d.task_id !== a.p_task_id);
      for (const p of a.p_prerequisites) this.deps.push({ task_id: a.p_task_id, depends_on_id: p, owner_id: me.id });
      return this.json(route, 200, a.p_prerequisites.length);
    }
    if (path === '/rest/v1/rpc/task_meta') {
      const a = body as { p_ids: string[] };
      const rows = a.p_ids
        .map((id) => this.ownTask(me, id, true))
        .filter((t): t is MockTask => Boolean(t))
        .map((t) => {
          const subs = this.tasks.filter((s) => s.parent_id === t.id && !s.deleted_at);
          const prerequisites = this.deps
            .filter((d) => d.task_id === t.id)
            .map((d) => this.tasks.find((x) => x.id === d.depends_on_id && !x.deleted_at))
            .filter((x): x is MockTask => Boolean(x))
            .map((x) => ({ id: x.id, title: x.title, status: x.status }));
          return { task_id: t.id, subtasks_total: subs.length, subtasks_done: subs.filter((s) => s.status === 'completed').length, prerequisites };
        });
      return this.json(route, 200, rows);
    }
    return this.json(route, 404, { message: `mock: no handler for ${method} ${path}` });
  }
}
