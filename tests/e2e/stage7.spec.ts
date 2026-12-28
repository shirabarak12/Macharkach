import type { Page } from '@playwright/test';
import { zonedToUtcIso } from '../../shared/zoned';
import { expect, signInHome, test, type TestData, type TestUser } from './fixtures';
import { button, inDays, main, setHours, shot, toast, today, TZ, wellBuilt } from './helpers';

const row = (page: Page, title: string) => page.getByTestId('postpone').getByRole('listitem').filter({ hasText: title });
const counted = async (data: TestData, user: TestUser) =>
  Number((await data.one<{ n: number }>('select count(*) as n from public.task_history where actor_id = $1 and postponed and reversed_at is null', [user.id]))?.n);
const dayOf = async (data: TestData, user: TestUser, title: string) =>
  (await data.one<{ d: string | null }>(`select coalesce(scheduled_date, (scheduled_start at time zone 'Asia/Jerusalem')::date)::text as d from public.tasks where owner_id = $1 and title = $2`, [user.id, title]))?.d;
const at = (n: number, time: string) => zonedToUtcIso(inDays(n), time, TZ);
const dialog = (page: Page) => page.getByRole('dialog', { name: 'רגע לפני הדחייה' });

test('stage 7 – one task moves to tomorrow with a word about its due date, and undo takes it back', async ({ page, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'להחזיר ספר', scheduled_start: at(0, '10:00'), due_date: today() });
  await data.addTask(user, { title: 'פגישת בוקר', scheduled_start: at(1, '10:00') });
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'מחרכך: להחזיר ספר' }).click();
  await expect(row(page, 'להחזיר ספר')).toContainText('עכשיו: היום 10:00');
  await expect(row(page, 'להחזיר ספר')).toContainText('יעבור: מחר 10:00');
  await expect(row(page, 'להחזיר ספר')).toContainText('זה אחרי ״חייב להסתיים עד״');
  await expect(row(page, 'להחזיר ספר')).toContainText('באותה שעה יש גם: פגישת בוקר');
  await shot(page, 'postpone');
  await wellBuilt(page);
  expect(await dayOf(data, user, 'להחזיר ספר')).toBe(today());
  await button(page, 'אישור הדחייה (1)').click();
  await toast(page, 'המשימה עברה.');
  await expect(main(page).getByRole('heading', { level: 1 })).toContainText('טוב');
  expect([await dayOf(data, user, 'להחזיר ספר'), await counted(data, user)]).toEqual([inDays(1), 1]);
  await page.getByRole('button', { name: 'ביטול', exact: true }).click();
  await toast(page, 'הדחייה בוטלה');
  expect([await dayOf(data, user, 'להחזיר ספר'), await counted(data, user)]).toEqual([today(), 0]);
});

test('stage 7 – the fourth postponement gets a gentle question and is not blocked', async ({ page, data }) => {
  const user = await data.addUser();
  for (const title of ['אחת', 'שתיים', 'שלוש', 'ארבע']) await data.addTask(user, { title, scheduled_date: today() });
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'מחרכך לכמה משימות' }).click();
  for (const title of ['אחת', 'שתיים', 'שלוש']) await main(page).getByRole('checkbox', { name: `לדחות: ${title}` }).check();
  await main(page).getByText('ללא תאריך').click();
  await button(page, 'אישור הדחייה (3)').click();
  await toast(page, '3 משימות עברו.');
  expect(await counted(data, user)).toBe(3);

  // The same question also when only the date is changed on the task's own screen.
  await page.getByTestId('today-list').getByRole('link', { name: 'ארבע', exact: true }).click();
  await main(page).getByLabel('מתי', { exact: true }).fill(inDays(2));
  await button(page, 'שמירה').click();
  await expect(dialog(page)).toContainText('היום כבר נדחו 3 משימות');
  await shot(page, 'fourth');
  await wellBuilt(page);
  await dialog(page).getByRole('button', { name: 'ביטול' }).click();
  expect(await dayOf(data, user, 'ארבע')).toBe(today());
  await button(page, 'שמירה').click();
  await dialog(page).getByRole('button', { name: 'להמשיך בדחייה' }).click();
  await toast(page, 'המשימה נשמרה.');
  expect([await dayOf(data, user, 'ארבע'), await counted(data, user)]).toEqual([inDays(2), 4]);
});

test('stage 7 – another hour on the same day is not a postponement', async ({ page, data }) => {
  const user = await data.addUser();
  const task = await data.addTask(user, { title: 'שיחה', scheduled_start: at(1, '10:00') });
  await signInHome(page, user);
  await page.goto(`/tasks/${task.id}`);
  await main(page).getByLabel('שעה (לא חובה)').fill('11:00');
  await button(page, 'שמירה').click();
  await toast(page, 'המשימה נשמרה.');
  expect(await counted(data, user)).toBe(0);
});

