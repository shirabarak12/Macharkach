import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addDays } from '../../shared/zoned';
import { expect, signInHome, test } from './fixtures';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const short = (day: string) => `${Number(day.slice(8))}.${Number(day.slice(5, 7))}`;
const main = (page: Page) => page.getByRole('main');
const list = (page: Page) => page.getByTestId('task-list').getByRole('listitem');
const save = (page: Page) => main(page).getByRole('button', { name: 'שמירה', exact: true }).click();
const newTask = async (page: Page, title: string, day?: string) => {
  await page.goto('/tasks/new');
  await main(page).getByLabel('שם המשימה').fill(title);
  if (day) await main(page).getByLabel('מתי', { exact: true }).fill(day);
  await main(page).getByRole('button', { name: 'עוד פרטים' }).click();
};
const repeats = (page: Page) => main(page).getByLabel('האם המשימה חוזרת?');
const choose = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();

test('stage 3 – a task with three subtasks, one of them completed', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await newTask(page, 'לארגן יום הולדת');
  const add = main(page).getByLabel('תת-משימה חדשה');
  await add.fill('להזמין עוגה');
  await add.press('Enter');
  await add.fill('לקנות מתנה');
  await main(page).getByRole('button', { name: 'הוספה' }).click();
  await add.fill('לשלוח הזמנות'); // typed without "הוספה": saved all the same
  await save(page);

  await expect(list(page)).toHaveCount(1);
  await expect(list(page)).toContainText('0 מתוך 3 תתי-משימות');
  await page.getByRole('link', { name: 'לארגן יום הולדת', exact: true }).click();
  await main(page).getByLabel('סימון כהושלמה: להזמין עוגה').click();
  await expect(main(page).getByText('1 מתוך 3 הושלמו')).toBeVisible();
  await main(page).getByRole('button', { name: 'שינוי שם: לקנות מתנה' }).click();
  await main(page).getByLabel('שם חדש: לקנות מתנה').fill('לקנות ספר');
  await main(page).getByLabel('שם חדש: לקנות מתנה').press('Enter');
  await main(page).getByRole('button', { name: 'מחיקה: לשלוח הזמנות' }).click();
  await expect(page.getByTestId('subtask-list').getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'ביטול' }).first().click();
  await expect(page.getByTestId('subtask-list').getByRole('listitem')).toHaveCount(3);
  await save(page);
  await expect(list(page)).toContainText('1 מתוך 3 תתי-משימות');

  // The name of a subtask finds its task.
  await page.getByRole('searchbox').fill('ספר');
  await expect(list(page)).toHaveCount(1);
  await expect(list(page)).toContainText('לארגן יום הולדת');
});

test('stage 3 – subtasks are marked and added right in the list and on home', async ({ page, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'לסדר ארון', scheduled_date: today(), subtasks: ['מגירות', 'מדפים'] });
  await signInHome(page, user);
  const item = page.getByTestId('today-list').getByRole('listitem').first();
  await item.getByRole('button', { name: '0 מתוך 2 תתי-משימות' }).click();
  await item.getByLabel('סימון כהושלמה: מגירות').click();
  await expect(item.getByRole('button', { name: '1 מתוך 2 תתי-משימות' })).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-home-panel.png` });

  await page.goto('/tasks');
  await list(page).getByRole('button', { name: '1 מתוך 2 תתי-משימות' }).click();
  const add = page.getByLabel('תת-משימה חדשה');
  await add.fill('לתרום בגדים');
  await add.press('Enter');
  await expect(page.getByRole('button', { name: '1 מתוך 3 תתי-משימות' })).toBeVisible();
  await expect(page).toHaveURL(/\/tasks$/);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations).toEqual([]);
  await page.getByRole('button', { name: '1 מתוך 3 תתי-משימות' }).click();
  await expect(add).toBeHidden();
});

test('stage 3 – leaving a task that was not saved asks first', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await page.goto('/tasks');
  await page.getByRole('link', { name: 'משימה חדשה' }).click();
  await main(page).getByRole('link', { name: 'חזרה למשימות' }).click(); // nothing written: no question
  await expect(page).toHaveURL(/\/tasks$/);

  await page.getByRole('link', { name: 'משימה חדשה' }).click();
  await main(page).getByLabel('שם המשימה').fill('כמעט נשכחה');
  await main(page).getByRole('link', { name: 'חזרה למשימות' }).click();
  const dialog = page.getByRole('dialog', { name: 'עוד לא שמרתם את המשימה' });
  await expect(dialog).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-unsaved.png` });
  await dialog.getByRole('button', { name: 'להמשיך לכתוב' }).click();
  await expect(main(page).getByLabel('שם המשימה')).toHaveValue('כמעט נשכחה');
  await page.goBack();
  await dialog.getByRole('button', { name: 'יציאה בלי לשמור' }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  expect(await data.tasks(user)).toHaveLength(0);

  await page.getByRole('link', { name: 'משימה חדשה' }).click();
  await main(page).getByLabel('שם המשימה').fill('נשמרה בזמן');
  await main(page).getByRole('link', { name: 'חזרה למשימות' }).click();
  await dialog.getByRole('button', { name: 'שמירת המשימה' }).click();
  await expect(list(page)).toContainText('נשמרה בזמן');
  await expect(dialog).toBeHidden();

  // Closing the tab: the browser asks.
  await list(page).getByRole('link').first().click();
  await main(page).getByLabel('שם המשימה').fill('שם אחר');
  const asked = page.waitForEvent('dialog');
  void page.reload().catch(() => undefined);
  const native = await asked;
  expect(native.type()).toBe('beforeunload');
  await native.accept();
});

