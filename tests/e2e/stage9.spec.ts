import type { Page } from '@playwright/test';
import { weekStart } from '../../shared/progress';
import { addDays } from '../../shared/zoned';
import { expect, signInHome, test, type TestData, type TestUser } from './fixtures';
import { button, main, shot, today, wellBuilt } from './helpers';

const reminder = (page: Page) => page.getByTestId('reminders').getByText('לצאת לרופא');
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/** Last week, without going through the rules about dates in the past. */
async function lastWeek(data: TestData, user: TestUser, tasks: Array<{ title: string; day: number; done?: boolean; category?: string }>) {
  const sunday = addDays(weekStart(today()), -7);
  for (const t of tasks) {
    const day = addDays(sunday, t.day);
    await data.one(
      `insert into public.tasks (owner_id, title, scheduled_date, category_id, status, completed_at) values ($1, $2, $3::date, $4, $5, $6)`,
      [user.id, t.title, day, t.category ? await data.categoryId(user, t.category) : null, t.done ? 'completed' : 'not_started', t.done ? `${day}T10:00:00Z` : null],
    );
  }
  return sunday;
}

test('stage 9 – completion, categories, postponed tasks and a table for every chart', async ({ page, data }) => {
  const user = await data.addUser();
  const sunday = await lastWeek(data, user, [
    { title: 'דוח', day: 0, done: true, category: 'עבודה וקריירה' },
    { title: 'מצגת', day: 0, category: 'עבודה וקריירה' },
    { title: 'כביסה', day: 2, done: true, category: 'בית ומשק בית' },
  ]);
  // Postponed last week from Monday to the far future: it stays in the calculation of last week.
  const late = await data.addTask(user, { title: 'לסדר ארון', scheduled_date: addDays(today(), 20) });
  await data.one(
    `insert into public.task_history (task_id, actor_id, event_type, old_schedule, new_schedule, local_day) values ($1, $2, 'rescheduled', $3, $4, $5)`,
    [late.id, user.id, JSON.stringify({ scheduled_date: addDays(sunday, 1) }), JSON.stringify({ scheduled_date: addDays(today(), 20) }), addDays(sunday, 1)],
  );
  await signInHome(page, user);
  await main(page).getByRole('link', { name: 'ההתקדמות שלי' }).click();
  await expect(main(page)).toContainText('אין מספיק נתונים');
  await main(page).getByText('השבוע שעבר').click();
  await expect(page.getByTestId('completion')).toContainText('50%');
  await expect(page.getByTestId('completion')).toContainText('2 מתוך 4');
  await expect(main(page).getByRole('region', { name: 'לפי ימים' }).getByRole('listitem').nth(0)).toContainText('1 מתוך 2');
  await expect(main(page).getByRole('region', { name: 'לפי ימים' }).getByRole('listitem').nth(1)).toContainText('0 מתוך 1');
  await expect(page.getByTestId('postponed')).toContainText('לסדר ארון');
  await wellBuilt(page);
  await shot(page, 'stage9-progress');
  for (const name of ['לפי ימים', 'לפי קטגוריות']) await button(page, `תצוגת טבלה: ${name}`).click();
  await expect(main(page).getByRole('row', { name: 'עבודה וקריירה 2 1' })).toBeVisible();
  await expect(main(page).getByRole('row', { name: 'בלי קטגוריה 1 0' })).toBeVisible();
  await wellBuilt(page);
  await shot(page, 'stage9-table');
  await main(page).getByText('ארבעה שבועות').click();
  await expect(main(page).getByRole('region', { name: 'לפי שבועות' }).getByRole('listitem')).toHaveCount(4);
  await expect(page.getByTestId('summary')).toHaveCount(0);
});

test('stage 9 – a streak is only good news, and looking at screens does not count', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await page.goto('/progress');
  await expect(main(page)).toContainText('אין מספיק נתונים');
  await expect(page.getByTestId('streak')).toHaveCount(0);
  for (const n of [-9, -8, -7]) await data.one('insert into public.active_days values ($1, $2)', [user.id, addDays(today(), n)]);
  await page.reload();
  await expect(page.getByTestId('streak')).toContainText('השיא האישי: 3 ימים.');
  await expect(page.getByTestId('streak')).not.toContainText('רצף');
  await data.addTask(user, { title: 'משהו קטן' });
  await page.reload();
  await expect(page.getByTestId('streak')).toContainText('רצף של יום אחד');
});

