import { expect, nav, signIn, test } from './fixtures';

test.describe('M1 – sign in, onboarding, home, about, sign out', () => {
  test('protected pages send signed-out visitors to sign in', async ({ page }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/auth$/);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'he');
    await expect(page.getByRole('img', { name: /הלוגו של מחרכך/ })).toBeVisible();
  });

  test('sign-up needs the required consents, then signs in and starts onboarding', async ({ page, data }) => {
    const email = `new-${crypto.randomUUID()}@example.com`;
    await page.goto('/auth');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).first().click();
    await page.getByLabel('אימייל').fill(email);
    await page.getByLabel('סיסמה').fill('a-strong-password');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).last().click();
    await expect(page.getByText('כדי להמשיך יש לאשר את תנאי השימוש ומדיניות הפרטיות')).toBeVisible();
    await expect(page.getByText('השירות מיועד לבני 18 ומעלה')).toBeVisible();
    expect(await data.one('select 1 from auth.users where email = $1', [email])).toBeUndefined();

    await page.getByLabel(/אני מסכים\/ה/).check();
    await page.getByLabel('אני בן/בת 18 ומעלה').check();
    await page.getByRole('button', { name: 'הרשמה', exact: true }).last().click();
    await expect(page.getByRole('heading', { name: 'ברוכים הבאים למחרכך!' })).toBeVisible();
    const saved = await data.one<{ terms: boolean; adult: boolean; password_hash: string }>(
      `select p.terms_accepted_at is not null as terms, p.adult_confirmed_at is not null as adult, u.password_hash
       from auth.users u join public.profiles p on p.id = u.id where u.email = $1`,
      [email],
    );
    expect(saved).toMatchObject({ terms: true, adult: true });
    expect(saved?.password_hash).not.toContain('a-strong-password');
  });

  test('signing up with a registered address fails without saying why', async ({ page, data }) => {
    const user = await data.addUser();
    await page.goto('/auth');
    await page.getByRole('button', { name: 'הרשמה', exact: true }).first().click();
    await page.getByLabel('אימייל').fill(user.email);
    await page.getByLabel('סיסמה').fill('another-password');
    await page.getByLabel(/אני מסכים\/ה/).check();
    await page.getByLabel('אני בן/בת 18 ומעלה').check();
    await page.getByRole('button', { name: 'הרשמה', exact: true }).last().click();
    await expect(page.getByText('לא הצלחנו להשלים את ההרשמה. אפשר לנסות שוב בעוד רגע.')).toBeVisible();
  });

  test('wrong password shows a generic message', async ({ page, data }) => {
    const user = await data.addUser();
    await signIn(page, { ...user, password: 'wrong-password' });
    await expect(page.getByText('לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.')).toBeVisible();
    await signIn(page, { email: 'nobody@example.com', password: 'whatever-123' });
    await expect(page.getByText('לא הצלחנו להתחבר. כדאי לבדוק את המייל והסיסמה ולנסות שוב.')).toBeVisible();
  });

  test('new user: consent (not skippable), skip intro, reach home with greeting and inspiration', async ({ page, data }) => {
    const user = await data.addUser({ consented: false, onboardingDone: false });
    await signIn(page, user);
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

  test('onboarding answers are saved and the name appears on home', async ({ page, data }) => {
    const user = await data.addUser({ onboardingDone: false });
    await signIn(page, user);
    await page.getByLabel('איך לקרוא לך?').fill('שירה');
    await page.getByText('לימודים').click();
    await page.getByText('דחיינות').click();
    await page.getByRole('button', { name: 'סיום והמשך' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/טוב, שירה!/);
    expect(await data.one('select life_areas, challenge from public.preferences where user_id = $1', [user.id])).toEqual({
      life_areas: ['study'],
      challenge: 'procrastination',
    });
  });

  test('home has no buttons for features that do not exist yet', async ({ page, data }) => {
    const user = await data.addUser({ name: 'דנה' });
    await signIn(page, user);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('דנה');
    const navLinks = nav(page).getByRole('link');
    await expect(navLinks).toHaveText([/בית/, /משימות/, /הגדרות/]);
    // Only working actions: quick add (M2). Nothing for later milestones.
    await expect(page.getByRole('main').getByRole('button')).toHaveText(['הוספה']);
  });

  test('about opens from settings, shows logo with alt text and version, and returns', async ({ page, data }) => {
    const user = await data.addUser();
    await signIn(page, user);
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

  test('sign out clears data; another account never sees the previous one', async ({ page, data }) => {
    const alice = await data.addUser({ name: 'אליס' });
    const bob = await data.addUser({ name: 'בוב' });
    await signIn(page, alice);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('אליס');

    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'התנתקות' }).click();
    await expect(page).toHaveURL(/\/auth$/);
    expect(await data.one('select 1 from private.sessions where user_id = $1', [alice.id])).toBeUndefined();
    const leftovers = await page.evaluate(() => Object.keys(localStorage));
    expect(leftovers).toEqual([]);
    expect(await page.context().cookies()).toEqual([]);

    await signIn(page, bob);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('בוב');
    await expect(page.getByText('אליס')).toHaveCount(0);
  });

  test('inspiration error shows a retry option', async ({ page, data }) => {
    await page.route('**/api/inspiration', (route) => route.fulfill({ status: 500, json: { code: 'server_error' } }));
    const user = await data.addUser();
    await signIn(page, user);
    await expect(page.getByText('לא הצלחנו לטעון את המשפט של היום.')).toBeVisible({ timeout: 15_000 });
    await page.unroute('**/api/inspiration');
    await page.getByRole('button', { name: 'ניסיון חוזר' }).click();
    await expect(page.getByTestId('inspiration')).toBeVisible();
  });
});

test.describe('daily inspiration', () => {
  test('is the same all local day and changes the next day', async ({ page, data }) => {
    const user = await data.addUser();

    // 00:10 Israel time, 9 Dec 2026
    await page.clock.setFixedTime(new Date('2026-12-08T22:10:00Z'));
    await signIn(page, user);
    const morning = await page.getByTestId('inspiration').textContent();
    expect(await data.one('select 1 from public.inspiration_messages where active and text = $1', [morning])).toBeDefined();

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
