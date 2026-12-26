import type { Page } from '@playwright/test';
import { expect, nav, signInHome as signIn, test, type TestUser } from './fixtures';

const tasksNav = (page: Page) => nav(page).getByRole('link', { name: 'משימות' });

test.describe('M2 – personal tasks and categories', () => {
  let user: TestUser;
  test.beforeEach(async ({ page, data }) => {
    // 10:00 Israel time, 8 Dec 2026
    await page.clock.setFixedTime(new Date('2030-12-08T08:00:00Z'));
    user = await data.addUser({ name: 'שירה' });
  });

  test('a task is saved with a title only; an empty title is refused', async ({ page, data }) => {
    await signIn(page, user);
    await tasksNav(page).click();
    await expect(page.getByText('אין עדיין משימות')).toBeVisible();
    await page.getByRole('link', { name: 'משימה חדשה' }).click();
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByText('יש להזין שם משימה')).toBeVisible();
    expect(await data.tasks(user)).toHaveLength(0);

    await page.getByLabel('שם המשימה').fill('לקנות חלב');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByTestId('task-list')).toContainText('לקנות חלב');
    expect((await data.tasks(user))[0]).toMatchObject({ title: 'לקנות חלב', due_date: null, scheduled_start: null });
  });

  test('changing the scheduled time keeps the due date', async ({ page, data }) => {
    const t = await data.addTask(user, { title: 'מצגת', due_date: '2030-12-20', scheduled_start: '2030-12-10T07:00:00.000Z', timezone: 'Asia/Jerusalem' });
    await signIn(page, user);
    await page.goto(`/tasks/${t.id}`);
    const when = page.getByLabel('מתי', { exact: true }).and(page.locator('input'));
    await expect(when).toHaveValue('2030-12-10');
    await when.fill('2030-12-12');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    expect((await data.tasks(user))[0]).toMatchObject({ due_date: '2030-12-20', scheduled_start: '2030-12-12T07:00:00+00:00' });
  });

  test('delete can be undone immediately and restored from the recycle bin without duplicates', async ({ page, data }) => {
    await data.addTask(user, { title: 'משימה למחיקה' });
    await signIn(page, user);
    await tasksNav(page).click();
    await page.getByRole('button', { name: 'מחיקה: משימה למחיקה' }).click();
    await expect(page.getByText('המשימה הועברה לסל המחזור.')).toBeVisible();
    await expect(page.getByTestId('task-list')).toHaveCount(0);
    await page.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(page.getByTestId('task-list')).toContainText('משימה למחיקה');

    await page.getByRole('button', { name: 'מחיקה: משימה למחיקה' }).click();
    await page.clock.setFixedTime(new Date()); // the days left are counted from the real deletion
    await page.getByRole('link', { name: /סל מחזור/ }).click();
    await expect(page.getByTestId('trash-list')).toContainText('משימה למחיקה');
    await expect(page.getByText(/יימחק לצמיתות בעוד 30 ימים/)).toBeVisible();
    await page.getByRole('button', { name: 'שחזור: משימה למחיקה' }).click();
    await expect(page.getByText('סל המחזור ריק.')).toBeVisible();
    expect(await data.tasks(user)).toHaveLength(1);
    expect((await data.tasks(user))[0]?.deleted_at).toBeNull();
  });

  test('search and filters combine and reset', async ({ page, data }) => {
    const health = await data.categoryId(user, 'בריאות וכושר');
    await data.addTask(user, { title: 'ריצה בפארק', category_id: health, due_date: '2030-12-08' });
    await data.addTask(user, { title: 'תור לרופא', description: 'להביא הפניה', category_id: health, due_date: '2030-12-01' });
    await data.addTask(user, { title: 'דוח לעבודה' });
    // Another user's task must never show up.
    const other = await data.addUser();
    await data.addTask(other, { title: 'ריצה של מישהו אחר' });

    await signIn(page, user);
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

  test('deleting a category asks first and moves its tasks to "כללי"', async ({ page, data }) => {
    const work = await data.categoryId(user, 'עבודה וקריירה');
    await data.addTask(user, { title: 'מייל ללקוח', category_id: work });
    await signIn(page, user);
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

    const general = await data.categoryId(user, 'כללי');
    expect(await data.tasks(user)).toHaveLength(1);
    expect((await data.tasks(user))[0]?.category_id).toBe(general);
  });

  test('a new category can be added and used on a task', async ({ page }) => {
    await signIn(page, user);
    await page.goto('/settings/categories');
    await page.getByLabel('שם', { exact: true }).fill('גינה');
    await page.getByText('ירוק בהיר').click();
    await page.getByRole('button', { name: 'הוספה' }).click();
    await expect(page.getByTestId('category-list')).toContainText('גינה');
    await page.goto('/tasks/new');
    await page.getByLabel('שם המשימה').fill('להשקות');
    await page.getByLabel('קטגוריה').selectOption({ label: 'גינה' });
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByTestId('task-list')).toContainText('גינה');
  });

  test('editing the same task in two windows is a conflict, not a silent overwrite', async ({ page, context, data }) => {
    const t = await data.addTask(user, { title: 'גרסה מקורית' });
    await signIn(page, user);
    const second = await context.newPage();
    await page.goto(`/tasks/${t.id}`);
    await second.goto(`/tasks/${t.id}`);
    await expect(second.getByLabel('שם המשימה')).toHaveValue('גרסה מקורית');

    await page.getByLabel('שם המשימה').fill('שינוי מחלון א');
    await page.getByRole('button', { name: 'שמירה' }).click();
    await expect(page).toHaveURL(/\/tasks$/);

    await second.getByLabel('שם המשימה').fill('שינוי מחלון ב');
    await second.getByRole('button', { name: 'שמירה' }).click();
    await expect(second.getByText(/המשימה השתנתה בחלון או במכשיר אחר/)).toBeVisible();
    expect((await data.tasks(user))[0]?.title).toBe('שינוי מחלון א');

    await second.getByRole('button', { name: 'טעינת הגרסה העדכנית' }).click();
    await expect(second.getByLabel('שם המשימה')).toHaveValue('שינוי מחלון א');
  });

  test("home shows today's tasks, an empty state, quick add and completion", async ({ page, data }) => {
    await data.addTask(user, { title: 'משימה של מחר', due_date: '2030-12-09' });
    await signIn(page, user);
    await expect(page.getByText('אין משימות להיום. אפשר להוסיף משימה למעלה.')).toBeVisible();
    await expect(page.getByText('משימה של מחר')).toHaveCount(0);

    await page.getByRole('button', { name: 'הוספה' }).click();
    await expect(page.getByText('יש להזין שם משימה')).toBeVisible();
    await page.getByLabel('משימה חדשה להיום').fill('לשלוח מסמכים');
    await page.getByRole('button', { name: 'הוספה' }).click();
    const today = page.getByTestId('today-list');
    await expect(today).toContainText('לשלוח מסמכים');
    expect((await data.tasks(user)).find((x) => x.title === 'לשלוח מסמכים')).toMatchObject({ scheduled_date: '2030-12-08', due_date: null });

    // The box changes only after the server confirms (no success before save).
    await today.getByRole('checkbox', { name: 'סימון כהושלמה: לשלוח מסמכים' }).click();
    await expect(page.getByText('כל הכבוד! המשימה סומנה כהושלמה.')).toBeVisible();
    await expect(page.getByTestId('progress')).toHaveText('המשימה של היום הושלמה');
    await expect(today.getByRole('checkbox', { name: 'סימון כלא הושלמה: לשלוח מסמכים' })).toBeChecked();
  });
});
