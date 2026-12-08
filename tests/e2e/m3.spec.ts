import { expect, test, type Page } from '@playwright/test';
import { MockSupabase, type MockUser } from './mock-supabase';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth');
  await page.getByLabel('אימייל').fill(email);
  await page.getByLabel('סיסמה').fill(password);
  await page.getByRole('button', { name: 'התחברות', exact: true }).last().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');
}

const byTitle = (mock: MockSupabase, title: string) => mock.tasks.filter((t) => t.title === title);

test.describe('M3 – subtasks, recurrence and dependencies', () => {
  let mock: MockSupabase;
  let user: MockUser;
  test.beforeEach(async ({ page }) => {
    // 10:00 Israel time, Tuesday 8 Dec 2026
    await page.clock.setFixedTime(new Date('2026-12-08T08:00:00Z'));
    mock = new MockSupabase();
    mock.fixedToday = '2026-12-08';
    await mock.install(page);
    user = mock.addUser({ email: 'a@example.com', password: 'pass-1234', displayName: 'שירה' });
  });

  test('a weekly recurring task is created with a readable rule and a preview', async ({ page }) => {
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/tasks/new');
    await page.getByLabel('שם המשימה').fill('חוג יוגה');
    await page.getByLabel('משימה חוזרת').selectOption('weekly');
    // The start defaults to today (Tuesday), which is pre-selected; add Thursday.
    await expect(page.getByRole('button', { name: 'שלישי' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'חמישי' }).click();
    const recurrence = page.getByTestId('recurrence');
    await expect(recurrence).toContainText('כל שבוע בימים שלישי וחמישי');
    await expect(recurrence).toContainText('המופעים הקרובים: 8.12.2026, 10.12.2026, 15.12.2026');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByTestId('task-list')).toContainText('חוזרת');
    expect(byTitle(mock, 'חוג יוגה').map((t) => t.occurrence_key)).toEqual(['2026-12-08', '2026-12-10']);
  });

  test('monthly on the 31st explains that short months are skipped', async ({ page }) => {
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/tasks/new');
    await page.getByLabel('שם המשימה').fill('תשלום שכירות');
    await page.getByLabel('משימה חוזרת').selectOption('monthly');
    await page.getByLabel('תאריך התחלה').fill('2026-12-31');
    await expect(page.getByTestId('recurrence')).toContainText('כל חודש ב-31 בחודש');
    await expect(page.getByTestId('recurrence')).toContainText('המשימה לא תופיע באותו חודש');
    await expect(page.getByTestId('recurrence')).toContainText('31.12.2026, 31.1.2027, 31.3.2027');
  });

  test('completing one occurrence completes only that occurrence', async ({ page }) => {
    mock.addSeries(user, { frequency: 'daily', interval: 1, weekdays: null, start: '2026-12-08', end_kind: 'none', until: null, count: null }, { title: 'ויטמינים' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/tasks');
    await page.getByRole('checkbox', { name: 'סימון כהושלמה: ויטמינים' }).first().click();
    await expect(page.getByText('כל הכבוד!')).toBeVisible();
    expect(byTitle(mock, 'ויטמינים').map((t) => t.status).sort()).toEqual(['completed', 'not_started']);
    expect(mock.rules[0]?.stopped_at).toBeNull();
  });

  test('"this and all following" changes only the future; earlier and completed occurrences stay', async ({ page }) => {
    mock.addSeries(user, { frequency: 'daily', interval: 1, weekdays: null, start: '2026-12-05', end_kind: 'none', until: null, count: null }, { title: 'הליכה' });
    const occ = (day: string) => mock.tasks.find((t) => t.occurrence_key === day);
    const done = occ('2026-12-06');
    if (done) done.status = 'completed';
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto(`/tasks/${occ('2026-12-08')?.id ?? ''}`);
    await expect(page.getByText('זה מופע אחד של משימה חוזרת.')).toBeVisible();
    await page.getByLabel('שם המשימה').fill('הליכה מהירה');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'המופע הזה וכל הבאים' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    const titles = Object.fromEntries(mock.tasks.map((t) => [t.occurrence_key, t.title]));
    expect(titles).toEqual({
      '2026-12-05': 'הליכה',
      '2026-12-06': 'הליכה',
      '2026-12-07': 'הליכה',
      '2026-12-08': 'הליכה מהירה',
      '2026-12-09': 'הליכה מהירה',
    });
  });

  test('"only this occurrence" leaves the rest of the series as it was', async ({ page }) => {
    mock.addSeries(user, { frequency: 'daily', interval: 1, weekdays: null, start: '2026-12-08', end_kind: 'none', until: null, count: null }, { title: 'קריאה' });
    const today = mock.tasks.find((t) => t.occurrence_key === '2026-12-08');
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto(`/tasks/${today?.id ?? ''}`);
    await page.getByLabel('שם המשימה').fill('קריאה בספר חדש');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'רק המופע הזה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    expect(mock.tasks.map((t) => t.title).sort()).toEqual(['קריאה', 'קריאה בספר חדש']);
  });

  test('subtasks are added inside the task and counted in the list', async ({ page }) => {
    const parent = mock.addTask(user, { title: 'מעבר דירה' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto(`/tasks/${parent.id}`);
    await page.getByLabel('תת-משימה חדשה').fill('לארוז ספרים');
    await page.getByRole('button', { name: 'הוספה', exact: true }).click();
    await expect(page.getByTestId('subtask-list')).toContainText('לארוז ספרים');
    await page.getByRole('checkbox', { name: 'סימון כהושלמה: לארוז ספרים' }).click();
    await expect(page.getByText('(1 מתוך 1 הושלמו)')).toBeVisible();
    expect(mock.tasks.find((t) => t.title === 'מעבר דירה')?.status).toBe('not_started');
    await page.goto('/tasks');
    await expect(page.getByTestId('task-list')).toContainText('תתי-משימות 1/1');
    await expect(page.getByTestId('task-list').getByRole('link')).toHaveText(['מעבר דירה']);
  });

  test('a circular dependency is refused with an explanation; an open prerequisite is marked', async ({ page }) => {
    const order = mock.addTask(user, { title: 'להזמין חומרים' });
    const build = mock.addTask(user, { title: 'לבנות מדף' });
    mock.deps.push({ task_id: build.id, depends_on_id: order.id, owner_id: user.id });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/tasks');
    await expect(page.getByTestId('task-list')).toContainText('ממתינה ל: להזמין חומרים');

    await page.goto(`/tasks/${order.id}`);
    await page.getByLabel('הוספת משימה שצריך לסיים קודם').fill('מדף');
    await page.getByRole('button', { name: 'חיפוש' }).click();
    await page.getByRole('button', { name: 'הוספה: לבנות מדף' }).click();
    await expect(page.getByText(/אי אפשר להוסיף את „לבנות מדף”.*מעגל/)).toBeVisible();
    expect(mock.deps).toHaveLength(1);
  });

  test('deleting a prerequisite asks to remove the dependency first', async ({ page }) => {
    const order = mock.addTask(user, { title: 'להזמין חומרים' });
    const build = mock.addTask(user, { title: 'לבנות מדף' });
    mock.deps.push({ task_id: build.id, depends_on_id: order.id, owner_id: user.id });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/tasks');
    await page.getByRole('button', { name: 'מחיקה: להזמין חומרים' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('משימה אחת ממתינה למשימה הזאת.');
    expect(order.deleted_at).toBeNull();
    await dialog.getByRole('button', { name: 'מחיקה והסרת התלות' }).click();
    await expect(page.getByText('המשימה הועברה לסל המחזור והתלות הוסרה.')).toBeVisible();
    expect(order.deleted_at).not.toBeNull();
    expect(mock.deps).toHaveLength(0);
    await expect(page.getByTestId('task-list')).not.toContainText('ממתינה ל');
  });

  test('deleting an occurrence offers "only this" or "this and all following"', async ({ page }) => {
    mock.addSeries(user, { frequency: 'daily', interval: 1, weekdays: null, start: '2026-12-07', end_kind: 'none', until: null, count: null }, { title: 'ריצה' });
    const first = mock.tasks.find((t) => t.occurrence_key === '2026-12-07');
    if (first) first.status = 'completed';
    const today = mock.tasks.find((t) => t.occurrence_key === '2026-12-08');
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto(`/tasks/${today?.id ?? ''}`);
    await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'המופע הזה וכל הבאים' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    expect(mock.tasks.filter((t) => !t.deleted_at).map((t) => t.occurrence_key)).toEqual(['2026-12-07']);
    expect(mock.rules[0]?.stopped_at).not.toBeNull();
  });
});
