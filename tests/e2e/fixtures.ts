import { randomUUID } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import { asUser, createPool, type Db } from '../../server/db';
import { hashPassword } from '../../server/password';
import { E2E_DATABASE_URL } from '../../playwright.config';
import { PRIVACY_VERSION, TERMS_VERSION } from '../../shared/legal';

export type TestUser = { id: string; email: string; password: string };
type NewUser = { name?: string; consented?: boolean; onboardingDone?: boolean; role?: 'user' | 'admin' };
export type TaskRow = { id: string; title: string; due_date: string | null; scheduled_date: string | null; scheduled_start: string | null; category_id: string | null; deleted_at: string | null };

/** Prepares and inspects data directly in the test database; the page itself uses only the real server. */
export class TestData {
  constructor(private readonly pool: Db) {}

  /** Every test gets its own accounts, so tests can run side by side. */
  async addUser({ name, consented = true, onboardingDone = true, role = 'user' }: NewUser = {}): Promise<TestUser> {
    const email = `u-${randomUUID()}@example.com`;
    const password = 'pass-12345';
    const meta = {
      full_name: name,
      timezone: 'Asia/Jerusalem',
      ...(consented && { terms_version: TERMS_VERSION, privacy_version: PRIVACY_VERSION, adult_confirmed: true }),
    };
    const { rows } = await this.pool.query<{ id: string }>(
      'insert into auth.users (email, password_hash, role, raw_user_meta_data) values ($1, $2, $3, $4) returning id',
      [email, await hashPassword(password), role, JSON.stringify(meta)],
    );
    const id = rows[0]?.id ?? '';
    await this.pool.query('update public.profiles set onboarding_done = $2 where id = $1', [id, onboardingDone]);
    return { id, email, password };
  }

  addTask(user: TestUser, fields: Record<string, unknown> & { title: string }): Promise<TaskRow> {
    return asUser(this.pool, user.id, async (tx) => {
      const { rows } = await tx.query<TaskRow>('select * from public.task_save(null, $1, null, $2)', [JSON.stringify(fields), randomUUID()]);
      return rows[0] as TaskRow;
    });
  }

  /** As if the due date was chosen long ago: a new one cannot be in the past. */
  async makeOverdue(user: TestUser): Promise<void> {
    await this.pool.query(`update public.tasks set due_date = '2026-01-01' where owner_id = $1`, [user.id]);
  }

  async tasks(user: TestUser): Promise<TaskRow[]> {
    return (await this.pool.query<TaskRow>('select * from public.tasks where owner_id = $1 order by created_at', [user.id])).rows;
  }

  async categoryId(user: TestUser, name: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>('select id from public.categories where user_id = $1 and name = $2', [user.id, name]);
    return rows[0]?.id ?? '';
  }

  async one<T>(sql: string, params: unknown[]): Promise<T | undefined> {
    return (await this.pool.query(sql, params)).rows[0] as T | undefined;
  }
}

export const test = base.extend<object, { data: TestData }>({
  data: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructuring form
    async ({}, use) => {
      const pool = createPool(E2E_DATABASE_URL);
      await use(new TestData(pool));
      await pool.end();
    },
    { scope: 'worker' },
  ],
});
export { expect };

export async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/auth');
  await page.getByLabel('אימייל').fill(user.email);
  await page.getByLabel('סיסמה').fill(user.password);
  await page.getByRole('button', { name: 'התחברות', exact: true }).last().click();
}

/** Signs in and waits for the home screen. */
export async function signInHome(page: Page, user: TestUser) {
  await signIn(page, user);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('טוב');
}

export const nav = (page: Page) => page.getByRole('navigation', { name: 'ניווט ראשי' }).filter({ visible: true });