test('stage 3 – a task cannot be added for a day that passed', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await newTask(page, 'אתמול', addDays(today(), -1));
  await save(page);
  await expect(page.getByText('אפשר לבחור תאריך מהיום והלאה')).toBeVisible();
  await main(page).getByLabel('מתי', { exact: true }).fill(today());
  const due = main(page).getByRole('group', { name: 'חייב להסתיים עד' }).getByLabel('תאריך');
  await due.fill(addDays(today(), -3));
  await save(page);
  await expect(page.getByText('אפשר לבחור תאריך מהיום והלאה')).toHaveCount(1);
  expect(await data.tasks(user)).toHaveLength(0);
  await due.fill(addDays(today(), 3));
  await save(page);
  await expect(list(page)).toHaveCount(1);

  // A task that is late can still be renamed and completed.
  await data.makeOverdue(user);
  await page.reload();
  await expect(list(page)).toContainText('באיחור');
  await list(page).getByRole('link').first().click();
  await main(page).getByLabel('שם המשימה').fill('באיחור קל');
  await save(page);
  await expect(list(page)).toContainText('באיחור קל');
});

test('stage 3 – a weekly task: change one time, then all the following ones', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  const first = addDays(today(), 1);
  const second = addDays(first, 7);
  await newTask(page, 'חוג ציור', first);
  await repeats(page).selectOption({ label: 'כל שבוע' });
  await expect(page.getByTestId('recurrence-preview')).toContainText('כל שבוע, ביום');
  await save(page);
  await expect(list(page)).toHaveCount(2);
  await expect(list(page).first()).toContainText(short(first));
  await expect(list(page).first()).toContainText('חוזרת');

  // Only this time: the second one moves a day later.
  await list(page).nth(1).getByRole('link').first().click();
  await main(page).getByLabel('מתי', { exact: true }).fill(addDays(second, 1));
  await save(page);
  await choose(page, 'רק הפעם הזאת');
  await expect(list(page).nth(1)).toContainText(short(addDays(second, 1)));
  await expect(list(page).first()).toContainText(short(first));

  // This one and all the following ones: a new name and an hour.
  await list(page).first().getByRole('link').first().click();
  await main(page).getByLabel('שם המשימה').fill('חוג פיסול');
  await main(page).getByLabel('שעה (לא חובה)').fill('18:00');
  await save(page);
  await choose(page, 'הפעם הזאת וכל הבאות');
  await expect(page.getByRole('link', { name: 'חוג פיסול' }).first()).toBeVisible();
  await expect(list(page).filter({ hasText: 'חוג ציור' })).toHaveCount(1); // changed on its own, so it stays
  await expect(list(page).filter({ hasText: 'חוג פיסול' }).first()).toContainText(`${short(first)} 18:00`);

  // Completing one leaves the rest open.
  await page.getByLabel('סימון כהושלמה: חוג פיסול').first().click();
  await expect(page.getByLabel('סימון כלא הושלמה: חוג פיסול')).toHaveCount(1);
  await expect(page.getByLabel('סימון כהושלמה: חוג ציור')).not.toBeChecked();
});

