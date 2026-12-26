import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { dayOfWeek } from '../../shared/recurrence';
import { addDays, zonedToUtcIso } from '../../shared/zoned';
import { expect, nav, signInHome, test } from './fixtures';

const TZ = 'Asia/Jerusalem';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const main = (page: Page) => page.getByRole('main');
const cal = (page: Page) => page.getByTestId('calendar');
const item = (page: Page, title: string) => cal(page).locator('.cal-item').filter({ hasText: title });
const save = (page: Page) => main(page).getByRole('button', { name: 'שמירה', exact: true }).click();
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
};
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const accessible = async (page: Page) => {
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations).toEqual([]);
  }
};
/** Drags an item by whole hours down the day, or onto another item of the page. */
const drag = async (page: Page, title: string, px: number) => {
  await item(page, title).scrollIntoViewIfNeeded();
  const box = await item(page, title).boundingBox();
  if (!box) throw new Error('not visible');
  const [x, y] = [box.x + box.width / 2, box.y + 6];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + px / 2, { steps: 5 });
  await page.mouse.move(x, y + px, { steps: 5 });
  await page.mouse.up();
};

test('stage 4 – an event is created, and a task is dragged to another hour without changing its deadline', async ({ page, data }) => {
  const user = await data.addUser();
  const day = addDays(today(), 1);
  const due = zonedToUtcIso(addDays(day, 3), '12:00', TZ);
  await data.addTask(user, { title: 'לכתוב סיכום', scheduled_start: zonedToUtcIso(day, '08:00', TZ), due_at: due });
  await signInHome(page, user);
  await nav(page).getByRole('link', { name: 'יומן' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'יומן' })).toBeVisible();

  await page.goto(`/calendar?view=day&day=${day}`);
  await main(page).getByRole('link', { name: 'אירוע חדש' }).click();
  await main(page).getByLabel('שם האירוע').fill('פגישה עם רונית');
  await main(page).getByLabel('שעת התחלה').fill('10:00');
  await expect(main(page).getByLabel('שעת סיום')).toHaveValue('11:00');
  await main(page).getByLabel('קטגוריה').selectOption({ label: 'עבודה וקריירה' });
  await save(page);
  await expect(page).toHaveURL(new RegExp(`view=day&day=${day}`));
  await expect(item(page, 'פגישה עם רונית')).toContainText('10:00');

  // Two hours down land on the meeting: it moves, and says so.
  const hour = ((await item(page, 'פגישה עם רונית').boundingBox())?.height ?? 0) + 1;
  await drag(page, 'לכתוב סיכום', hour * 2);
  await expect(page.getByRole('status').filter({ hasText: 'באותה שעה יש גם: פגישה עם רונית (10:00–11:00)' })).toBeVisible();
  await expect(item(page, 'לכתוב סיכום')).toContainText('10:00');
  await expect(page.getByTestId('clashes')).toContainText('פגישה עם רונית (10:00–11:00)');
  await shot(page, 'day');
  const row = await data.one<{ at: Date; due: Date }>('select scheduled_start as at, due_at as due from public.tasks where owner_id = $1', [user.id]);
  expect(new Date(row?.at ?? 0).toISOString()).toBe(zonedToUtcIso(day, '10:00', TZ));
  expect(new Date(row?.due ?? 0).toISOString()).toBe(due);

  await page.getByRole('button', { name: 'ביטול' }).click();
  await expect(item(page, 'לכתוב סיכום')).toContainText('08:00');
  await expect(page.getByTestId('clashes')).toBeHidden();
});

