import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { addDays, utcToZoned } from '../../shared/zoned';
import { expect, test, type TestData, type TestUser } from './fixtures';

export const TZ = 'Asia/Jerusalem';
export const today = (tz = TZ) => utcToZoned(new Date().toISOString(), tz).day;
export const inDays = (n: number, tz = TZ) => addDays(today(tz), n);
export const main = (page: Page) => page.getByRole('main');
export const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name });
export const toast = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();

export const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
};

/** No sideways scrolling, and no accessibility findings in light and in dark. */
export const wellBuilt = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations).toEqual([]);
  }
};

/** Moves the user to a place where it is a little after eight in the morning now, so a test of "today" works at any hour. */
export async function liveInTheMorning(data: TestData, user: TestUser): Promise<string> {
  const offset = ((8 - new Date().getUTCHours() + 36) % 24) - 12;
  const tz = offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`; // the sign is reversed in these names
  await data.one('update public.preferences set timezone = $2 where user_id = $1', [user.id, tz]);
  return tz;
}

export const setHours = (data: TestData, user: TestUser, from: string, to: string) =>
  data.one(`insert into public.availability (user_id, weekday, kind, start_local, end_local) select $1, d, 'available', $2, $3 from generate_series(0, 6) d`, [user.id, from, to]);