test('stage 3 – a monthly task on 31 January is in February too', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  const year = Number(today().slice(0, 4)) + 1;
  const feb = new Date(Date.UTC(year, 2, 0)).getUTCDate();
  await newTask(page, 'לשלם שכר דירה', `${year}-01-31`);
  await repeats(page).selectOption({ label: 'כל חודש' });
  await expect(page.getByTestId('recurrence-preview')).toContainText(`31.1.${year}, ${feb}.2.${year}, 31.3.${year}`);
  await expect(page.getByTestId('recurrence-preview')).toContainText('עוברת ליום האחרון של החודש');
  await save(page);
  await expect(list(page)).toHaveCount(2);
  await expect(list(page).nth(1)).toContainText(`${feb}.2`);
  // The February one still says that the series is of the 31st.
  await list(page).nth(1).getByRole('link').first().click();
  await expect(page.getByTestId('recurrence-preview')).toContainText('כל חודש ב-31');
});

test('stage 3 – end after a number of times, stop a series, delete all following', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await newTask(page, 'לקחת ויטמין');
  await repeats(page).selectOption({ label: 'כל יום' });
  await expect(main(page).getByLabel('מתי', { exact: true })).toHaveValue(today());
  await main(page).getByText('אחרי מספר פעמים').click();
  await save(page);
  await expect(page.getByText('יש להזין מספר פעמים')).toBeVisible();
  await main(page).getByLabel('כמה פעמים?').fill('2');
  await save(page);
  await expect(list(page)).toHaveCount(2);

  await list(page).first().getByRole('link').first().click();
  await repeats(page).selectOption({ label: 'לא חוזרת' });
  await save(page);
  await choose(page, 'הפסקת החזרה');
  await expect(list(page)).toHaveCount(1);
  await expect(list(page)).not.toContainText('חוזרת');

  await list(page).first().getByRole('link').first().click();
  await main(page).getByRole('button', { name: 'עוד פרטים' }).click();
  await repeats(page).selectOption({ label: 'כל יום' });
  await save(page);
  await expect(list(page)).toHaveCount(3);
  await list(page).nth(1).getByRole('link').first().click();
  await main(page).getByRole('button', { name: 'מחיקה', exact: true }).click();
  await choose(page, 'הפעם הזאת וכל הבאות');
  await expect(list(page)).toHaveCount(1);
});

test('stage 3 – a change of the series in another window is not overwritten', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await newTask(page, 'יומן');
  await repeats(page).selectOption({ label: 'כל יום' });
  await save(page);
  await list(page).first().getByRole('link').first().click();
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByLabel('שם המשימה').fill('יומן אישי');
  await save(other);
  await choose(other, 'הפעם הזאת וכל הבאות');
  await expect(list(other).first()).toContainText('יומן אישי');

  await main(page).getByLabel('שם המשימה').fill('יומן אחר');
  await save(page);
  await choose(page, 'הפעם הזאת וכל הבאות');
  await page.getByRole('button', { name: 'שמירת השינויים שלי בכל זאת' }).click();
  await expect(list(page).filter({ hasText: 'יומן אחר' })).toHaveCount(3);
});

for (const theme of ['light', 'dark'] as const) {
  test(`stage 3 – the new parts are accessible (${theme})`, async ({ page, data }) => {
    const user = await data.addUser();
    await page.emulateMedia({ colorScheme: theme });
    await signInHome(page, user);
    await page.evaluate(
      (t) => fetch('/api/profile', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preferences: { theme: t } }) }),
      theme,
    );
    const check = async (where: string) => {
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, where).toBeLessThanOrEqual(0);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${theme}-${where}.png`, fullPage: true });
    };
    await newTask(page, 'משימה עם הכול', addDays(today(), 1));
    for (const s of ['צעד ראשון', 'צעד שני']) {
      await main(page).getByLabel('תת-משימה חדשה').fill(s);
      await main(page).getByLabel('תת-משימה חדשה').press('Enter');
    }
    await repeats(page).selectOption({ label: 'כל שבוע' });
    await main(page).getByText('אחרי מספר פעמים').click();
    await main(page).getByLabel('כמה פעמים?').fill('5');
    await check('new');
    await save(page);
    await expect(list(page)).toHaveCount(2);
    await check('list');
    await list(page).first().getByRole('link').first().click();
    await main(page).getByLabel('סימון כהושלמה: צעד ראשון').click();
    await expect(main(page).getByText('1 מתוך 2 הושלמו')).toBeVisible();
    await check('edit');
    await main(page).getByLabel('שם המשימה').fill('שם אחר');
    await save(page);
    await expect(page.getByRole('dialog')).toBeVisible();
    await check('dialog');
  });
}