test('stage 4 – two things at the same hour: a warning while choosing, and saving is still possible', async ({ page, data }) => {
  const user = await data.addUser();
  const day = addDays(today(), 1);
  await data.addTask(user, { title: 'שיעור נגינה', scheduled_start: zonedToUtcIso(day, '16:00', TZ), scheduled_end: zonedToUtcIso(day, '17:00', TZ), duration_minutes: 60 });
  await signInHome(page, user);
  await page.goto(`/calendar/new?day=${day}&time=16:30`);
  await main(page).getByLabel('שם האירוע').fill('קפה');
  await expect(main(page).getByText('באותה שעה יש גם: שיעור נגינה (16:00–17:00).')).toBeVisible();
  await main(page).getByLabel('שעת התחלה').fill('17:00');
  await expect(main(page).getByText('באותה שעה יש גם')).toBeHidden();
  await main(page).getByLabel('שעת התחלה').fill('16:30');
  await fits(page);
  await shot(page, 'event');
  await accessible(page);
  await save(page);
  await page.goto(`/calendar?view=day&day=${day}`);
  await expect(page.getByTestId('clashes').getByRole('listitem')).toHaveCount(1);

  // The task screen warns too, and returns to the calendar.
  await page.getByTestId('clashes').getByRole('link', { name: /שיעור נגינה/ }).click();
  await expect(main(page).getByText('באותה שעה יש גם: קפה (16:30–17:30).')).toBeVisible();
  await main(page).getByRole('link', { name: 'חזרה ליומן' }).click();
  await expect(page).toHaveURL(new RegExp(`view=day&day=${day}`));
});

test('stage 4 – available hours with a break', async ({ page, data }) => {
  const user = await data.addUser();
  const day = addDays(today(), 1);
  const names = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  await signInHome(page, user);
  await page.goto('/calendar');
  await main(page).getByRole('link', { name: 'בחירת שעות והפסקות' }).click();
  const box = main(page).getByRole('group', { name: `יום ${names[dayOfWeek(day)] ?? ''}` });
  await box.getByRole('checkbox').check();
  await box.getByRole('button', { name: 'הפסקה או זמן אישי' }).click();
  const pause = box.getByRole('group', { name: 'הפסקה 1' });
  await pause.getByLabel('עד שעה').fill('12:00');
  await save(page);
  await expect(box.getByRole('alert')).toContainText('שעת הסיום');
  await pause.getByLabel('עד שעה').fill('14:00');
  await fits(page);
  await shot(page, 'hours');
  await accessible(page);
  await save(page);
  await expect(page).toHaveURL(/\/settings$/);

  await page.goto(`/calendar/new?day=${day}&time=13:30`);
  await expect(main(page).getByText('זה בזמן ההפסקה.')).toBeVisible();
  await main(page).getByLabel('שעת התחלה').fill('20:00');
  await expect(main(page).getByText('זה מחוץ לשעות הזמינות.')).toBeVisible();
  await main(page).getByLabel('שעת התחלה').fill('10:00');
  await expect(main(page).getByText('זה מחוץ לשעות הזמינות.')).toBeHidden();
  await page.goto('/calendar');
  await expect(cal(page)).toBeVisible();
  await expect(main(page).getByRole('link', { name: 'בחירת שעות והפסקות' })).toBeHidden();
});

