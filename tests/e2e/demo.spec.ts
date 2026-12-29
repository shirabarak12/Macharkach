import type { Locator, Page } from '@playwright/test';
import { fillDemo } from '../../server/demo-data';
import { createPool } from '../../server/db';
import { PARTICIPANTS } from '../../server/seed';
import { E2E_DATABASE_URL } from '../../playwright.config';
import { expect, nav, signInHome, test, type TestUser } from './fixtures';
import { button, inDays, main, setHours, shot, toast, wellBuilt } from './helpers';

test('stage 11 – the presentation (docs/demo.md) on the demo data, from the start to the end', async ({ page, browser, data, isMobile }) => {
  test.skip(isMobile, 'the four demo accounts exist once, so one run at a time');
  test.setTimeout(120_000);
  const users = new Map<string, TestUser>();
  for (const p of PARTICIPANTS) {
    await data.one('update auth.users set email = $2 where email = $1', [p.email, `old-${Date.now()}-${p.email}`]);
    const user = await data.addUser({ name: p.name });
    await data.one('update auth.users set email = $2 where id = $1', [user.id, p.email]);
    users.set(p.name, { ...user, email: p.email });
  }
  const dana = users.get('דנה') as TestUser;
  const noam = users.get('נועם') as TestUser;
  await data.addTask(dana, { title: 'משימה ישנה' });
  const other = await data.addUser();
  await data.addTask(other, { title: 'של מישהו אחר' });
  const pool = createPool(E2E_DATABASE_URL);
  await fillDemo(pool);
  await fillDemo(pool); // again before the next rehearsal
  await pool.end();
  expect((await data.tasks(other)).map((t) => t.title)).toEqual(['של מישהו אחר']);
  expect((await data.tasks(dana)).filter((t) => ['משימה ישנה', 'לסדר את הארון'].includes(t.title))).toHaveLength(1);

  // Home
  await signInHome(page, dana);
  await expect(page.getByTestId('today-list')).toContainText('לסיים את המצגת לפגישה');
  await shot(page, 'demo-home');
  await wellBuilt(page);
  // From a mess to order
  await main(page).getByRole('link', { name: 'מתחילים לכתוב' }).click();
  await main(page).getByLabel('מה יש בראש?').fill('מחר ב-10 רופא שיניים, לקנות מתנה לאמא, דחוף. לקנות את החלב. אולי ללמוד גיטרה');
  await button(page, 'סידור לרשימה').click();
  await button(page, /^אישור ושמירה/).click();
  await toast(page, 'נשמרו 3 משימות ופתק אחד.');
  // A planned day. Tomorrow, so that it works at any hour.
  await page.goto(`/planning?day=${inDays(1)}`);
  await button(page, 'הצעה לסדר היום').click();
  await expect(page.getByTestId('plan')).toContainText('לשלם חשבון חשמל');
  await shot(page, 'demo-plan');
  await button(page, /^אישור ושיבוץ/).click();
  await expect(page).toHaveURL(/\/calendar\?view=day/);
  await page.goto('/calendar?view=week');
  await expect(main(page).getByText('פגישת צוות').first()).toBeVisible();
  await shot(page, 'demo-week');
  // A task that keeps moving. It goes back to today first, because the plan above took it.
  await data.one(`update public.tasks set scheduled_date = $2, scheduled_start = null, scheduled_end = null where owner_id = $1 and title = 'לסדר את הארון'`, [dana.id, inDays(0)]);
  await page.goto('/');
  await main(page).getByRole('link', { name: 'מחרכך: לסדר את הארון' }).click();
  await expect(main(page)).toContainText('המשימה הזאת נדחתה כבר 3 פעמים');
  await button(page, /^אישור הדחייה/).click();
  await toast(page, 'המשימה עברה.');
  // Two people
  const second = await (await browser.newContext()).newPage();
  await signInHome(second, noam);
  await nav(page).getByRole('link', { name: 'קבוצות' }).click();
  await main(page).getByRole('link', { name: /הבית שלנו/ }).click();
  await button(page, 'עריכה והקצאה: לקנות חלב ולחם').click();
  await page.getByLabel('אחראי').selectOption({ label: 'נועם' });
  await button(page, 'שמירה').first().click();
  await second.getByRole('button', { name: 'אישור: לקנות חלב ולחם' }).click();
  await expect(main(page).getByRole('listitem').filter({ hasText: 'לקנות חלב ולחם' })).toContainText('אצל נועם');
  await shot(page, 'demo-group');
  // Progress, with a full week behind
  await page.goto('/progress');
  await main(page).getByText('שבוע שעבר').click();
  await expect(main(page)).toContainText('הושלמו');
  await shot(page, 'demo-progress');
  await wellBuilt(page);
});

