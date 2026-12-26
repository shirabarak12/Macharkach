import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, signInHome, test } from './fixtures';

const technical = /Docker|שרת|תקשורת/;
const cut = (page: Page) => page.route('**/api/**', (route) => route.abort());
const restore = (page: Page) => page.unroute('**/api/**');

test('opening the app before the server is ready: it waits and opens by itself, still signed in', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await cut(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'עוד רגע מתחילים' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(technical);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-wait.png` });
  await restore(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב', { timeout: 10_000 });
});

test('losing the connection while writing keeps the text, and saving works afterwards', async ({ page, data }) => {
  await signInHome(page, await data.addUser());
  await page.goto('/tasks/new');
  await page.getByLabel('שם המשימה').fill('לא ללכת לאיבוד');
  await cut(page);
  await page.getByRole('button', { name: 'שמירה' }).click();
  await expect(page.getByText('רגע, מתחברים מחדש')).toBeVisible();
  await expect(page.getByText('השינוי עוד לא נשמר')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(technical);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-lost.png` });
  await restore(page);
  await expect(page.getByText('רגע, מתחברים מחדש')).toBeHidden({ timeout: 10_000 });
  await page.getByRole('button', { name: 'שמירה' }).click();
  await expect(page.getByTestId('task-list')).toContainText('לא ללכת לאיבוד');
});

test('signing in without a connection says so simply', async ({ page, data }) => {
  const user = await data.addUser();
  await page.goto('/auth');
  await page.getByLabel('אימייל').fill(user.email);
  await page.getByLabel('סיסמה').fill(user.password);
  await cut(page);
  await page.getByRole('button', { name: 'התחברות', exact: true }).last().click();
  await expect(page.getByText('הפרטים שכתבת נשארו כאן')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(technical);
});
