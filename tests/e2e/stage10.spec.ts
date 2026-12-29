import type { Page } from '@playwright/test';
import { GOOGLE_TEST_URL } from '../../playwright.config';
import { zonedToUtcIso } from '../../shared/zoned';
import { expect, signIn, signInHome, test, type TestData, type TestUser } from './fixtures';
import { button, inDays, main, setHours, shot, today, toast, TZ, wellBuilt } from './helpers';

const control = (email: string, change: object) => fetch(`${GOOGLE_TEST_URL}/control`, { method: 'POST', body: JSON.stringify({ email, ...change }) });
const log = async (email: string) => (await (await fetch(`${GOOGLE_TEST_URL}/log?email=${email}`)).json()) as string[];
const at = (day: string, from: string, to: string) => ({ start: { dateTime: zonedToUtcIso(day, from, TZ) }, end: { dateTime: zonedToUtcIso(day, to, TZ) } });
const state = (page: Page) => main(page).getByTestId('google-state');
const inCalendar = (page: Page, title: string) => page.getByTestId('calendar').locator('.cal-google', { hasText: title });

async function allow(page: Page, email: string, { calendar = true } = {}) {
  await page.getByLabel('Email').fill(email);
  if (!calendar) await page.getByLabel('See events').uncheck();
  await page.getByRole('button', { name: 'Allow' }).click();
}

/** A user whose calendar is connected to a Google account of their own. */
async function connected(page: Page, data: TestData, events: object[]): Promise<{ user: TestUser; email: string }> {
  const user = await data.addUser();
  const email = `g-${user.id}@example.com`;
  await control(email, { events });
  await signInHome(page, user);
  await page.goto('/settings/google');
  await button(page, 'חיבור יומן Google').click();
  await allow(page, email);
  await expect(main(page)).toContainText('היומן מחובר');
  return { user, email };
}

test('stage 10 – events from Google are shown, cannot be changed, and leave only from here', async ({ page, data }) => {
  const tomorrow = inDays(1);
  const { user, email } = await connected(page, data, [
    { summary: 'שיעור פילאטיס', ...at(tomorrow, '10:00', '11:00') },
    { summary: 'חופשה', start: { date: tomorrow }, end: { date: inDays(2) } },
  ]);
  await expect(main(page)).toContainText(email);
  await wellBuilt(page);
  await shot(page, 'stage10-settings');

  await page.goto(`/calendar?view=day&day=${tomorrow}`);
  await expect(inCalendar(page, 'חופשה')).toBeVisible();
  const lesson = inCalendar(page, 'שיעור פילאטיס');
  await expect(lesson).toContainText('Google');
  await expect(lesson).toContainText('10:00');
  await wellBuilt(page);
  await shot(page, 'stage10-calendar');
  // Neither a click nor dragging changes it.
  await lesson.click();
  await toast(page, 'ומשנים אותו רק שם');
  await expect(page).toHaveURL(/\/calendar\?/);
  const box = await lesson.boundingBox();
  if (!box) throw new Error('no event');
  await page.mouse.move(box.x + 20, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 20, box.y + 120, { steps: 8 });
  await page.mouse.up();
  await expect(lesson).toContainText('10:00');

  await page.goto('/');
  await expect(page.getByTestId('upcoming')).toContainText('שיעור פילאטיס');
  await expect(main(page).getByLabel('קרה: שיעור פילאטיס')).toHaveCount(0);
  await wellBuilt(page);

  await page.goto('/settings/google');
  await button(page, 'ניתוק היומן').click();
  await page.getByRole('dialog').getByRole('button', { name: 'ניתוק', exact: true }).click();
  await expect(main(page)).toContainText('ב-Google לא השתנה דבר');
  await page.goto(`/calendar?view=day&day=${tomorrow}`);
  await expect(page.getByTestId('calendar')).toBeVisible();
  await expect(page.locator('.cal-google')).toHaveCount(0);
  // Google was only read, and the permission was given back.
  const asked = await log(email);
  expect(asked.at(-1)).toBe('revoke');
  expect(new Set(asked)).toEqual(new Set(['GET events', 'revoke']));
  expect(await data.one('select 1 from private.google_tokens t join public.google_connections c on c.id = t.connection_id where c.user_id = $1', [user.id])).toBeUndefined();
});