test('stage 7 – a time that the AI suggests is free, and a task postponed twice gets an offer of steps', async ({ page, data }) => {
  const user = await data.addUser();
  await setHours(data, user, '10:00', '14:00');
  const a = await data.addTask(user, { title: 'לכתוב דוח', scheduled_date: today(), duration_minutes: 60 });
  const b = await data.addTask(user, { title: 'לסדר מגירה', scheduled_date: today(), duration_minutes: 60 });
  await data.one(`insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day) select $1, $2, 'rescheduled', jsonb_build_object('scheduled_date', current_date - n), null, current_date - 9 from generate_series(5, 6) n`, [a.id, user.id]);
  await signInHome(page, user);
  await page.goto(`/tasks/postpone?ids=${a.id},${b.id}`);
  await expect(row(page, 'לכתוב דוח')).toContainText('נדחתה כבר פעמיים');
  await main(page).getByText('למועד שה-AI מציע').click();
  await expect(main(page)).toContainText('הצעת AI. היא יכולה לטעות');
  await expect(row(page, 'לכתוב דוח')).toContainText('11:00');
  await expect(row(page, 'לסדר מגירה')).toContainText('10:00'); // the same hour was asked for both
  await shot(page, 'postpone-ai');
  await wellBuilt(page);
  await button(page, 'אישור הדחייה (2)').click();
  await toast(page, '2 משימות עברו.');
  expect([await dayOf(data, user, 'לכתוב דוח'), await dayOf(data, user, 'לסדר מגירה')]).toEqual([inDays(2), inDays(2)]);
});

test('stage 7 – a day is copied without one task, and what is already there is marked', async ({ page, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'ריצה', scheduled_start: at(0, '07:00'), duration_minutes: 30, due_date: today(), subtasks: ['מתיחות'] });
  await data.addTask(user, { title: 'לשטוף כלים', scheduled_date: today() });
  await data.addTask(user, { title: 'לקנות חלב', scheduled_date: today() });
  await data.addTask(user, { title: 'לקנות חלב', scheduled_date: inDays(3) });
  await data.one('insert into public.calendar_events (user_id, title, starts_at, ends_at, timezone) values ($1, $2, $3, $4, $5)', [user.id, 'רופא', at(3, '07:00'), at(3, '08:00'), TZ]);
  await signInHome(page, user);
  await page.goto(`/calendar?view=day&day=${today()}`);
  await main(page).getByRole('link', { name: 'שכפול יום' }).click();
  await main(page).getByLabel('לאיזה יום').fill(inDays(3));
  const copy = (title: string) => page.getByTestId('copies').getByRole('listitem').filter({ hasText: title });
  await expect(copy('לקנות חלב')).toContainText('כבר יש ביום הזה משימה דומה');
  await expect(copy('לקנות חלב').getByRole('checkbox')).not.toBeChecked();
  await expect(copy('ריצה')).toContainText('באותה שעה יש גם: רופא');
  await main(page).getByRole('checkbox', { name: 'לשכפל: לשטוף כלים' }).uncheck();
  await shot(page, 'copy');
  await wellBuilt(page);
  expect(await data.tasks(user)).toHaveLength(5);
  await button(page, 'אישור השכפול (1)').click();
  await toast(page, 'משימה אחת שוכפלה.');
  const all = await data.tasks(user);
  expect(all).toHaveLength(7);
  const made = all.filter((t) => t.title === 'ריצה')[1];
  expect([new Date(made?.scheduled_start ?? 0).toISOString(), made?.due_date]).toEqual([at(3, '07:00'), null]);
  expect(await dayOf(data, user, 'לשטוף כלים')).toBe(today());
});

test('stage 7 – dragging to a later day counts too, and asks first when it is the fourth', async ({ page, data, isMobile }) => {
  test.skip(isMobile, 'on a phone the task is opened instead');
  const user = await data.addUser();
  const sunday = Array.from({ length: 7 }, (_, n) => n + 1).find((n) => new Date(`${inDays(n)}T00:00:00Z`).getUTCDay() === 0) ?? 7;
  const task = await data.addTask(user, { title: 'לתלות תמונה', scheduled_start: at(sunday, '09:00'), duration_minutes: 60 });
  await signInHome(page, user);
  await page.goto(`/calendar?view=week&day=${inDays(sunday)}`);
  const item = page.locator('.cal-item').filter({ hasText: 'לתלות תמונה' });
  const dragToNextDay = async () => {
    await item.scrollIntoViewIfNeeded();
    const [box, grid] = [await item.boundingBox(), await page.getByTestId('calendar').boundingBox()];
    if (!box || !grid) throw new Error('not visible');
    const [x, y] = [box.x + box.width / 2, box.y + 8];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - grid.width / 16, y, { steps: 5 });
    await page.mouse.move(x - grid.width / 7.5, y, { steps: 5 });
    await page.mouse.up();
  };
  await dragToNextDay();
  await toast(page, 'לתלות תמונה:');
  expect([await dayOf(data, user, 'לתלות תמונה'), await counted(data, user)]).toEqual([inDays(sunday + 1), 1]);

  await data.one(`insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day) select $1, $2, 'rescheduled', jsonb_build_object('scheduled_date', $3::text), null, $3::date from generate_series(1, 2)`, [task.id, user.id, today()]);
  await dragToNextDay();
  await expect(dialog(page)).toContainText('היום כבר נדחו 3 משימות');
  await dialog(page).getByRole('button', { name: 'ביטול' }).click();
  expect(await dayOf(data, user, 'לתלות תמונה')).toBe(inDays(sunday + 1));
  await dragToNextDay();
  await dialog(page).getByRole('button', { name: 'להמשיך בדחייה' }).click();
  await expect.poll(() => dayOf(data, user, 'לתלות תמונה')).toBe(inDays(sunday + 2));
});
