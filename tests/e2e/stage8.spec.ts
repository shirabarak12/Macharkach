import type { Browser, Page } from '@playwright/test';
import { expect, nav, signIn, signInHome, test, type TestData, type TestUser } from './fixtures';
import { button, inDays, main, shot, toast, wellBuilt } from './helpers';

const box = (page: Page, title: string) => main(page).getByRole('checkbox', { name: new RegExp(`: ${title}$`) });
const listItem = (page: Page, title: string) => main(page).getByRole('listitem').filter({ hasText: title });

/** Another person in another browser. */
async function person(browser: Browser, user: TestUser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInHome(page, user);
  return page;
}
async function createGroup(page: Page, name: string) {
  await nav(page).getByRole('link', { name: 'קבוצות' }).click();
  await page.getByLabel('שם הקבוצה').fill(name);
  await button(page, 'יצירת קבוצה').click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}
async function inviteTo(page: Page): Promise<string> {
  await button(page, 'יצירת קישור הזמנה').click();
  return page.getByLabel('הקישור להזמנה').inputValue();
}
async function add(page: Page, title: string) {
  await page.getByLabel(/^משימה חדשה ב/).first().fill(title);
  await button(page, 'הוספה').first().click();
  await expect(box(page, title)).toBeVisible();
}
/** Dana and Noam in one group, both looking at it. */
async function pair(page: Page, browser: Browser, data: TestData) {
  const dana = await data.addUser({ name: 'דנה' });
  const noam = await data.addUser({ name: 'נועם' });
  await signInHome(page, dana);
  await createGroup(page, 'הבית שלנו');
  const link = await inviteTo(page);
  const other = await person(browser, noam);
  await other.goto(link);
  await button(other, 'הצטרפות לקבוצה').click();
  await expect(other.getByRole('heading', { level: 1, name: 'הבית שלנו' })).toBeVisible();
  return { dana, noam, other, link };
}

test('stage 8 – invite, assign, accept, plan and complete, with both screens up to date', async ({ page, browser, data }) => {
  const { other, noam } = await pair(page, browser, data);
  await expect(page.getByTestId('people')).toHaveText('דנה (אני), נועם'); // joined, without a reload
  await toast(page, 'הצטרפות חדשה לקבוצה ״הבית שלנו״: נועם');
  await add(page, 'לקנות חלב');
  await expect(box(other, 'לקנות חלב')).toBeVisible();
  await shot(page, 'stage8-group');
  await wellBuilt(page);

  await button(page, 'עריכה והקצאה: לקנות חלב').click();
  await page.getByLabel('אחראי').selectOption({ label: 'נועם' });
  await page.getByLabel('חייב להסתיים עד').fill(inDays(2));
  await shot(page, 'stage8-edit');
  await wellBuilt(page);
  await button(page, 'שמירה').first().click();
  await toast(page, 'הבקשה נשלחה לאישור');
  await expect(listItem(page, 'לקנות חלב')).toContainText('מחכה לתשובה של נועם');

  await toast(other, 'דנה: אפשר לקחת את ״לקנות חלב״?');
  await other.goto('/');
  const card = other.getByTestId('shared');
  await expect(card).toContainText('הבית שלנו · בקשה של דנה');
  await shot(other, 'stage8-home');
  await wellBuilt(other);
  expect((await data.tasks(noam)).length).toBe(0);
  await card.getByRole('button', { name: 'אישור: לקנות חלב' }).click();
  await expect(listItem(page, 'לקנות חלב')).toContainText('אצל נועם');

  // Only now it can be planned, and the planning stays private.
  await card.getByRole('link', { name: 'לקנות חלב' }).click();
  await expect(other.getByLabel('שם המשימה')).not.toBeEditable();
  await other.getByLabel('מתי', { exact: true }).fill(inDays(0));
  await button(other, 'שמירה').click();
  await expect(other.getByTestId('today-list')).toContainText('לקנות חלב');
  await shot(other, 'stage8-today');
  await other.getByTestId('today-list').getByRole('checkbox').click();
  await toast(page, '״לקנות חלב״ הושלמה על ידי נועם');
  await expect(main(page).getByText('הושלמו (1)')).toBeVisible();

  await nav(page).getByRole('link', { name: /קבוצות.*2 עדכונים חדשים/ }).click();
  await main(page).getByRole('link', { name: /עדכונים/ }).click();
  await expect(page.getByTestId('updates').getByRole('listitem')).toHaveText([/חדש.*הושלמה על ידי נועם/, /הצטרפות חדשה.*נועם/]);
  await expect(nav(page).getByRole('link', { name: 'קבוצות', exact: true })).toBeVisible();
  await shot(page, 'stage8-updates');
  await wellBuilt(page);
  await other.context().close();
});

