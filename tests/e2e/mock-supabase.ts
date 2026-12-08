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

export class MockSupabase {
  users = new Map<string, MockUser>();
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
    return user;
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
    return this.json(route, 404, { message: `mock: no handler for ${method} ${path}` });
  }
}
