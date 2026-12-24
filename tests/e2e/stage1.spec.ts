import type { APIRequestContext } from '@playwright/test';
import { expect, nav, signIn, signInHome, test, type TestUser } from './fixtures';

const origin = 'http://localhost:4173';
const post = (request: APIRequestContext, path: string, body: unknown, headers: Record<string, string> = { origin }) =>
  request.post(`/api${path}`, { data: body, headers });
const apiSignIn = async (request: APIRequestContext, u: TestUser) =>
  expect((await post(request, '/auth/login', { email: u.email, password: u.password })).status()).toBe(200);

test.describe('stage 1 – administrator', () => {
  test('sees accounts, adds a user, and the new user can sign in', async ({ page, data, browser }) => {
    const admin = await data.addUser({ name: 'מנהלת', role: 'admin' });
    const email = `added-${crypto.randomUUID()}@example.com`;
    await signInHome(page, admin);
    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('link', { name: 'ניהול מערכת' }).click();
    await expect(page.getByTestId('user-list')).toContainText(admin.email);

    const form = page.getByRole('form', { name: 'הוספת משתמש' });
    await form.getByLabel('שם').fill('משתמש חדש');
    await form.getByLabel('אימייל').fill(email);
    await form.getByLabel('סיסמה ראשונית').fill('קצר');
    await form.getByRole('button', { name: 'הוספת משתמש' }).click();
    await expect(form.getByText('הסיסמה צריכה לכלול לפחות 8 תווים')).toBeVisible();
    await form.getByLabel('סיסמה ראשונית').fill('first-password');
    await form.getByRole('button', { name: 'הוספת משתמש' }).click();
    await expect(page.getByTestId('user-list')).toContainText(email);

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signIn(otherPage, { email, password: 'first-password' });
    await expect(otherPage.getByRole('heading', { name: 'רגע לפני שמתחילים' })).toBeVisible();
    await other.close();
  });

  test('blocking signs the user out at once; unblocking and a new password let them back in', async ({ page, data, browser }) => {
    const admin = await data.addUser({ name: 'מנהלת', role: 'admin' });
    const name = `דנה ${crypto.randomUUID().slice(0, 6)}`;
    const user = await data.addUser({ name });
    const other = await browser.newContext();
    const userPage = await other.newPage();
    await signInHome(userPage, user);

    await signInHome(page, admin);
    await page.goto('/admin');
    await page.getByRole('button', { name: `חסימה: ${name}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'חסימה' }).click();
    await expect(page.getByRole('button', { name: `ביטול חסימה: ${name}` })).toBeVisible();

    await nav(userPage).getByRole('link', { name: 'משימות' }).click();
    await expect(userPage).toHaveURL(/\/auth$/);
    await signIn(userPage, user);
    await expect(userPage.getByText('לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.')).toBeVisible();

    await page.getByRole('button', { name: `ביטול חסימה: ${name}` }).click();
    await expect(page.getByRole('button', { name: `חסימה: ${name}`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: `איפוס סיסמה: ${name}` }).click();
    await page.getByRole('dialog').getByLabel('סיסמה חדשה').fill('brand-new-pass');
    await page.getByRole('dialog').getByRole('button', { name: 'שמירת הסיסמה' }).click();
    await expect(page.getByText(`הסיסמה של ${name} הוחלפה.`)).toBeVisible();
    await signInHome(userPage, { ...user, password: 'brand-new-pass' });
    await other.close();
  });

  test('cannot block their own account, and regular users have no way in', async ({ page, data, request }) => {
    const admin = await data.addUser({ name: 'מנהלת', role: 'admin' });
    const user = await data.addUser({ name: 'דנה' });
    await signInHome(page, user);
    await page.goto('/settings');
    await expect(page.getByRole('link', { name: 'אודות' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'ניהול מערכת' })).toHaveCount(0);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/$/);

    // Straight to the server, without the screens.
    await apiSignIn(request, user);
    expect((await request.get('/api/admin/users')).status()).toBe(403);
    expect((await post(request, `/admin/users/${admin.id}/block`, { blocked: true })).status()).toBe(403);
    expect((await post(request, `/admin/users/${admin.id}/password`, { password: 'hacked-123' })).status()).toBe(403);
    expect((await post(request, '/admin/users', { name: 'x', email: 'x@example.com', password: 'hacked-123' })).status()).toBe(403);

    await apiSignIn(request, admin);
    expect((await post(request, `/admin/users/${admin.id}/block`, { blocked: true })).status()).toBe(422);
  });
});

test.describe('stage 1 – the server protects the data', () => {
  test("a user or the administrator cannot reach someone else's task directly", async ({ request, data }) => {
    const owner = await data.addUser();
    const task = await data.addTask(owner, { title: 'סודי' });
    for (const role of ['user', 'admin'] as const) {
      await apiSignIn(request, await data.addUser({ role }));
      expect((await request.get(`/api/tasks/${task.id}`)).status()).toBe(404);
      const del = await post(request, `/tasks/${task.id}/delete`, { expectedVersion: 1, operationId: crypto.randomUUID() });
      expect(del.status()).toBe(404);
    }
    expect((await data.tasks(owner))[0]).toMatchObject({ title: 'סודי', deleted_at: null });
  });

  test('signed-out requests, other sites and other host names are refused', async ({ request, data }) => {
    for (const path of ['/profile', '/categories', '/admin/users', '/inspiration']) {
      expect((await request.get(`/api${path}`)).status(), path).toBe(401);
    }
    const user = await data.addUser();
    const login = { email: user.email, password: user.password };
    expect((await post(request, '/auth/login', login, { origin: 'http://evil.example' })).status()).toBe(403);
    expect((await post(request, '/auth/login', login, {})).status()).toBe(403);
    expect((await request.get('/api/health', { headers: { host: 'evil.example' } })).status()).toBe(403);
  });

  test('repeated wrong passwords are slowed down, and sign-up cannot create an administrator', async ({ request, data }) => {
    const user = await data.addUser();
    for (let i = 0; i < 10; i++) {
      expect((await post(request, '/auth/login', { email: user.email, password: `wrong-${i}` })).status()).toBe(401);
    }
    expect((await post(request, '/auth/login', { email: user.email, password: user.password })).status()).toBe(429);

    const email = `sneaky-${crypto.randomUUID()}@example.com`;
    const res = await post(request, '/auth/signup', { email, password: 'pass-12345', acceptTerms: true, adult: true, role: 'admin' });
    expect(res.status()).toBe(201);
    expect(await res.json()).toMatchObject({ user: { role: 'user' } });
  });

  test('the session cookie is hidden from scripts and errors carry no database text', async ({ request, data }) => {
    const user = await data.addUser();
    const login = await post(request, '/auth/login', { email: user.email, password: user.password });
    expect(login.headers()['set-cookie']).toMatch(/HttpOnly; SameSite=Lax/);
    const bad = await post(request, '/tasks/save', { id: null, fields: { title: '' }, expectedVersion: null, operationId: crypto.randomUUID() });
    expect(bad.status()).toBe(400);
    expect(await bad.json()).toEqual({ code: '23514' });
  });
});
