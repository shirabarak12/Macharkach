import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, nav, signIn, signInHome, test, type TestUser } from './fixtures';

const theme = (page: Page) => page.locator('html').getAttribute('data-theme');
/** Contrast, names, labels and the other WCAG A/AA rules that can be checked automatically. */
async function expectAccessible(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => `${n.target.join(' ')} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
}
const setPreferences = (page: Page, preferences: object) =>
  page.evaluate(async (p) => {
    const res = await fetch('/api/profile', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preferences: p }) });
    if (!res.ok) throw new Error(`preferences: ${res.status}`);
  }, preferences);

test.describe('stage 2 – the task screen', () => {
  test('three fields at first; the rest under "more details", and no importance', async ({ page, data }) => {
    const user = await data.addUser();
    await signInHome(page, user);
    await page.goto('/tasks/new');
    const main = page.getByRole('main');
    await expect(main.getByLabel('שם המשימה')).toBeVisible();
    await expect(main.locator('input[type=date]').filter({ visible: true })).toHaveCount(1);
    await expect(main.getByLabel('קטגוריה')).toBeVisible();
    await expect(main.getByLabel('תיאור')).toBeHidden();
    await expect(main.getByLabel('דחיפות')).toBeHidden();

    await main.getByLabel('שם המשימה').fill('לתקן את הברז');
    await main.locator('input[type=date]').first().fill('2027-01-05');
    await main.getByRole('button', { name: 'עוד פרטים' }).click();
    await main.getByLabel('תיאור').fill('המטבח');
    await main.getByRole('group', { name: 'חייב להסתיים עד' }).getByLabel('תאריך').fill('2027-01-10');
    await main.getByLabel('דחיפות').selectOption({ label: 'גבוהה' });
    await expect(page.getByText('חשיבות')).toHaveCount(0);
    await main.getByRole('button', { name: 'שמירה' }).click();

    const list = page.getByTestId('task-list');
    await expect(list).toContainText('5.1');
    await expect(list).toContainText('עד 10.1');
    await expect(list).toContainText('דחיפות גבוהה');
    expect((await data.tasks(user))[0]).toMatchObject({ scheduled_date: '2027-01-05', scheduled_start: null, due_date: '2027-01-10' });

    // Filled details are not hidden when the task is opened again.
    await list.getByRole('link', { name: 'לתקן את הברז', exact: true }).click();
    await expect(main.getByLabel('תיאור')).toHaveValue('המטבח');
  });

  test('a mistake inside the closed details opens them', async ({ page, data }) => {
    await signInHome(page, await data.addUser());
    await page.goto('/tasks/new');
    await page.getByLabel('שם המשימה').fill('x');
    await page.getByRole('button', { name: 'עוד פרטים' }).click();
    await page.getByLabel('כמה זמן זה ייקח (בדקות)').fill('0');
    await page.getByRole('button', { name: 'פחות פרטים' }).click();
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByText('משך חייב להיות לפחות דקה')).toBeVisible();
  });
});

test('stage 2 – home counts what was done today', async ({ page, data }) => {
  const user = await data.addUser();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
  for (const [title, status] of [['א', 'completed'], ['ב', 'completed'], ['ג', 'not_started']] as const) {
    await data.addTask(user, { title, status, scheduled_date: day });
  }
  await signInHome(page, user);
  await expect(page.getByTestId('progress')).toHaveText('הושלמו 2 מתוך 3');
});

test('stage 2 – every default category has its own colour', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await page.goto('/settings/categories');
  const dots = page.getByTestId('category-list').locator('li > span:first-child');
  await expect(dots).toHaveCount(12);
  const colors = await dots.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(colors).size).toBe(12);
});

test.describe('stage 2 – display and form of address', () => {
  test('dark mode applies at once, survives a reload, and does not pass to the next user', async ({ page, data }) => {
    const user = await data.addUser();
    await signInHome(page, user);
    expect(await theme(page)).toBe('light');
    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('link', { name: 'תצוגה ולשון פנייה' }).click();
    await page.getByText('כהה', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect
      .poll(async () => (await data.one<{ theme: string }>('select theme from public.preferences where user_id = $1', [user.id]))?.theme)
      .toBe('dark');
    await page.reload();
    await expect(page.getByRole('radio', { name: 'כהה', exact: true })).toBeChecked();
    expect(await theme(page)).toBe('dark');

    await nav(page).getByRole('link', { name: 'הגדרות' }).click();
    await page.getByRole('button', { name: 'התנתקות' }).click();
    await expect(page).toHaveURL(/\/auth$/);
    expect(await theme(page)).toBe('light');
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  });

  test('"by the device" follows the device', async ({ page, data }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await signInHome(page, await data.addUser());
    expect(await theme(page)).toBe('light');
    await page.goto('/settings/display');
    await page.getByText('לפי המכשיר').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('a choice that was not saved goes back', async ({ page, data }) => {
    await signInHome(page, await data.addUser());
    await page.goto('/settings/display');
    await page.route('**/api/profile', (route) => (route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { code: 'server_error' } }) : route.continue()));
    await page.getByText('כהה', { exact: true }).click();
    await expect(page.getByText('לא הצלחנו לשמור את הבחירה. אפשר לנסות שוב.')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('each form of address changes the text at once; no choice means plural', async ({ page, data }) => {
    await signInHome(page, await data.addUser());
    await expect(page.getByText('בואו נעשה קצת סדר בחיים.')).toBeVisible();
    for (const [label, text] of [['לשון נקבה', 'בואי נעשה'], ['לשון זכר', 'בוא נעשה'], ['לשון רבים', 'בואו נעשה']] as const) {
      await page.goto('/settings/display');
      await page.getByText(label, { exact: true }).click();
      await expect(page.getByRole('radio', { name: label })).toBeChecked();
      await nav(page).getByRole('link', { name: 'בית' }).click();
      await expect(page.getByText(text)).toBeVisible();
    }
  });
});

test.describe('stage 2 – introduction', () => {
  test('six short screens; the answers and the first task are saved', async ({ page, data }) => {
    const user = await data.addUser({ onboardingDone: false });
    await signIn(page, user);
    const next = page.getByRole('button', { name: 'המשך' });
    await page.getByLabel('שם או כינוי').fill('שירה');
    await next.click();
    await expect(page.getByRole('heading', { name: 'איך לפנות אליכם?' })).toBeFocused();
    await page.getByText('לשון נקבה').click();
    await expect(page.getByRole('heading', { name: 'איך לפנות אליך?' })).toBeVisible();
    await next.click();
    await page.getByText('לימודים').click();
    await next.click();
    await page.getByText('דחיינות').click();
    await next.click();
    await expect(page.getByRole('heading', { name: 'ככה זה עובד' })).toBeVisible();
    await page.getByRole('button', { name: 'חזרה' }).click();
    await expect(page.getByRole('radio', { name: 'דחיינות' })).toBeChecked();
    await next.click();
    await next.click();
    await page.getByLabel('שם המשימה').fill('לשתות מים');
    await page.getByRole('button', { name: 'סיום' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/, שירה!/);
    await expect(page.getByText('בואי נעשה קצת סדר בחיים.')).toBeVisible();
    await expect(page.getByTestId('today-list')).toContainText('לשתות מים');
    expect(await data.one('select life_areas, challenge, address_form from public.preferences where user_id = $1', [user.id])).toEqual({
      life_areas: ['study'],
      challenge: 'procrastination',
      address_form: 'female',
    });
  });

  test('skipping in the middle keeps what was answered and adds no task', async ({ page, data }) => {
    const user = await data.addUser({ onboardingDone: false });
    await signIn(page, user);
    await page.getByLabel('שם או כינוי').fill('נועם');
    await page.getByRole('button', { name: 'המשך' }).click();
    await page.getByRole('button', { name: 'דילוג' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/, נועם!/);
    await expect(page.getByText('בואו נעשה קצת סדר בחיים.')).toBeVisible();
    expect(await data.tasks(user)).toHaveLength(0);
  });
});

test.describe('stage 2 – contrast and accessibility on every screen', () => {
  const open = async (page: Page, user: TestUser) => {
    await signInHome(page, user);
    await expect(page.getByTestId('today-list')).toBeVisible();
  };
  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}`, async ({ page, data }) => {
      test.setTimeout(90_000);
      const user = await data.addUser({ name: 'דנה', role: 'admin' });
      const names = ['עבודה וקריירה', 'בית ומשק בית', 'לימודים והתפתחות מקצועית', 'זוגיות', 'משפחה וחברים', 'בריאות וכושר'];
      names.push('כספים ותשלומים', 'קניות וסידורים', 'פנאי ותחביבים', 'זמן לעצמי', 'התפתחות אישית', 'כללי');
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
      for (const [i, name] of names.entries()) {
        await data.addTask(user, {
          title: `משימה ${i + 1}`,
          category_id: await data.categoryId(user, name),
          scheduled_date: day,
          urgency: 3,
          status: (['not_started', 'in_progress', 'completed'] as const)[i % 3],
        });
      }
      await data.makeOverdue(user);
      const first = (await data.tasks(user))[0]?.id ?? '';
      await open(page, user);
      await setPreferences(page, { theme: mode });
      const heading = page.getByRole('heading', { level: 1 });
      for (const path of ['/', '/tasks', '/tasks/new', `/tasks/${first}`, '/tasks/trash', '/settings', '/settings/display', '/settings/categories', '/settings/profile', '/settings/about', '/admin', '/legal/terms', '/legal/privacy', '/no-such-page']) {
        await page.goto(path);
        await expect(heading).toBeVisible();
        await expect(page.getByRole('main').getByText('טוען')).toHaveCount(0);
        expect(await theme(page), path).toBe(mode);
        await expectAccessible(page, path);
      }
      // Messages and dialogs: error, toast and confirmation.
      await page.goto('/tasks/new');
      await page.getByRole('button', { name: 'שמירה' }).click();
      await expect(page.getByText('יש להזין שם משימה')).toBeVisible();
      await expectAccessible(page, 'field error');
      await page.goto('/tasks');
      await page.getByRole('button', { name: 'מחיקה: משימה 1', exact: true }).click();
      await expect(page.getByText('המשימה הועברה לסל המחזור.')).toBeVisible();
      await expectAccessible(page, 'toast');
      await page.goto('/settings/categories');
      await page.getByRole('button', { name: 'מחיקה: זוגיות' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectAccessible(page, 'dialog');
    });
  }
  test('signed out and introduction', async ({ page, data }) => {
    await page.goto('/auth');
    await expect(page.getByLabel('אימייל')).toBeVisible();
    await expectAccessible(page, 'sign in');
    await page.getByRole('button', { name: 'הרשמה' }).first().click();
    await expectAccessible(page, 'sign up');
    await signIn(page, await data.addUser({ onboardingDone: false }));
    for (let i = 1; i <= 6; i++) {
      await expect(page.getByText(`שלב ${i} מתוך 6`)).toBeVisible();
      await expectAccessible(page, `introduction ${i}`);
      if (i < 6) await page.getByRole('button', { name: 'המשך' }).click();
    }
  });
});
