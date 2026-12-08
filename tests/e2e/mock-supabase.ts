import type { Page, Route } from '@playwright/test';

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
  private clock = 0;
  current: MockUser | null = null;
  calls: Array<{ method: string; path: string; body: unknown }> = [];
  timezone = 'Asia/Jerusalem';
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
      created_at: created, updated_at: created, version: 1, ...f,
    } as MockTask;
  }

  private pgError(route: Route, code: string, message: string, status = 400) {
    return this.json(route, status, { code, message, details: null, hint: null });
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
      let rows = this.tasks.filter((t) => t.owner_id === me.id && (a.p_deleted ? Boolean(t.deleted_at) : !t.deleted_at));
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
      Object.assign(t, f, { status, version: t.version + 1, completed_at: status === 'completed' ? (t.completed_at ?? new Date().toISOString()) : null });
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
      const a = body as { p_id: string; p_expected_version: number };
      const t = this.ownTask(me, a.p_id);
      if (!t) return this.pgError(route, 'MK404', 'task not found');
      if (t.version !== a.p_expected_version) return this.pgError(route, 'MK409', 'task changed elsewhere');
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
    return this.json(route, 404, { message: `mock: no handler for ${method} ${path}` });
  }
}