/** Presses Tab until this element has the focus, and checks that a person can see where they are. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press('Tab');
    if (!(await target.evaluate((e) => e === document.activeElement))) continue;
    const seen = await target.evaluate((e) => {
      const ringed = [e, ...(e.closest('label') ? [e.closest('label') as Element] : [])].some((x) => getComputedStyle(x).outlineStyle !== 'none');
      const r = e.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, Math.min(r.top + r.height / 2, innerHeight - 1));
      return { ringed, uncovered: !!top && (e.contains(top) || top.contains(e)) };
    });
    expect(seen).toEqual({ ringed: true, uncovered: true });
    return;
  }
  throw new Error(`the keyboard does not reach ${String(target)}`);
}
const press = async (page: Page, target: Locator, key = 'Enter') => {
  await tabTo(page, target);
  await page.keyboard.press(key);
};

test('stage 11 – the main path with a keyboard only: sign in, sort, plan, complete, postpone, share', async ({ page, data }) => {
  test.setTimeout(120_000);
  const user = await data.addUser();
  await setHours(data, user, '08:00', '20:00');
  await data.addTask(user, { title: 'לכתוב סיכום', scheduled_date: inDays(0) });
  await page.goto('/auth');
  await tabTo(page, page.getByLabel('אימייל'));
  await page.keyboard.type(user.email);
  await tabTo(page, page.getByLabel('סיסמה'));
  await page.keyboard.type(user.password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');

  await page.goto('/');
  await expect(page.getByTestId('today-list')).toBeVisible();
  await press(page, page.getByRole('link', { name: 'דילוג לתוכן' }));
  await expect(page.locator('#main')).toBeFocused();
  await press(page, main(page).getByRole('link', { name: 'מתחילים לכתוב' }));
  const text = main(page).getByLabel('מה יש בראש?');
  await expect(text).toBeVisible();
  if (!(await text.evaluate((e) => e === document.activeElement))) await tabTo(page, text);
  await page.keyboard.type('לקנות מתנה לאמא, דחוף. לקנות את החלב');
  await press(page, button(page, 'סידור לרשימה'));
  await press(page, main(page).getByRole('checkbox', { name: 'לשמור: לקנות חלב' }), 'Space');
  await press(page, button(page, /^אישור ושמירה/));
  await toast(page, 'נשמר');

  await page.goto(`/planning?day=${inDays(1)}`);
  await press(page, button(page, 'הצעה לסדר היום'));
  await press(page, button(page, /^אישור ושיבוץ/));
  await expect(page).toHaveURL(/\/calendar\?view=day/);
  expect((await data.tasks(user)).filter((t) => t.scheduled_start)).not.toHaveLength(0);

  await data.addTask(user, { title: 'לשלוח מכתב', scheduled_date: inDays(0) });
  await data.addTask(user, { title: 'לתלות תמונה', scheduled_date: inDays(0) });
  await page.goto('/');
  await press(page, page.getByTestId('today-list').getByRole('checkbox', { name: /: לשלוח מכתב$/ }), 'Space');
  await expect.poll(async () => (await data.one<{ s: string }>(`select status as s from public.tasks where owner_id = $1 and title = 'לשלוח מכתב'`, [user.id]))?.s).toBe('completed');
  await press(page, main(page).getByRole('link', { name: 'מחרכך: לתלות תמונה' }));
  await press(page, button(page, /^אישור הדחייה/));
  await toast(page, 'המשימה עברה.');

  await press(page, nav(page).getByRole('link', { name: 'קבוצות' }));
  await tabTo(page, page.getByLabel('שם הקבוצה'));
  await page.keyboard.type('השכנים');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'השכנים' })).toBeVisible();
});