test('stage 4 – an event over midnight, a whole-day event and a series, in every view', async ({ page, data }) => {
  const user = await data.addUser();
  // A Tuesday, so that both days are in one week.
  const base = addDays(today(), 7);
  const day = addDays(base, (9 - dayOfWeek(base)) % 7);
  await signInHome(page, user);
  await page.goto(`/calendar/new?day=${day}&time=22:00`);
  await main(page).getByLabel('שם האירוע').fill('חתונה');
  await main(page).getByLabel('תאריך סיום').fill(addDays(day, 1));
  await main(page).getByLabel('שעת סיום').fill('01:30');
  await save(page);
  await page.goto(`/calendar/new?day=${day}`);
  await main(page).getByLabel('שם האירוע').fill('חופשה');
  await main(page).getByLabel('כל היום').check();
  await expect(main(page).getByLabel('שעת התחלה')).toBeHidden();
  await main(page).getByLabel('תאריך סיום').fill(addDays(day, 1));
  await save(page);
  await page.goto('/tasks/new');
  await main(page).getByLabel('שם המשימה').fill('חוג ציור');
  await main(page).getByLabel('מתי', { exact: true }).fill(day);
  await main(page).getByLabel('שעה (לא חובה)').fill('18:00');
  await main(page).getByRole('button', { name: 'עוד פרטים' }).click();
  await main(page).getByLabel('האם המשימה חוזרת?').selectOption({ label: 'כל שבוע' });
  await save(page);
  await expect(page).toHaveURL(/\/tasks$/);

  for (const [d, both] of [[day, true], [addDays(day, 1), true], [addDays(day, 2), false]] as const) {
    await page.goto(`/calendar?view=day&day=${d}`);
    await expect(page.getByRole('status').filter({ hasText: 'טוען' })).toHaveCount(0);
    await expect(item(page, 'חתונה')).toHaveCount(both ? 1 : 0);
    await expect(item(page, 'חופשה')).toHaveCount(both ? 1 : 0);
  }
  await page.goto(`/calendar?view=week&day=${day}`);
  await expect(item(page, 'חתונה')).toHaveCount(2); // one part on each day
  await expect(item(page, 'חופשה')).toHaveCount(1);
  await fits(page);
  await item(page, 'חוג ציור').scrollIntoViewIfNeeded();
  await shot(page, 'week');
  await accessible(page);
  await page.goto(`/calendar?view=day&day=${addDays(day, 42)}`); // far ahead: not a task yet
  await expect(item(page, 'חוג ציור')).toContainText('18:00');
  await item(page, 'חוג ציור').click();
  await expect(page.getByText('זו פעם עתידית של משימה חוזרת.')).toBeVisible();

  await page.goto(`/calendar?view=month&day=${day}`);
  await expect(item(page, 'חופשה').first()).toBeVisible();
  await fits(page);
  await shot(page, 'month');
  await accessible(page);
  await shot(page, 'month-dark');
});

test('stage 4 – everything works from the keyboard', async ({ page, data }) => {
  const user = await data.addUser();
  const day = addDays(today(), 1);
  await signInHome(page, user);
  await page.goto(`/calendar?view=week&day=${day}`);
  await main(page).getByRole('button', { name: 'יום', exact: true }).press('Enter');
  await expect(page).toHaveURL(/view=day/);
  await main(page).getByRole('button', { name: 'היום הבא' }).press('Enter');
  await main(page).getByRole('button', { name: 'היום הקודם' }).press('Enter');
  await main(page).getByRole('link', { name: 'אירוע חדש' }).press('Enter');
  await expect(main(page).getByLabel('שם האירוע')).toBeFocused();
  await page.keyboard.type('ספרייה');
  await page.keyboard.press('Enter');
  await expect(item(page, 'ספרייה')).toBeVisible();
  await item(page, 'ספרייה').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'פרטי אירוע' })).toBeVisible();
  await main(page).getByLabel('שעת התחלה').fill('15:00');
  await save(page);
  await expect(item(page, 'ספרייה')).toContainText('15:00');

  await item(page, 'ספרייה').press('Enter');
  await main(page).getByLabel('שם האירוע').fill('ספרייה עירונית');
  await main(page).getByRole('link', { name: 'חזרה ליומן' }).press('Enter');
  await expect(page.getByRole('dialog', { name: 'עוד לא שמרתם את האירוע' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'להמשיך לכתוב' }).press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await main(page).getByRole('button', { name: 'מחיקה' }).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'מחיקת האירוע' }).press('Enter');
  await expect(page).toHaveURL(/\/calendar\?/);
  await expect(item(page, 'ספרייה')).toHaveCount(0);
});