test('stage 9 – weekly summary: invented numbers and diagnoses are dropped, and it works without AI', async ({ page, data }) => {
  const user = await data.addUser();
  await lastWeek(data, user, [{ title: 'סוד גדול', day: 0, done: true }, { title: 'עוד סוד', day: 3 }]);
  await signInHome(page, user);
  await page.goto('/progress');
  await main(page).getByText('השבוע שעבר').click();
  const summary = page.getByTestId('summary');
  await button(page, 'הכנת סיכום').click();
  await expect(summary).toContainText('הושלמו 1 מתוך 2 משימות, יפה מאוד.');
  await expect(summary).toContainText('סיכום של AI.');
  await expect(summary).not.toContainText(/987|חרדה/);
  await shot(page, 'stage9-summary');
  await wellBuilt(page);
  await data.one('update public.preferences set ai_enabled = false where user_id = $1', [user.id]);
  await button(page, 'סיכום מעודכן').click();
  await expect(summary).toContainText('בלי AI');
  await expect(summary).toContainText('הושלמו 1 מתוך 2 המשימות שתוכננו לשבוע.');
  await button(page, 'מחיקת הסיכום').click();
  await expect(button(page, 'הכנת סיכום')).toBeVisible();
});

test('stage 9 – the reminder comes 15 minutes before, once, also with two tabs and after a reload', async ({ page, context, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'לצאת לרופא', scheduled_start: inMinutes(15.2) });
  await data.addTask(user, { title: 'משימה בלי שעה', scheduled_date: today() });
  await signInHome(page, user);
  const second = await context.newPage();
  await second.goto('/tasks');
  await expect(second.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await reminder(page).count()) + (await reminder(second).count())).toBe(0);
  await expect(async () => expect((await reminder(page).count()) + (await reminder(second).count())).toBe(1)).toPass({ timeout: 25_000 });
  await page.waitForTimeout(6000); // one more round of both tabs
  expect((await reminder(page).count()) + (await reminder(second).count())).toBe(1);
  const shown = (await reminder(page).count()) ? page : second;
  await expect(shown.getByTestId('reminders')).toContainText('בעוד 15 דקות: לצאת לרופא');
  await expect(shown.getByTestId('reminders')).not.toContainText('בלי שעה');
  await wellBuilt(shown);
  await shot(shown, 'stage9-reminder');
  await shown.reload();
  await expect(shown.getByRole('heading', { level: 1 })).toBeVisible();
  await shown.waitForTimeout(1500);
  await expect(reminder(shown)).toHaveCount(0);
  await shown.goto('/updates');
  await expect(shown.getByTestId('updates')).toContainText('תזכורת: ״לצאת לרופא״');
  await shot(shown, 'stage9-updates');
});

test('stage 9 – a reminder goes away with its task, and can be turned off', async ({ page, data }) => {
  const user = await data.addUser();
  await data.addTask(user, { title: 'לצאת לרופא', scheduled_start: inMinutes(10) });
  await signInHome(page, user);
  await expect(reminder(page)).toBeVisible();
  const list = page.getByTestId('today-list');
  if (await list.count()) await list.getByRole('checkbox', { name: /לצאת לרופא/ }).click();
  else {
    // Close to midnight the task belongs to tomorrow.
    await page.getByRole('button', { name: 'סגירת התזכורת: לצאת לרופא' }).click();
  }
  await expect(reminder(page)).toHaveCount(0);

  await page.goto('/settings');
  await main(page).getByRole('link', { name: 'תזכורת' }).click();
  await main(page).getByLabel('תזכורת 15 דקות לפני').click();
  await expect.poll(async () => (await data.one<{ on: boolean }>('select reminders_enabled as on from public.preferences where user_id = $1', [user.id]))?.on).toBe(false);
  await wellBuilt(page);
  await shot(page, 'stage9-settings');
  await data.addTask(user, { title: 'לצאת לרופא', scheduled_start: inMinutes(9) });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(6000);
  await expect(reminder(page)).toHaveCount(0);
});
