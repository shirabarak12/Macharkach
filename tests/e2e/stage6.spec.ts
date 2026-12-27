import type { Page } from '@playwright/test';
import { zonedToUtcIso } from '../../shared/zoned';
import { expect, signInHome, test, type TestData, type TestUser } from './fixtures';
import { button, inDays, liveInTheMorning, main, setHours, shot, toast, today, TZ, wellBuilt } from './helpers';

const items = (page: Page) => page.getByTestId('plan').getByRole('listitem');
const item = (page: Page, title: string) => items(page).filter({ hasText: title });
const addEvent = (data: TestData, user: TestUser, day: string, from: string, to: string, title: string, tz = TZ) =>
  data.one('insert into public.calendar_events (user_id, title, starts_at, ends_at, timezone) values ($1, $2, $3, $4, $5)', [user.id, title, zonedToUtcIso(day, from, tz), zonedToUtcIso(day, to, tz), tz]);
const planned = async (data: TestData, user: TestUser) =>
  (await data.tasks(user)).filter((t) => t.scheduled_start).map((t) => t.title);

test('stage 6 – a day is planned around an event; one is edited, one is left out, and only the rest is saved', async ({ page, data }) => {
  const user = await data.addUser();
  const tomorrow = inDays(1);
  await addEvent(data, user, tomorrow, '10:00', '11:00', 'פגישה סודית');
  await data.addTask(user, { title: 'להכין מצגת', due_date: tomorrow, urgency: 3 });
  await data.addTask(user, { title: 'לשלם חשבון', duration_minutes: 15 });
  await data.addTask(user, { title: 'לסדר ארון' });
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'תכנון היום' }).click();
  await main(page).getByLabel('לאיזה יום').fill(tomorrow);
  await expect(main(page)).toContainText('עוד לא נבחרו שעות זמינות');
  await main(page).getByLabel('עד שעה').fill('14:00');
  await wellBuilt(page);
  await button(page, 'הצעה לסדר היום').click();

  // The AI asked for 10:00 (taken) and 23:00 (outside the hours): the rules moved both.
  await expect(items(page)).toHaveCount(3);
  await expect(item(page, 'להכין מצגת')).toContainText('09:00–09:45');
  await expect(item(page, 'להכין מצגת')).toContainText('(הערכה)');
  await expect(item(page, 'לשלם חשבון')).toContainText('15 דקות');
  await expect(main(page)).toContainText('הצעת AI, אפשר לערוך לפני שמירה');
  expect(await planned(data, user)).toEqual([]);

  // An hour that is taken cannot be approved.
  await button(page, 'עריכה: להכין מצגת').click();
  await main(page).getByLabel('שעת התחלה').fill('10:30');
  await expect(items(page).getByRole('alert').filter({ hasText: 'באותה שעה יש: פגישה סודית.' })).toBeVisible();
  await shot(page, 'plan');
  await wellBuilt(page);
  await button(page, /^אישור ושיבוץ/).click();
  await expect(main(page).getByRole('alert').filter({ hasText: 'עוד לא נשמר כלום' })).toBeVisible();
  await main(page).getByLabel('שעת התחלה').fill('12:00');
  await main(page).getByRole('checkbox', { name: 'לשבץ: לסדר ארון' }).uncheck();
  await button(page, /^אישור ושיבוץ.*\(2\)/).click();
  await toast(page, '2 משימות נכנסו ליומן.');
  await expect(page).toHaveURL(/\/calendar\?view=day/);
  expect((await planned(data, user)).sort()).toEqual(['להכין מצגת', 'לשלם חשבון']);
  const task = await data.one<{ at: Date; due: string }>(`select scheduled_start as at, due_date as due from public.tasks where owner_id = $1 and title = 'להכין מצגת'`, [user.id]);
  expect([new Date(task?.at ?? 0).toISOString(), task?.due]).toEqual([zonedToUtcIso(tomorrow, '12:00', TZ), tomorrow]);
});

