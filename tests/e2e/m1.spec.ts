import { expect, test, type Page } from '@playwright/test';
import { INSPIRATION, MockSupabase } from './mock-supabase';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth');
  await page.getByLabel('אימייל').fill(email);
  await page.getByLabel('סיסמה').fill(password);
  await page.getByRole('button', { name: 'התחברות', exact: true }).last().click();
}

function nav(page: Page) {
  return page.getByRole('navigation', { name: 'ניווט ראשי' }).filter({ visible: true });
}

test.describe('M1 – sign in, onboarding, home, about, sign out', () => {
  let mock: MockSupabase;
  test.beforeEach(async ({ page }) => {
    mock = new MockSupabase();
    await mock.install(page);
  });

  test('protected pages send signed-out visitors to sign in', async ({ page }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'he');
    await expect(page.getByRole('img', { name: /הלוגו של מחרכך/ })).toBeVisible();
  });

  test('sign-up cannot be completed without the required consents', async ({ page }) => {
    await page.goto('/auth');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).first().click();
    await page.getByLabel('אימייל').fill('new@example.com');
    await page.getByLabel('סיסמה').fill('a-strong-password');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).last().click();
    await expect(page.getByText('כדי להמשיך יש לאשר את תנאי השימוש ומדיניות הפרטיות')).toBeVisible();
    await expect(page.getByText('השירות מיועד לבני 18 ומעלה')).toBeVisible();
    expect(mock.calls.some((c) => c.path.startsWith('/auth/v1/signup'))).toBe(false);

    await page.getByLabel(/אני מסכים\/ה/).check();
    await page.getByLabel('אני בן/בת 18 ומעלה').check();
    await page.getByRole('button', { name: 'הרשמה', exact: true }).last().click();
    await expect(page.getByText(/אם הכתובת תקינה, שלחנו אליה מייל/)).toBeVisible();
    const signup = mock.calls.find((c) => c.path.startsWith('/auth/v1/signup'));
    expect(signup?.body).toMatchObject({ data: { terms_version: '2026-12-08', adult_confirmed: true } });
  });

  test('Google sign-up also requires consent first', async ({ page }) => {
    await page.goto('/auth');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).first().click();
    await page.getByRole('button', { name: 'הרשמה עם Google' }).click();
    await expect(page.getByText('כדי להמשיך יש לאשר את תנאי השימוש ומדיניות הפרטיות')).toBeVisible();
    await expect(page).toHaveURL(/\/auth$/);
  });

  test('wrong password shows a generic message', async ({ page }) => {
    mock.addUser({ email: 'a@example.com', password: 'right-password' });
    await signIn(page, 'a@example.com', 'wrong-password');
    await expect(page.getByText('לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.')).toBeVisible();
    await signIn(page, 'nobody@example.com', 'whatever-123');
    await expect(page.getByText('לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.')).toBeVisible();
  });

  test('new user: consent (not skippable), skip intro, reach home with greeting and inspiration', async ({ page }) => {
    mock.addUser({ email: 'new@example.com', password: 'pass-1234', consented: false, onboardingDone: false });
    await signIn(page, 'new@example.com', 'pass-1234');
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { name: 'רגע לפני שמתחילים' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'דילוג' })).toHaveCount(0);

    await page.getByRole('button', { name: 'אישור והמשך' }).click();
    await expect(page.getByText('כדי להמשיך יש לאשר את תנאי השימוש ומדיניות הפרטיות')).toBeVisible();
    await page.getByLabel(/אני מסכים\/ה/).check();
    await page.getByLabel('אני בן/בת 18 ומעלה').check();
    await page.getByRole('button', { name: 'אישור והמשך' }).click();

    await expect(page.getByRole('heading', { name: 'ברוכים הבאים למחרכך!' })).toBeVisible();
    await page.getByRole('button', { name: 'דילוג' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/(בוקר|צהריים|ערב|לילה) טוב!/);
    await expect(page.getByTestId('inspiration')).toBeVisible();
  });

  test('onboarding answers are saved and the name appears on home', async ({ page }) => {
    mock.addUser({ email: 'n@example.com', password: 'pass-1234', onboardingDone: false });
    await signIn(page, 'n@example.com', 'pass-1234');
    await page.getByLabel('איך לקרוא לך?').fill('שירה');
    await page.getByText('לימודים').click();
    await page.getByText('דחיינות').click();
    await page.getByRole('button', { name: 'סיום והמשך' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/טוב, שירה!/);
    const prefs = mock.calls.find((c) => c.method === 'PATCH' && c.path.startsWith('/rest/v1/preferences'));
    expect(prefs?.body).toMatchObject({ life_areas: ['study'], challenge: 'procrastination' });
  });

  test('home has no buttons for features that do not exist yet', async ({ page }) => {
    mock.addUser({ email: 'a@example.com', password: 'pass-1234', displayName: 'דנה' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('דנה');
    const navLinks = nav(page).getByRole('link');
    await expect(navLinks).toHaveText([/בית/, /משימות/, /הגדרות/]);
    // Only working actions: quick add (M2). Nothing for later milestones.
    await expect(page.getByRole('main').getByRole('button')).toHaveText(['הוספה']);
  });

  test('about opens from settings, shows logo with alt text and version, and returns', async ({ page }) => {
    mock.addUser({ email: 'a@example.com', password: 'pass-1234' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('link', { name: 'אודות' }).click();
    await expect(page).toHaveURL(/\/settings\/about$/);
    const logo = page.getByRole('main').getByRole('img', { name: /הלוגו של מחרכך/ });
    await expect(logo).toBeVisible();
    expect(await logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(page.getByText('פחות לדחות. יותר לחיות.')).toBeVisible();
    await expect(page.getByTestId('app-version')).toContainText(/גרסה \d+\.\d+\.\d+/);
    await expect(page.getByRole('link', { name: 'יצירת קשר' })).toHaveAttribute('href', 'mailto:support@example.com');
    await page.getByRole('link', { name: 'מדיניות פרטיות' }).click();
    await expect(page.getByRole('heading', { name: 'מדיניות פרטיות' })).toBeVisible();
    await page.goBack();
    await page.getByRole('link', { name: 'חזרה להגדרות' }).click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test('sign out clears data; another account never sees the previous one', async ({ page }) => {
    mock.addUser({ email: 'a@example.com', password: 'pass-1234', displayName: 'אליס' });
    mock.addUser({ email: 'b@example.com', password: 'pass-5678', displayName: 'בוב' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('אליס');

    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'התנתקות' }).click();
    await expect(page).toHaveURL(/\/auth$/);
    expect(mock.calls.some((c) => c.path.startsWith('/auth/v1/logout'))).toBe(true);
    const leftovers = await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('sb-') || k.startsWith('macharkach.')),
    );
    expect(leftovers).toEqual([]);

    await signIn(page, 'b@example.com', 'pass-5678');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('בוב');
    await expect(page.getByText('אליס')).toHaveCount(0);
  });

  test('password reset request gives the same answer for any address', async ({ page }) => {
    await page.goto('/auth');
    await page.getByRole('link', { name: 'שכחת סיסמה?' }).click();
    await expect(page.getByRole('heading', { name: 'איפוס סיסמה' })).toBeVisible();
    await page.getByLabel('אימייל').fill('someone@example.com');
    await expect(page.getByLabel('אימייל')).toHaveValue('someone@example.com');
    await page.getByRole('button', { name: 'שליחת קישור' }).click();
    await expect(page.getByText(/אם הכתובת רשומה אצלנו/)).toBeVisible();
    const call = mock.calls.find((c) => c.path.startsWith('/auth/v1/recover'));
    expect(call?.body).toMatchObject({ email: 'someone@example.com' });
  });

  test('inspiration error shows a retry option', async ({ page }) => {
    mock.failInspiration = true;
    mock.addUser({ email: 'a@example.com', password: 'pass-1234' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await expect(page.getByText('לא הצלחנו לטעון את המשפט של היום.')).toBeVisible({ timeout: 15_000 });
    mock.failInspiration = false;
    await page.getByRole('button', { name: 'ניסיון חוזר' }).click();
    await expect(page.getByTestId('inspiration')).toBeVisible();
  });
});

test.describe('daily inspiration', () => {
  test('is the same all local day and changes the next day', async ({ page }) => {
    const mock = new MockSupabase();
    await mock.install(page);
    mock.addUser({ email: 'a@example.com', password: 'pass-1234' });

    // 00:10 Israel time, 9 Dec 2026
    await page.clock.setFixedTime(new Date('2026-12-08T22:10:00Z'));
    await signIn(page, 'a@example.com', 'pass-1234');
    const morning = await page.getByTestId('inspiration').textContent();
    expect(INSPIRATION.map((m) => m.text)).toContain(morning);

    // 23:50 the same local day
    await page.clock.setFixedTime(new Date('2026-12-09T21:50:00Z'));
    await page.reload();
    await expect(page.getByTestId('inspiration')).toHaveText(morning ?? '');

    // 00:10 the next local day
    await page.clock.setFixedTime(new Date('2026-12-09T22:10:00Z'));
    await page.reload();
    await expect(page.getByTestId('inspiration')).not.toHaveText(morning ?? '');
  });
});

test('PWA manifest is served with Hebrew RTL settings', async ({ request }) => {
  const res = await request.get('/manifest.webmanifest');
  expect(res.ok()).toBe(true);
  const manifest = (await res.json()) as { lang: string; dir: string; display: string; icons: unknown[] };
  expect(manifest).toMatchObject({ lang: 'he', dir: 'rtl', display: 'standalone' });
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
});