test('stage 8 – declining, taking a task without approval, and giving it back', async ({ page, browser, data }) => {
  const { other, dana } = await pair(page, browser, data);
  await add(page, 'לשטוף כלים');
  await button(page, 'עריכה והקצאה: לשטוף כלים').click();
  await page.getByLabel('אחראי').selectOption({ label: 'נועם' });
  await button(page, 'שמירה').first().click();
  await button(other, 'לא הפעם: לשטוף כלים').click();
  await expect(listItem(page, 'לשטוף כלים')).toContainText('בלי אחראי');
  await toast(page, 'חזרה לרשימה בלי אחראי');
  await button(page, 'לקיחת המשימה: לשטוף כלים').click();
  await expect(listItem(other, 'לשטוף כלים')).toContainText('אצל דנה');
  expect((await data.tasks(dana)).map((t) => t.title)).toEqual(['לשטוף כלים']);

  await page.goto('/tasks');
  await button(page, 'מחיקה: לשטוף כלים').click();
  await toast(page, 'המשימה חזרה לקבוצה, בלי אחראי.');
  await expect(listItem(other, 'לשטוף כלים')).toContainText('בלי אחראי');
  await page.getByRole('button', { name: 'ביטול' }).click();
  await expect(listItem(other, 'לשטוף כלים')).toContainText('אצל דנה');
  await other.context().close();
});

test('stage 8 – leaving ends the access, and the old link does not lead back', async ({ page, browser, data }) => {
  const { other, link } = await pair(page, browser, data);
  await add(other, 'להוציא זבל');
  await button(other, 'לקיחת המשימה: להוציא זבל').click();
  await expect(listItem(page, 'להוציא זבל')).toContainText('אצל נועם');
  const address = other.url();
  await button(other, 'עזיבת הקבוצה').click();
  await expect(other.getByRole('dialog')).toContainText('יעברו אוטומטית אל דנה');
  await shot(other, 'stage8-leave');
  await other.getByRole('dialog').getByRole('button', { name: 'עזיבת הקבוצה' }).click();
  await expect(main(other).getByText('אין עדיין קבוצות.')).toBeVisible();
  await expect(listItem(page, 'להוציא זבל')).toContainText('אצלי');
  await expect(page.getByTestId('people')).toHaveText('דנה (אני)');
  await toast(page, 'נועם כבר לא בקבוצה');
  await other.goto(address);
  await expect(main(other).getByText('הקבוצה לא נמצאה.')).toBeVisible();
  await other.goto('/');
  await other.goto(link);
  await expect(main(other).getByText('הקישור כבר לא פעיל.')).toBeVisible();
  await wellBuilt(other);

  const group = page.url();
  await page.goto('/updates');
  await expect(page.getByTestId('updates')).toContainText('נועם כבר לא בקבוצה ״הבית שלנו״. משימה פתוחה אחת עברה אליך');
  await shot(page, 'stage8-left');
  await page.goto('/tasks');
  await expect(main(page)).toContainText('להוציא זבל');
  await page.goto(group);
  await button(page, 'עזיבת הקבוצה').click();
  await expect(page.getByRole('dialog')).toContainText('המשימות שלה יימחקו');
  await page.getByRole('dialog').getByRole('button', { name: 'עזיבה וסגירת הקבוצה' }).click();
  await expect(main(page).getByText('אין עדיין קבוצות.')).toBeVisible();
  await other.context().close();
});

