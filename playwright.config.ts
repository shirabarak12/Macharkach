import { defineConfig, devices } from '@playwright/test';

// E2E runs the production build on the real server and a real, empty PostgreSQL database.
// Locally: DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:e2e
const PORT = 4173;
const databaseUrl = new URL(process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
databaseUrl.pathname = '/macharkach_e2e';
export const E2E_DATABASE_URL = databaseUrl.toString();

export const GOOGLE_TEST_URL = `http://127.0.0.1:${PORT + 2}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    serviceWorkers: 'block',
    trace: 'off',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: 'npx vite build --mode e2e && node tests/e2e/server.mjs',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      DATABASE_URL: E2E_DATABASE_URL,
      PORT: String(PORT),
      SEED_DEMO: 'false',
      // The real AI is never called from tests.
      GEMINI_API_KEY: 'fake-key-for-tests-only',
      GOOGLE_GEMINI_BASE_URL: `http://127.0.0.1:${PORT + 1}`,
      // Neither is the real Google.
      GOOGLE_TEST_URL,
      GOOGLE_CLIENT_ID: 'tests.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'GOCSPX-fake-secret-for-tests',
      VITE_SUPPORT_EMAIL: 'support@example.com',
    },
  },
});