test('stage 6 – what changed after the proposal is checked again on the server', async ({ page, data }) => {
  const user = await data.addUser();
  const tomorrow = inDays(1);
  await setHours(data, user, '09:00', '17:00');
  await data.addTask(user, { title: 'לכתוב דוח' });
  await signInHome(page, user);
  await page.goto(`/planning?day=${tomorrow}`);
  await button(page, 'הצעה לסדר היום').click();
  await expect(item(page, 'לכתוב דוח')).toContainText('10:00–10:45');
  await addEvent(data, user, tomorrow, '10:00', '12:00', 'פגישה חדשה');
  await button(page, /^אישור ושיבוץ/).click();
  await expect(main(page)).toContainText('משהו השתנה מאז ההצעה');
  await expect(item(page, 'לכתוב דוח').getByRole('alert')).toContainText('פגישה חדשה');
  expect(await planned(data, user)).toEqual([]);

  // After half an hour a proposal is not approved any more.
  await data.one(`update public.ai_proposals set created_at = now() - interval '31 minutes' where user_id = $1`, [user.id]);
  await page.reload();
  await expect(main(page)).toContainText('ההצעה כבר לא עדכנית');
  await expect(items(page)).toHaveCount(0);
  await button(page, 'הצעה חדשה').click();
  await expect(item(page, 'לכתוב דוח')).toContainText('09:00–09:45');
  await button(page, 'לא מתאים לי').click();
  await expect(button(page, 'הצעה לסדר היום')).toBeVisible();
  expect(await planned(data, user)).toEqual([]);
});

test('stage 6 – a report of a heavy load makes the next proposal lighter; reports are private and can be deleted', async ({ page, data }) => {
  const user = await data.addUser();
  const tz = await liveInTheMorning(data, user);
  await data.one('update public.preferences set proactive_enabled = false where user_id = $1', [user.id]);
  await setHours(data, user, '00:00', '23:45');
  for (let i = 1; i <= 7; i++) await data.addTask(user, { title: `משימה ${i}`, scheduled_date: today(tz) });
  await signInHome(page, user);
  await page.goto('/planning');
  await button(page, 'הצעה לסדר היום').click();
  await expect(items(page)).toHaveCount(6);

  await main(page).getByRole('link', { name: 'דיווח' }).click();
  await wellBuilt(page);
  await main(page).getByText('קצת קשה').click();
  await main(page).getByText('5', { exact: true }).click();
  await shot(page, 'mood');
  await button(page, 'שמירת הדיווח').click();
  await expect(page.getByTestId('mood-history')).toContainText('😕 קצת קשה · עומס 5 מתוך 5');
  await wellBuilt(page);
  expect(await planned(data, user)).toEqual([]);

  await page.goto('/planning');
  await expect(main(page)).toContainText('הדיווח השתנה מאז ההצעה');
  await button(page, 'הצעה חדשה').click();
  await expect(items(page)).toHaveCount(2);
  await expect(page.getByTestId('plan-left').getByRole('listitem')).toHaveCount(5);
  await shot(page, 'plan-loaded');
  await wellBuilt(page);

  const other = await data.addUser({ role: 'admin' });
  await page.context().clearCookies();
  await signInHome(page, other);
  expect(await page.evaluate(() => fetch('/api/mood').then((r) => r.json()))).toEqual([]);

  await page.context().clearCookies();
  await signInHome(page, user);
  await page.goto('/mood');
  await main(page).getByRole('button', { name: /^מחיקת הדיווח/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'מחיקה' }).click();
  await expect(page.getByTestId('mood-history')).toBeHidden();
  expect(await data.one('select 1 as x from public.mood_checks where user_id = $1', [user.id])).toBeUndefined();
});

