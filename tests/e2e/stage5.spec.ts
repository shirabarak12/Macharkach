import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addDays } from '../../shared/zoned';
import { expect, signInHome, test, type TestData, type TestUser } from './fixtures';

const TZ = 'Asia/Jerusalem';
const TEXT = 'מחר ב-10 רופא שיניים, לקנות מתנה לאמא, דחוף! וגם לקנות את החלב. אולי ללמוד גיטרה, ואני קצת עייפה';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name });
const cards = (page: Page) => page.getByTestId('suggestions').getByRole('listitem');
const toast = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();
const count = async (data: TestData, user: TestUser, table: 'tasks' | 'notes' | 'brain_dumps') =>
  Number((await data.one<{ n: number }>(`select count(*) as n from public.${table} where ${table === 'tasks' ? 'owner_id' : 'user_id'} = $1`, [user.id]))?.n);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
};
const wellBuilt = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations).toEqual([]);
  }
};
const write = async (page: Page, text: string) => {
  await page.goto('/brain-dump');
  await main(page).getByLabel('מה יש בראש?').fill(text);
};

test('stage 5 – a messy text becomes suggestions, and only the approved part is saved', async ({ page, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'לקנות חלב' });
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'מתחילים לכתוב' }).click();
  await main(page).getByLabel('מה יש בראש?').fill(TEXT);
  await shot(page, 'dump');
  await wellBuilt(page);
  await button(page, 'סידור לרשימה').click();

  await expect(page).toHaveURL(/\/brain-dump\/[0-9a-f-]{36}$/);
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).filter({ hasText: 'לטוס לירח' })).toHaveCount(0);
  const dentist = cards(page).filter({ hasText: 'תור לרופא שיניים' });
  const [, m, d] = addDays(today(), 1).split('-');
  await expect(dentist).toContainText(`${Number(d)}.${Number(m)} 10:00`);
  await expect(dentist).toContainText('בריאות וכושר');
  const milk = cards(page).filter({ hasText: 'לקנות חלב' });
  await expect(milk).toContainText('נראה שכבר יש משימה כזאת');
  await expect(milk.getByRole('checkbox')).not.toBeChecked();
  expect([await count(data, user, 'tasks'), await count(data, user, 'notes')]).toEqual([1, 0]);

  // Edit one, leave one out, approve the rest.
  await button(page, 'עריכה: תור לרופא שיניים').click();
  await dentist.getByLabel('שם המשימה').fill('רופא שיניים, להביא צילום');
  await shot(page, 'suggestions');
  await wellBuilt(page);
  await main(page).getByRole('checkbox', { name: 'לשמור: לקנות מתנה לאמא' }).uncheck();
  await button(page, 'אישור ושמירה (2)').click();
  await toast(page, 'נשמרו משימה אחת ופתק אחד.');
  expect((await data.tasks(user)).map((t) => t.title)).toEqual(['לקנות חלב', 'רופא שיניים, להביא צילום']);
  expect(await count(data, user, 'notes')).toBe(1);

  // What was left out is still a suggestion, also after a reload.
  await page.reload();
  await expect(main(page).getByRole('checkbox', { name: 'לשמור: לקנות מתנה לאמא' })).toBeVisible();
  await expect(main(page).getByRole('checkbox')).toHaveCount(2);

  // Deleting the history keeps what was approved.
  await main(page).getByRole('link', { name: 'חזרה ל״תעשה לי סדר״' }).click();
  await expect(main(page).getByLabel('מה יש בראש?')).toHaveValue('');
  await expect(page.getByTestId('dump-history')).toContainText('נשמרו 2 מתוך 4');
  await shot(page, 'history');
  await wellBuilt(page);
  await button(page, 'מחיקת כל ההיסטוריה').click();
  await page.getByRole('dialog').getByRole('button', { name: 'מחיקה' }).click();
  await expect(page.getByTestId('dump-history')).toBeHidden();
  expect([await count(data, user, 'brain_dumps'), await count(data, user, 'tasks'), await count(data, user, 'notes')]).toEqual([0, 2, 1]);
});

test('stage 5 – vague words get a question, and the answer brings a suggestion', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await write(page, 'צריך לטפל בדבר ההוא, הדבר ההוא מציק לי');
  await button(page, 'סידור לרשימה').click();
  await main(page).getByLabel('מה הכוונה ב״הדבר ההוא״?').fill('ספר לספרייה');
  await shot(page, 'question');
  await wellBuilt(page);
  await button(page, 'עדכון ההצעות').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('להחזיר ספר לספרייה');
  expect([await count(data, user, 'tasks'), await count(data, user, 'brain_dumps')]).toEqual([0, 1]);
});