test('stage 8 – a third person gets nothing, also from the server directly', async ({ page, browser, data }) => {
  const { other } = await pair(page, browser, data);
  await add(page, 'סוד משפחתי');
  const stranger = await person(browser, await data.addUser({ name: 'זר' }));
  const id = page.url().split('/').at(-1) ?? '';
  const group = await page.evaluate(async (g) => (await fetch(`/api/groups/${g}`)).json() as Promise<{ tasks: Array<{ id: string; version: number }> }>, id);
  const task = group.tasks[0] as { id: string; version: number };
  const statuses = await stranger.evaluate(
    async ({ id, task }) => {
      const send = (path: string, body: object) => fetch(`/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const all = await Promise.all([
        fetch(`/api/groups/${id}`),
        send(`/groups/${id}/invites`, {}),
        send(`/groups/${id}/leave`, {}),
        send(`/shared/${task.id}/complete`, { done: true, version: task.version }),
        send(`/shared/${task.id}/delete`, { version: task.version }),
      ]);
      const lists = await Promise.all(['/groups', '/shared/mine', '/updates'].map(async (p) => (await fetch(`/api${p}`)).text()));
      return { codes: all.map((r) => r.status), lists };
    },
    { id, task },
  );
  expect(statuses).toEqual({ codes: [404, 404, 404, 404, 404], lists: ['[]', '[]', '[]'] });
  await Promise.all([stranger.context().close(), other.context().close()]);
});

test('stage 8 – an invitation waits until the invited person signs in', async ({ page, browser, data }) => {
  await signInHome(page, await data.addUser({ name: 'דנה' }));
  await createGroup(page, 'טיול');
  const link = await inviteTo(page);
  const noam = await data.addUser({ name: 'נועם' });
  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await expect(other).toHaveURL(/\/auth$/);
  await signIn(other, noam);
  await expect(other.getByRole('heading', { name: 'טיול' })).toBeVisible();
  await shot(other, 'stage8-join');
  await wellBuilt(other);
  await button(other, 'הצטרפות לקבוצה').click();
  await expect(other.getByTestId('people')).toHaveText('דנה, נועם (אני)');
  await nav(other).getByRole('link', { name: 'בית' }).click();
  await expect(other).toHaveURL('/');
  await other.context().close();
});

test('stage 8 – lists, deleting with undo, and a change by two people at once', async ({ page, browser, data }) => {
  const { other } = await pair(page, browser, data);
  await main(page).getByText('שמות ורשימות').click();
  await page.getByLabel('רשימה חדשה').fill('קניות');
  await button(page, 'הוספת רשימה').click();
  await expect(other.getByRole('heading', { name: 'קניות' })).toBeVisible();
  await add(page, 'לחם');
  await button(page, 'עריכה והקצאה: לחם').click();
  await page.getByLabel('שם המשימה').fill('לחם מלא');
  await box(other, 'לחם').click();
  await expect(main(other).getByText('הושלמו (1)')).toBeVisible();
  await button(page, 'שמירה').first().click();
  await expect(page.getByRole('alert')).toContainText('מישהו מהקבוצה שינה את המשימה');
  await button(page, 'טעינת הגרסה העדכנית').click();
  await page.getByLabel('רשימה', { exact: true }).selectOption({ label: 'קניות' });
  // Leaving with a change that was not saved asks first.
  await nav(page).getByRole('link', { name: 'בית' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'שמירת המשימה' }).click();
  await toast(page, 'המשימה נשמרה.');
  const second = page.getByRole('region', { name: 'רשימה: קניות' });
  await second.getByText('הושלמו (1)').click();
  await second.getByRole('button', { name: 'מחיקה: לחם' }).click();
  await expect(main(other).getByText('הושלמו (1)')).toHaveCount(0);
  await page.getByRole('status').getByRole('button', { name: 'ביטול' }).click();
  await expect(second.getByText('הושלמו (1)')).toBeVisible();
  await expect(main(other).getByText('הושלמו (1)')).toBeVisible();
  await other.context().close();
});
