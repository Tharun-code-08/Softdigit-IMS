import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as setup } from '@playwright/test';
import { adminCredentials, waitForAppShell, writeE2eSession } from '../helpers';
import { BANK_CODE, open, ownerApi, today, type Account } from './support';

const authFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.auth', 'admin.json');

setup.setTimeout(180_000);

setup('sign in', async ({ page }) => {
  await page.goto('/login');
  const cookies = page.getByRole('button', { name: 'Necessary only' });
  if (await cookies.waitFor({ timeout: 3_000 }).then(() => true, () => false)) await cookies.click();
  const emailInstead = page.getByRole('button', { name: 'Use email and password instead' });
  await emailInstead.or(page.locator('#email')).first().waitFor();
  if (await emailInstead.isVisible()) await emailInstead.click();
  const { email, password } = adminCredentials();
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  const [response] = await Promise.all([page.waitForResponse('**/api/v1/auth/login'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
  expect(response.ok()).toBeTruthy();
  const { data } = (await response.json()) as { data: { accessToken: string; user: Record<string, unknown> } };
  writeE2eSession({ accessToken: data.accessToken, user: data.user });
  await page.waitForURL(/\/(dashboard|products)/, { timeout: 30_000 });
  await waitForAppShell(page);
  await page.context().storageState({ path: authFile });
});

/**
 * Takes a freshly seeded company to active books, activating through the screen: an invoice and a bill are left
 * without opening balances, so the dialog has something to ask about. Does nothing to books already active.
 */
setup('set up and activate the books', async ({ page, request }) => {
  const api = await ownerApi(request);

  const { modules } = await api.get<{ modules: Record<string, { usable: boolean }> }>('/me/config');
  expect(modules.accounting?.usable, 'Accounting is not usable for this company: give it a paid plan (README.md)').toBe(true);

  const status = await api.get<{ books: string }>('/accounting/status');
  if (status.books === 'ACTIVE') return;
  if (status.books === 'NOT_SET_UP') await api.post('/accounting/setup');
  await api.patch('/accounting/settings', { pan: 'AAACW1234K' });
  let accounts = await api.get<Account[]>('/accounting/accounts');
  if (!accounts.some((a) => a.code === BANK_CODE)) {
    const group = accounts.find((a) => a.templateKey === 'bank_accounts')!;
    await api.post('/accounting/accounts', { parentId: group.id, code: BANK_CODE, name: 'HDFC Current Account', accountType: 'BANK' });
    accounts = await api.get<Account[]>('/accounting/accounts');
  }

  const [shop] = await api.get<{ id: string }[]>('/shops');
  // Found again when an earlier run stopped half way.
  const customer =
    (await api.get<{ id: string; customerName: string }[]>('/customers')).find((c) => c.customerName === 'Browser Test Customer') ??
    (await api.post<{ id: string }>('/customers', { customerName: 'Browser Test Customer', shopId: shop.id }));
  const supplier =
    (await api.get<{ id: string; supplierName: string }[]>('/suppliers')).find((s) => s.supplierName === 'Browser Test Supplier') ??
    (await api.post<{ id: string }>('/suppliers', { supplierName: 'Browser Test Supplier' }));
  await api.post('/invoices', { customerId: customer.id, shopId: shop.id, invoiceDate: today(), items: [{ description: 'Consulting', quantity: 2, unitPrice: 5000, gstRate: 0 }] });
  const rent = accounts.find((a) => a.templateKey === 'office_rent') ?? accounts.find((a) => !a.isGroup && a.rootType === 'EXPENSE')!;
  await api.post('/supplier-bills', {
    supplierId: supplier.id,
    shopId: shop.id,
    billDate: today(),
    supplierInvoiceNumber: `BT-${Date.now()}`,
    items: [{ description: 'Office rent', accountId: rent.id, quantity: 1, unitCost: 12000, gstRate: 0 }],
  });

  // Activate on the screen: the missing balances are named, and nothing happens until they are accepted.
  await open(page, '/accounting/setup');
  const advice = page.getByTestId('readiness-opening_balances');
  await expect(advice).toContainText('Owed by customers');
  await expect(advice).toContainText('Owed to suppliers');
  await expect(advice).toContainText('Cash and bank');
  await page.getByRole('button', { name: 'Activate books' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Not in the books yet');
  const activate = dialog.getByRole('button', { name: 'Activate', exact: true });
  await expect(activate).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await activate.click();
  await expect(page.getByText(/Books active from/)).toBeVisible();
});