test('stage 5 – a failure, a busy AI, a cancel or a reload never lose the text', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  const box = main(page).getByLabel('מה יש בראש?');
  await write(page, 'טקסט מקולקל');
  await button(page, 'סידור לרשימה').click();
  await expect(main(page).getByRole('alert')).toContainText('הפעם ה-AI לא הצליח');
  await expect(box).toHaveValue('טקסט מקולקל');

  await write(page, 'יום עמוס');
  await button(page, 'סידור לרשימה').click();
  await expect(main(page).getByRole('alert')).toContainText('יש כרגע הרבה בקשות');

  // The monthly cap is shared by everyone, so here only the server's answer is imitated.
  await page.route('**/api/ai/extract', (r) => r.fulfill({ status: 429, json: { code: 'ai_budget' } }));
  await write(page, 'נגמר התקציב');
  await button(page, 'סידור לרשימה').click();
  await expect(main(page).getByRole('alert')).toBeVisible();
  await expect(box).toHaveValue('נגמר התקציב');
  await page.unroute('**/api/ai/extract');

  await write(page, 'לאט לאט');
  await button(page, 'סידור לרשימה').click();
  await button(page, 'ביטול').click();
  await expect(button(page, 'סידור לרשימה')).toBeVisible();
  await page.reload();
  await expect(box).toHaveValue('לאט לאט');
  expect(await count(data, user, 'brain_dumps')).toBe(0);

  await write(page, 'סתם מילים');
  await button(page, 'סידור לרשימה').click();
  await expect(main(page)).toContainText('לא נמצאו בטקסט משימות');
});

test('stage 5 – with AI off nothing is sent, and tasks and notes still work', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await page.goto('/settings');
  await main(page).getByRole('link', { name: 'AI', exact: true }).click();
  await main(page).getByLabel('לקבל הצעות מה-AI').uncheck();
  await expect.poll(async () => (await data.one<{ on: boolean }>('select ai_enabled as on from public.preferences where user_id = $1', [user.id]))?.on).toBe(false);
  await wellBuilt(page);

  let asked = 0;
  await page.route('**/api/ai/extract', (r) => {
    asked += 1;
    return r.continue();
  });
  await write(page, 'לקנות חלב');
  await expect(main(page)).toContainText('ה-AI כבוי');
  await expect(button(page, 'סידור לרשימה')).toHaveCount(0);
  await button(page, 'שמירה כפתק').click();
  await toast(page, 'הטקסט נשמר בפתקים.');
  expect(await count(data, user, 'notes')).toBe(1);
  const refused = await page.evaluate(() =>
    fetch('/api/ai/extract', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ body: 'א', answers: [], replaces: null }) }).then((r) => r.json()),
  );
  expect(refused).toEqual({ code: 'ai_off' });
  expect(asked).toBe(1);

  await page.goto('/tasks/new');
  await main(page).getByLabel('שם המשימה').fill('משימה בלי AI');
  await button(page, 'שמירה').click();
  await expect(main(page).getByRole('link', { name: 'משימה בלי AI', exact: true })).toBeVisible();
});

test('stage 5 – notes: write, search, edit, delete, restore, and turn into a task', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'הפתקים שלי' }).click();
  const list = page.getByTestId('notes');
  for (const text of ['ללמוד גיטרה\nלבדוק מחירים', 'רעיון למתנה']) {
    await main(page).getByLabel('פתק חדש').fill(text);
    await button(page, 'שמירת הפתק').click();
    await expect(list).toContainText(text.split('\n')[0] ?? '');
    await expect(main(page).getByLabel('פתק חדש')).toHaveValue('');
  }
  await main(page).getByLabel('חיפוש בפתקים').fill('מחירים');
  await button(page, 'חיפוש').click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await main(page).getByLabel('חיפוש בפתקים').fill('');
  await expect(list.getByRole('listitem')).toHaveCount(2);

  await button(page, 'עריכה: רעיון למתנה').click();
  await main(page).getByLabel('עריכת הפתק').fill('רעיון למתנה: ספר');
  await page.getByRole('link', { name: 'ל״תעשה לי סדר״' }).click();
  await expect(page.getByRole('dialog', { name: 'עוד לא שמרתם את הפתק' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'שמירת הפתק' }).click();
  await expect(list).toContainText('רעיון למתנה: ספר');

  await button(page, 'מחיקה: רעיון למתנה: ספר').click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await main(page).getByRole('link', { name: 'פתקים שנמחקו' }).click();
  await wellBuilt(page);
  await button(page, 'שחזור: רעיון למתנה: ספר').click();
  await main(page).getByRole('link', { name: 'חזרה לפתקים' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);

  await button(page, /להפוך למשימה: ללמוד גיטרה/).click();
  await expect(main(page).getByLabel('שם המשימה')).toHaveValue('ללמוד גיטרה');
  await shot(page, 'notes');
  await wellBuilt(page);
  expect(await count(data, user, 'tasks')).toBe(0);
  await button(page, 'הוספה למשימות').click();
  await toast(page, 'הפתק הפך למשימה.');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  const task = await data.one<{ title: string; description: string }>('select title, description from public.tasks where owner_id = $1', [user.id]);
  expect(task).toEqual({ title: 'ללמוד גיטרה', description: 'ללמוד גיטרה\nלבדוק מחירים' });
});

test('stage 5 – the key never reaches the browser', async ({ page, data }) => {
  const user = await data.addUser();
  const bodies: Promise<string>[] = [];
  // Only finished answers: the text of one that was cut off by leaving the page never arrives.
  page.on('requestfinished', (r) => bodies.push(r.response().then((x) => x?.text() ?? '').catch(() => '')));
  await signInHome(page, user);
  await page.waitForLoadState('networkidle');
  await write(page, TEXT);
  await button(page, 'סידור לרשימה').click();
  await expect(cards(page)).toHaveCount(4);
  const texts = await Promise.all(bodies);
  expect(texts.some((t) => t.includes('תור לרופא שיניים'))).toBe(true); // the answers were really read
  expect(texts.filter((t) => t.includes('fake-key-for-tests-only'))).toEqual([]);
});
