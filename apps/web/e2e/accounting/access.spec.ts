import type { APIRequestContext, Browser } from '@playwright/test';
import { BANK_CODE, expect, open, ownerApi, test, today, type Account } from './support';

/** Who sees Accounting: an accountant, someone without accounting permission, and a company whose plan leaves it out. */

const PASSWORD = 'Browser-Test-Passw0rd!';

async function signedInAs(browser: Browser, request: APIRequestContext, roleName: string) {
  const api = await ownerApi(request);
  const roles = await api.get<{ id: string; name: string }[]>('/users/roles/list');
  const [shop] = await api.get<{ id: string }[]>('/shops');
  const email = `browser-${roleName.toLowerCase()}@example.com`;
  // Kept for the next run: a plan allows only so many users.
  const users = await api.get<{ email: string }[]>('/users');
  if (!users.some((u) => u.email === email)) {
    await api.post('/users', { name: `Browser ${roleName}`, email, password: PASSWORD, roleId: roles.find((r) => r.name === roleName)!.id, shopId: shop.id });
  }

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/login');
  const emailInstead = page.getByRole('button', { name: 'Use email and password instead' });
  await emailInstead.or(page.locator('#email')).first().waitFor();
  if (await emailInstead.isVisible()) await emailInstead.click();
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
  return { context, page, email };
}

async function headersFor(request: APIRequestContext, email: string) {
  const login = await request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } });
  return { Authorization: `Bearer ${((await login.json()) as { data: { accessToken: string } }).data.accessToken}` };
}

test('an accountant posts journals and keeps the books setup, but does not manage users', async ({ browser, request }) => {
  const { context, page, email } = await signedInAs(browser, request, 'ACCOUNTANT');
  await page.goto('/accounting/journals/new');
  await expect(page.getByLabel('Line 1 account', { exact: true })).toBeVisible();
  await context.close();

  const owner = await ownerApi(request);
  const accounts = await owner.get<Account[]>('/accounting/accounts');
  const [shop] = await owner.get<{ id: string }[]>('/shops');
  const headers = await headersFor(request, email);
  const lines = [
    { accountId: accounts.find((a) => a.templateKey === 'cost_of_goods_sold')!.id, debit: 9, shopId: shop.id },
    { accountId: accounts.find((a) => a.code === BANK_CODE)!.id, credit: 9, shopId: shop.id },
  ];
  const draft = await request.post('/api/v1/accounting/journal-entries', { headers, data: { entryType: 'JOURNAL', postingDate: today(), lines } });
  expect(draft.status(), await draft.text()).toBe(201);
  const { id } = ((await draft.json()) as { data: { id: string } }).data;
  const posted = await request.post(`/api/v1/accounting/journal-entries/${id}/submit`, { headers, data: {} });
  expect(posted.status(), await posted.text()).toBe(201);
  // Today's behaviour, an open decision (Q-4 in docs/accounting/test-cases.md): the role carries accounting:close,
  // which covers the chart, the settings and the month locks.
  expect((await request.patch('/api/v1/accounting/settings', { headers, data: { pan: 'AAACW1234K' } })).status()).toBe(200);
  expect((await request.post('/api/v1/users', { headers, data: {} })).status()).toBe(403);
});

test('staff without accounting permission cannot open it, by its address or at the server', async ({ browser, request }) => {
  const { context, page, email } = await signedInAs(browser, request, 'SALES');
  await page.goto('/accounting/journals/new');
  await page.waitForLoadState('networkidle');
  await expect(page.getByLabel('Line 1 account', { exact: true })).toHaveCount(0);
  await context.close();

  const headers = await headersFor(request, email);
  for (const path of ['accounts', 'journal-entries', 'reports/trial-balance', 'bank-accounts']) {
    expect((await request.get(`/api/v1/accounting/${path}`, { headers })).status(), path).toBe(403);
  }
  expect((await request.patch('/api/v1/accounting/settings', { headers, data: { pan: 'AAACW9999K' } })).status()).toBe(403);
});

test('a plan without Accounting shows it locked', async ({ page }) => {
  // What a trial company is told (the server's own refusals are covered by plan-feature-guard.e2e-spec.ts).
  await page.route('**/api/v1/me/config', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: { modules: Record<string, { app: string; usable: boolean; blockedBy: string | null }> } };
    for (const module of Object.values(body.data.modules)) {
      if (module.app === 'accounting') Object.assign(module, { usable: false, blockedBy: 'plan' });
    }
    await route.fulfill({ response, json: body });
  });
  await open(page, '/accounting');
  await expect(page.getByLabel('Not in your plan').first()).toBeVisible();
});
