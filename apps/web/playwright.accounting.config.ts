import { defineConfig, devices } from '@playwright/test';

/**
 * The Accounting browser suite, kept apart from playwright.config.ts: it activates a company's books, which cannot be
 * undone, so it runs against a throwaway database. How to run it: e2e/accounting/README.md.
 */
export default defineConfig({
  testDir: './e2e/accounting',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/accounting' }]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5200',
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /acc\.setup\.ts/, fullyParallel: false },
    {
      name: 'accounting',
      testMatch: /\.spec\.ts/,
      use: { storageState: 'e2e/.auth/admin.json' },
      dependencies: ['setup'],
    },
  ],
});