test('stage 6 – home: what matters most, one morning proposal that can be closed, and a report that can be skipped', async ({ page, data }) => {
  const user = await data.addUser();
  const tz = await liveInTheMorning(data, user);
  await setHours(data, user, '00:00', '23:45');
  await data.addTask(user, { title: 'לשלוח טופס', due_date: today(tz) });
  await data.addTask(user, { title: 'סתם משימה' });
  await signInHome(page, user);
  await expect(page.getByTestId('top').getByRole('listitem')).toHaveCount(1); // nothing is made up to reach three
  await expect(page.getByTestId('top')).toContainText('חייבת להסתיים היום');
  const morning = page.getByTestId('morning');
  await expect(morning).toContainText('לשלוח טופס');
  await expect(page.getByTestId('mood-card')).toBeVisible();
  await shot(page, 'home');
  await wellBuilt(page);

  await page.reload();
  await morning.getByRole('link', { name: 'לראות ולאשר' }).click();
  await expect(items(page)).toHaveCount(2);
  await page.goto('/');
  await morning.getByRole('button', { name: 'לא היום' }).click();
  await expect(morning).toBeHidden();
  await page.getByTestId('mood-card').getByRole('button', { name: 'דילוג' }).click();
  await expect(page.getByTestId('mood-card')).toContainText('אפשר לדווח גם אחר כך');
  await page.reload();
  await expect(page.getByTestId('top')).toBeVisible();
  await expect(morning).toBeHidden();
  await expect(page.getByTestId('mood-card').getByRole('button', { name: 'דילוג' })).toHaveCount(0);
  const { n } = (await data.one<{ n: number }>('select count(*) as n from public.ai_proposals where user_id = $1', [user.id])) ?? {};
  expect(n).toBe(1);
  expect(await planned(data, user)).toEqual([]);
});

test('stage 6 – without AI there is still a proposal by the rules, and nothing in the morning', async ({ page, data }) => {
  const user = await data.addUser();
  const tz = await liveInTheMorning(data, user);
  await setHours(data, user, '00:00', '23:45');
  await data.addTask(user, { title: 'לשלם ארנונה', due_date: today(tz) });
  await data.one('update public.preferences set ai_enabled = false where user_id = $1', [user.id]);
  await signInHome(page, user);
  await expect(page.getByTestId('top')).toBeVisible();
  await expect(page.getByTestId('morning')).toHaveCount(0);
  await page.goto('/planning');
  await button(page, 'הצעה לסדר היום').click();
  await expect(main(page)).toContainText('נבנתה בלי AI');
  await expect(item(page, 'לשלם ארנונה')).toContainText('למה: חייבת להסתיים היום');
  await page.goto('/settings/ai');
  await main(page).getByLabel('הצעה אחת לסדר היום בכל בוקר, במסך הבית').uncheck();
  await expect.poll(async () => (await data.one<{ on: boolean }>('select proactive_enabled as on from public.preferences where user_id = $1', [user.id]))?.on).toBe(false);
});

test('stage 6 – a big task is broken into steps, and only the approved ones are added', async ({ page, data }) => {
  const user = await data.addUser();
  const task = await data.addTask(user, { title: 'לכתוב עבודה' });
  await signInHome(page, user);
  await page.goto(`/tasks/${task.id}`);
  await button(page, 'עוד פרטים').click();
  await main(page).getByRole('link', { name: 'הצעה לפירוק מה-AI' }).click();
  await button(page, 'הצעה לצעדים').click();
  await expect(page.getByTestId('steps').getByRole('listitem')).toHaveCount(3);
  await main(page).getByRole('checkbox', { name: 'להוסיף: לכתוב טיוטה' }).uncheck();
  await main(page).getByLabel('צעד 2').fill('ראשי פרקים על דף');
  await shot(page, 'steps');
  await wellBuilt(page);
  expect(await data.tasks(user)).toHaveLength(1);
  await button(page, 'הוספה למשימה (2)').click();
  await toast(page, '2 צעדים נוספו למשימה.');
  await expect(page.getByTestId('subtask-list').getByRole('listitem')).toHaveCount(2);
  await expect(main(page).getByLabel('כמה זמן זה ייקח (בדקות)')).toHaveValue('90');
  expect((await data.tasks(user)).map((t) => t.title)).toEqual(['לכתוב עבודה', 'לפתוח מסמך חדש', 'ראשי פרקים על דף']);

  const broken = await data.addTask(user, { title: 'משימה מקולקלת מקולקל' });
  await page.goto(`/tasks/${broken.id}/steps`);
  await button(page, 'הצעה לצעדים').click();
  await expect(main(page).getByRole('alert')).toContainText('הפעם לא התקבלה הצעה');
});
