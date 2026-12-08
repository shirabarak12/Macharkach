import { expect, test, type Page } from '@playwright/test';
import { MockSupabase, type MockUser } from './mock-supabase';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth');
  await page.getByLabel('אימייל').fill(email);
  await page.getByLabel('סיסמה').fill(password);
  await page.getByRole('button', { name: 'התחברות', exact: true }).last().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');
}

const tasksNav = (page: Page) =>
  page.getByRole('navigation', { name: 'ניווט ראשי' }).filter({ visible: true }).getByRole('link', { name: 'משימות' });

test.describe('M2 – personal tasks and categories', () => {
  let mock: MockSupabase;
  let user: MockUser;
  test.beforeEach(async ({ page }) => {
    // 10:00 Israel time, 8 Dec 2026
    await page.clock.setFixedTime(new Date('2026-12-08T08:00:00Z'));
    mock = new MockSupabase();
    await mock.install(page);
    user = mock.addUser({ email: 'a@example.com', password: 'pass-1234', displayName: 'שירה' });
  });

  test('a task is saved with a title only; an empty title is refused', async ({ page }) => {
    await signIn(page, 'a@example.com', 'pass-1234');
    await tasksNav(page).click();
    await expect(page.getByText('אין עדיין משימות')).toBeVisible();
    await page.getByRole('link', { name: 'משימה חדשה' }).click();
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByText('יש להזין שם משימה')).toBeVisible();
    expect(mock.tasks).toHaveLength(0);

    await page.getByLabel('שם המשימה').fill('לקנות חלב');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByTestId('task-list')).toContainText('לקנות חלב');
    expect(mock.tasks[0]).toMatchObject({ title: 'לקנות חלב', due_date: null, scheduled_start: null });
  });

  test('changing the scheduled time keeps the due date', async ({ page }) => {
    const t = mock.addTask(user, { title: 'מצגת', due_date: '2026-12-20', scheduled_start: '2026-12-10T07:00:00.000Z', timezone: 'Asia/Jerusalem' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto(`/tasks/${t.id}`);
    const sched = page.getByRole('group', { name: 'מועד ביצוע (מתי לעשות)' });
    await expect(sched.getByLabel('תאריך')).toHaveValue('2026-12-10');
    await sched.getByLabel('תאריך').fill('2026-12-12');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    expect(mock.tasks[0]).toMatchObject({ due_date: '2026-12-20', scheduled_start: '2026-12-12T07:00:00.000Z' });
  });

  test('delete can be undone immediately and restored from the recycle bin without duplicates', async ({ page }) => {
    mock.addTask(user, { title: 'משימה למחיקה' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await tasksNav(page).click();
    await page.getByRole('button', { name: 'מחיקה: משימה למחיקה' }).click();
    await expect(page.getByText('המשימה הועברה לסל המחזור.')).toBeVisible();
    await expect(page.getByTestId('task-list')).toHaveCount(0);
    await page.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(page.getByTestId('task-list')).toContainText('משימה למחיקה');

    await page.getByRole('button', { name: 'מחיקה: משימה למחיקה' }).click();
    await page.getByRole('link', { name: /סל מחזור/ }).click();
    await expect(page.getByTestId('trash-list')).toContainText('משימה למחיקה');
    await expect(page.getByText(/יימחק לצמיתות בעוד 30 ימים/)).toBeVisible();
    await page.getByRole('button', { name: 'שחזור: משימה למחיקה' }).click();
    await expect(page.getByText('סל המחזור ריק.')).toBeVisible();
    expect(mock.tasks).toHaveLength(1);
    expect(mock.tasks[0]?.deleted_at).toBeNull();
  });

  test('search and filters combine and reset', async ({ page }) => {
    const health = mock.categories.find((c) => c.user_id === user.id && c.name === 'בריאות וכושר');
    mock.addTask(user, { title: 'ריצה בפארק', category_id: health?.id ?? null, due_date: '2026-12-08' });
    mock.addTask(user, { title: 'תור לרופא', description: 'להביא הפניה', category_id: health?.id ?? null, due_date: '2026-12-01' });
    mock.addTask(user, { title: 'דוח לעבודה' });
    // Another user's task must never show up.
    const other = mock.addUser({ email: 'b@example.com', password: 'x-12345678' });
    mock.addTask(other, { title: 'ריצה של מישהו אחר' });

    await signIn(page, 'a@example.com', 'pass-1234');
    await tasksNav(page).click();
    const list = page.getByTestId('task-list');
    await expect(list.getByRole('listitem')).toHaveCount(3);

    await page.getByLabel('חיפוש לפי שם או תיאור').fill('הפניה');
    await page.getByRole('button', { name: 'חיפוש', exact: true }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('תור לרופא');

    await page.getByRole('button', { name: 'איפוס סינון' }).click();
    await page.getByLabel('קטגוריה').selectOption({ label: 'בריאות וכושר' });
    await page.getByLabel('תאריך').selectOption({ label: 'באיחור' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('תור לרופא');
    await expect(list).toContainText('באיחור');

    await page.getByRole('button', { name: 'איפוס סינון' }).click();
    await page.getByLabel('חיפוש לפי שם או תיאור').fill('ריצה');
    await page.getByRole('button', { name: 'חיפוש', exact: true }).click();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(page.getByText('ריצה של מישהו אחר')).toHaveCount(0);
  });

  test('deleting a category asks first and moves its tasks to "כללי"', async ({ page }) => {
    const work = mock.categories.find((c) => c.user_id === user.id && c.name === 'עבודה וקריירה');
    mock.addTask(user, { title: 'מייל ללקוח', category_id: work?.id ?? null });
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/settings');
    await page.getByRole('link', { name: 'קטגוריות' }).click();
    await expect(page.getByTestId('category-list').getByRole('listitem')).toHaveCount(12);
    await expect(page.getByRole('button', { name: 'מחיקה: כללי' })).toHaveCount(0);

    await page.getByRole('button', { name: 'מחיקה: עבודה וקריירה' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('המשימות לא יימחקו');
    await dialog.getByRole('button', { name: 'מחיקה' }).click();
    await expect(page.getByText('הקטגוריה נמחקה. 1 משימות עברו ל"כללי".')).toBeVisible();
    await expect(page.getByTestId('category-list').getByRole('listitem')).toHaveCount(11);

    const general = mock.categories.find((c) => c.user_id === user.id && c.is_default_general);
    expect(mock.tasks).toHaveLength(1);
    expect(mock.tasks[0]?.category_id).toBe(general?.id);
  });

  test('a new category can be added and used on a task', async ({ page }) => {
    await signIn(page, 'a@example.com', 'pass-1234');
    await page.goto('/settings/categories');
    await page.getByLabel('שם', { exact: true }).fill('גינה');
    await page.getByText('ירוק').first().click();
    await page.getByRole('button', { name: 'הוספה' }).click();
    await expect(page.getByTestId('category-list')).toContainText('גינה');
    await page.goto('/tasks/new');
    await page.getByLabel('שם המשימה').fill('להשקות');
    await page.getByLabel('קטגוריה').selectOption({ label: 'גינה' });
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByTestId('task-list')).toContainText('גינה');
  });

  test('editing the same task in two windows is a conflict, not a silent overwrite', async ({ page, context }) => {
    const t = mock.addTask(user, { title: 'גרסה מקורית' });
    await signIn(page, 'a@example.com', 'pass-1234');
    const second = await context.newPage();
    await mock.install(second);
    await page.goto(`/tasks/${t.id}`);
    await second.goto(`/tasks/${t.id}`);
    await expect(second.getByLabel('שם המשימה')).toHaveValue('גרסה מקורית');

    await page.getByLabel('שם המשימה').fill('שינוי מחלון א');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);

    await second.getByLabel('שם המשימה').fill('שינוי מחלון ב');
    await second.getByRole('button', { name: 'שמירה' }).click();
    await expect(second.getByText(/המשימה השתנתה בחלון או במכשיר אחר/)).toBeVisible();
    expect(mock.tasks[0]?.title).toBe('שינוי מחלון א');

    await second.getByRole('button', { name: 'טעינת הגרסה העדכנית' }).click();
    await expect(second.getByLabel('שם המשימה')).toHaveValue('שינוי מחלון א');
  });

  test("home shows today's tasks, an empty state, quick add and completion", async ({ page }) => {
    mock.addTask(user, { title: 'משימה של מחר', due_date: '2026-12-09' });
    await signIn(page, 'a@example.com', 'pass-1234');
    await expect(page.getByText('אין משימות להיום. אפשר להוסיף משימה למעלה.')).toBeVisible();
    await expect(page.getByText('משימה של מחר')).toHaveCount(0);

    await page.getByRole('button', { name: 'הוספה' }).click();
    await expect(page.getByText('יש להזין שם משימה')).toBeVisible();
    await page.getByLabel('משימה חדשה להיום').fill('לשלוח מסמכים');
    await page.getByRole('button', { name: 'הוספה' }).click();
    const today = page.getByTestId('today-list');
    await expect(today).toContainText('לשלוח מסמכים');
    expect(mock.tasks.find((x) => x.title === 'לשלוח מסמכים')?.due_date).toBe('2026-12-08');

    // The box changes only after the server confirms (no success before save).
    await today.getByRole('checkbox', { name: 'סימון כהושלמה: לשלוח מסמכים' }).click();
    await expect(page.getByText('כל הכבוד! המשימה סומנה כהושלמה.')).toBeVisible();
    await expect(today.getByRole('checkbox', { name: 'סימון כלא הושלמה: לשלוח מסמכים' })).toBeChecked();
  });
});