test('stage 10 – a refresh brings changes, a failure is said, and an ended permission asks to connect again', async ({ page, data }) => {
  const day = inDays(1);
  const { email } = await connected(page, data, [{ summary: 'ישן', ...at(day, '10:00', '11:00') }]);
  await page.goto(`/calendar?view=day&day=${day}`);
  await expect(inCalendar(page, 'ישן')).toBeVisible();

  await control(email, { events: [{ summary: 'חדש', ...at(day, '12:00', '13:00') }] });
  await button(page, 'רענון Google').click();
  await expect(inCalendar(page, 'חדש')).toBeVisible();
  await expect(inCalendar(page, 'ישן')).toHaveCount(0);

  await control(email, { mode: 'down' });
  await button(page, 'רענון Google').click();
  await expect(state(page)).toContainText('לא הצלחנו לעדכן');
  await expect(inCalendar(page, 'חדש')).toBeVisible();
  await control(email, { mode: 'ok' });
  await state(page).getByRole('button', { name: 'ניסיון חוזר' }).click();
  await expect(state(page)).toContainText('יומן Google עודכן');

  await control(email, { mode: 'expired' });
  await button(page, 'רענון Google').click();
  await expect(state(page)).toContainText('ההרשאה ליומן Google פגה');
  await wellBuilt(page);
  await shot(page, 'stage10-expired');
  await page.goto('/');
  await expect(state(page)).toContainText('צריך להתחבר מחדש');
  await control(email, { mode: 'ok' });
  await button(page, 'התחברות מחדש ל-Google').click();
  await allow(page, email);
  await expect(main(page)).toContainText('היומן מחובר');
});

test('stage 10 – planning does not use the hours of a Google event', async ({ page, data }) => {
  const day = inDays(1);
  const { user } = await connected(page, data, [
    { summary: 'תפוס', ...at(day, '09:00', '12:00') },
    { summary: 'רק הערה', transparency: 'transparent', ...at(day, '12:00', '14:00') },
  ]);
  await setHours(data, user, '09:00', '14:00');
  await data.addTask(user, { title: 'לכתוב מכתב', scheduled_date: day, duration_minutes: 30 });
  await data.one('update public.preferences set ai_enabled = false where user_id = $1', [user.id]);
  const made = await page.evaluate(async (d) => {
    const res = await fetch('/api/plans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ day: d, window: null }) });
    return { status: res.status, text: await res.text() };
  }, day);
  expect(made.status, made.text).toBe(200);
  expect(made.text).toContain('"start":"12:00"');
});

test('stage 10 – saying no, leaving the box empty, and an answer nobody asked for', async ({ page, data }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await page.goto('/settings/google');
  await button(page, 'חיבור יומן Google').click();
  await page.getByRole('button', { name: 'Deny' }).click();
  await expect(main(page)).toContainText('החיבור בוטל');
  await button(page, 'חיבור יומן Google').click();
  await allow(page, `g-${user.id}@example.com`, { calendar: false });
  await expect(main(page)).toContainText('לא סומנה במסך של Google');
  await wellBuilt(page);
  await page.goto('/api/google/callback?code=x&state=y');
  await expect(main(page)).toContainText('לא הצלחנו להשלים');
  await expect(button(page, 'חיבור יומן Google')).toBeVisible();
  await page.goto(`/calendar?view=day&day=${today()}`);
  await expect(page.getByTestId('calendar')).toBeVisible();
  await expect(state(page)).toHaveCount(0);
});

test('stage 10 – signing in with Google, only after connecting it from inside', async ({ page, data, browser }) => {
  const user = await data.addUser();
  const email = `g-${user.id}@example.com`;
  await page.goto('/auth');
  await button(page, 'כניסה עם Google').click();
  await allow(page, email);
  await expect(main(page)).toContainText('נכנסים פעם אחת עם מייל וסיסמה');
  await wellBuilt(page);
  await shot(page, 'stage10-auth');

  await signIn(page, user);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');
  await page.goto('/settings/google');
  await button(page, 'הפעלת כניסה עם Google').click();
  await allow(page, email);
  await expect(main(page)).toContainText('אפשר להיכנס לחשבון הזה גם עם Google');

  const other = await browser.newContext({ baseURL: new URL(page.url()).origin, locale: 'he-IL' });
  const visitor = await other.newPage();
  await visitor.goto('/auth');
  await button(visitor, 'כניסה עם Google').click();
  await allow(visitor, email);
  await expect(visitor.getByRole('heading', { level: 1 })).toContainText('טוב');

  // The same Google account does not open a second account, and a blocked one stays closed.
  await visitor.context().clearCookies();
  await signInHome(visitor, await data.addUser());
  await visitor.goto('/settings/google');
  await button(visitor, 'הפעלת כניסה עם Google').click();
  await allow(visitor, email);
  await expect(main(visitor)).toContainText('כבר משמש לכניסה לחשבון אחר');
  await data.one('update auth.users set blocked_at = now() where id = $1', [user.id]);
  await visitor.context().clearCookies();
  await visitor.goto('/auth');
  await button(visitor, 'כניסה עם Google').click();
  await allow(visitor, email);
  await expect(visitor).toHaveURL(/\/auth/);
  await other.close();
});