test('stage 4 – a task without a time is dragged in, and the past refuses', async ({ page, data, isMobile }) => {
  test.skip(isMobile, 'on a phone the task is opened instead');
  const user = await data.addUser();
  const day = addDays(today(), 1);
  await data.addTask(user, { title: 'לתלות תמונה' });
  await signInHome(page, user);
  await page.goto(`/calendar?view=day&day=${day}`);
  const chip = page.getByTestId('waiting').getByRole('button', { name: 'לתלות תמונה' });
  const [a, b] = [await chip.boundingBox(), await cal(page).boundingBox()];
  if (!a || !b) throw new Error('not visible');
  await page.mouse.move(a.x + 10, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(item(page, 'לתלות תמונה')).toHaveCount(1);
  await expect(chip).toBeHidden();
  await expect.poll(async () => (await data.tasks(user))[0]?.scheduled_start).toBeTruthy();

  await page.goto(`/calendar?view=day&day=${addDays(today(), -1)}`);
  await cal(page).click({ position: { x: 100, y: 300 } });
  await expect(page.getByText('אפשר לבחור תאריך מהיום והלאה')).toBeVisible();
});

test('stage 4 – events saved from the calendar show on home, also those of the coming days', async ({ page, data }) => {
  await page.clock.install({ time: new Date(zonedToUtcIso(today(), '15:20', TZ)) });
  await signInHome(page, await data.addUser());
  const add = async (name: string, change?: () => Promise<void>) => {
    await page.goto('/calendar/new');
    await main(page).getByLabel('שם האירוע').fill(name);
    await change?.();
    await save(page);
    await expect(page).toHaveURL(/\/calendar$/);
  };
  await page.goto('/calendar/new');
  await expect(main(page).getByLabel('שעת התחלה')).toHaveValue('16:00'); // the next hour, not one that passed
  await add('פגישה היום');
  await add('ארוחת צהריים', () => main(page).getByLabel('שעת התחלה').fill('13:00'));
  await add('טיול', () => main(page).getByLabel('תאריך התחלה').fill(addDays(today(), 3)));
  await add('הופעה', () => main(page).getByLabel('תאריך התחלה').fill(addDays(today(), 1)));
  await nav(page).getByRole('link', { name: 'בית' }).click();
  await expect(page.getByTestId('upcoming').getByRole('listitem')).toContainText([/היום.*16:00.*פגישה היום/, /מחר.*הופעה/, /טיול/]);
  const past = page.getByTestId('past-today');
  await expect(past.getByRole('listitem')).toContainText([/ארוחת צהריים/]);
  await past.getByRole('checkbox', { name: 'קרה: ארוחת צהריים' }).click();
  await expect(past.getByRole('checkbox', { name: 'קרה: ארוחת צהריים' })).toBeChecked();
  await page.getByTestId('upcoming').getByRole('checkbox', { name: 'קרה: פגישה היום' }).click();
  await expect(past.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('upcoming').getByRole('listitem')).toHaveCount(2);
  await fits(page);
  await shot(page, 'home');
  await accessible(page);
  await page.reload(); // it was really saved
  await past.getByRole('link', { name: 'פגישה היום' }).click();
  await expect(main(page).getByLabel('האירוע קרה')).toBeChecked();
  await main(page).getByLabel('האירוע קרה').uncheck();
  await save(page);
  await expect(page.getByTestId('upcoming')).toContainText('פגישה היום');
  await page.goto(`/calendar?view=day&day=${today()}`);
  await expect(item(page, 'ארוחת צהריים')).toContainText('✓');
});

test('stage 4 – home shows what comes next', async ({ page, data }) => {
  await page.clock.install({ time: new Date(`${addDays(today(), 0)}T08:00:00Z`) });
  const user = await data.addUser();
  await data.addTask(user, { title: 'שיחת ערב', scheduled_start: zonedToUtcIso(today(), '23:40', TZ) });
  await signInHome(page, user);
  await expect(page.getByTestId('upcoming')).toContainText('23:40');
  await page.getByTestId('upcoming').getByRole('link', { name: 'שיחת ערב' }).click();
  await main(page).getByRole('link', { name: 'חזרה למסך הבית' }).click();
  await expect(page.getByRole('heading', { name: 'הלו״ז הקרוב' })).toBeVisible();
});

test('stage 4 – home left open in one tab shows an event saved in another', async ({ page, data, context }) => {
  await signInHome(page, await data.addUser());
  await expect(page.getByText('אין אירועים או משימות עם שעה בשבוע הקרוב.')).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/calendar/new?day=${addDays(today(), 1)}`);
  await main(other).getByLabel('שם האירוע').fill('תור לרופא');
  await save(other);
  await expect(other).toHaveURL(/\/calendar$/);
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  await expect(page.getByTestId('upcoming')).toContainText('תור לרופא');
});
