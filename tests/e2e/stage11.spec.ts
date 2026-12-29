import type { Page } from '@playwright/test';
import { expect, signInHome, test } from './fixtures';
import { inDays, setHours, today, wellBuilt } from './helpers';

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Everything on the screen that can be pressed and is smaller than 24 pixels, or has no name (WCAG 2.5.8, 4.1.2). */
const tiny = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button, main a[href], main input, main select, main textarea, nav a[href]')]
      .filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('.sr-only, p, .cal') && getComputedStyle(e).position !== 'absolute')
      .flatMap((e) => {
        const labels = e instanceof HTMLInputElement ? [...(e.labels ?? [])] : [];
        const box = e.getBoundingClientRect();
        // A label belongs to its field: pressing it is the same.
        const enough = [e, ...labels].some((x) => x.getBoundingClientRect().width >= 24 && x.getBoundingClientRect().height >= 24);
        return box.width > 0 && !enough ? [`${e.tagName} ${e.textContent ?? ''} ${Math.round(box.width)}x${Math.round(box.height)}`] : [];
      }),
  );

test('stage 11 – every screen: one heading, light and dark, a narrow screen and large text', async ({ page, data }) => {
  test.setTimeout(150_000);
  const user = await data.addUser({ name: 'דנה', role: 'admin' });
  await setHours(data, user, '08:00', '20:00');
  const task = await data.addTask(user, { title: 'לכתוב סיכום ארוך במיוחד לפגישה של יום ראשון עם כל הצוות', scheduled_date: today(), due_date: inDays(2), urgency: 3 });
  await data.addTask(user, { title: 'קניות', scheduled_date: inDays(1) });
  await data.one(`insert into public.notes (user_id, body) values ($1, 'רעיון למתנה')`, [user.id]);
  const event = await data.one<{ id: string }>(
    `insert into public.calendar_events (user_id, title, start_date, end_date, timezone) values ($1, 'טיול', $2, $2, 'Asia/Jerusalem') returning id`,
    [user.id, inDays(1)],
  );
  const group = await data.one<{ id: string }>(`insert into public.groups (name) values ('הבית') returning id`, []);
  await data.one('insert into public.group_members (group_id, user_id) values ($1, $2)', [group?.id, user.id]);
  await data.one(`insert into public.group_lists (group_id, name) values ($1, 'קניות')`, [group?.id]);
  await signInHome(page, user);

  // Without the internet everything but the AI and Google works: the screens ask only their own server.
  const elsewhere = new Set<string>();
  page.on('request', (r) => {
    const { protocol, hostname, host } = new URL(r.url());
    if (protocol.startsWith('http') && hostname !== 'localhost') elsewhere.add(host);
  });

  const screens = [
    '/', '/tasks', '/tasks/new', `/tasks/${task.id}`, `/tasks/${task.id}/steps`, `/tasks/postpone?ids=${task.id}`, '/tasks/trash', '/planning', '/mood',
    '/calendar?view=day', '/calendar?view=week', '/calendar?view=month', '/calendar/new', `/calendar/events/${event?.id}`, '/calendar/duplicate', '/brain-dump', '/notes', '/notes/trash',
    '/groups', `/groups/${group?.id}`, '/join', '/updates', '/progress', '/settings', '/settings/categories', '/settings/availability', '/settings/reminders', '/settings/google', '/settings/ai',
    '/settings/display', '/settings/profile', '/settings/about', '/admin', '/legal/terms', '/legal/privacy', '/no-such-page',
  ];
  const size = page.viewportSize() ?? { width: 400, height: 800 };
  for (const screen of screens) {
    await test.step(screen, async () => {
      await page.goto(screen);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.locator('.spinner')).toHaveCount(0);
      await wellBuilt(page).catch((e: Error) => expect.soft(e.message.slice(0, 1500), screen).toBe(''));
      expect.soft(await tiny(page), screen).toEqual([]);
      // 320 pixels wide is also what a zoom of 400% leaves on a large screen.
      await page.setViewportSize({ width: 320, height: 640 });
      expect.soft(await noSidewaysScroll(page), `${screen} at 320`).toBeLessThanOrEqual(0);
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      expect.soft(await noSidewaysScroll(page), `${screen} with text of 200%`).toBeLessThanOrEqual(0);
      await page.setViewportSize(size);
    });
  }
  expect([...elsewhere]).toEqual([]);
});

test('the logo leads to the home screen, and a task that was not saved is not lost on the way', async ({ page, data, isMobile }) => {
  const user = await data.addUser();
  await signInHome(page, user);
  await page.goto('/settings/about');
  await page.getByRole('main').getByRole('link', { name: /^הלוגו של מחרכך/ }).click();
  await expect(page).toHaveURL('/');
  if (isMobile) return; // on a phone the navigation has no logo
  const logo = page.getByRole('link', { name: 'מחרכך, לעמוד הראשי' });
  await page.goto('/calendar?view=week');
  await logo.click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');
  await page.goto('/tasks/new');
  await page.getByLabel('שם המשימה').fill('לא נשמר');
  await logo.click();
  await expect(page.getByRole('dialog', { name: 'עוד לא שמרתם את המשימה' })).toBeVisible();
});
