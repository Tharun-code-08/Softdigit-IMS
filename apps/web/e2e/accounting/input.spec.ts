import type { Page } from '@playwright/test';
import { expect, open, pick, test } from './support';

/** Wrong input: the screen or the server refuses it, and says why. */

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true }).first();
const post = (page: Page) => page.getByRole('button', { name: 'Post', exact: true });

async function startJournal(page: Page) {
  await open(page, '/accounting/journals/new');
  await pick(page, 'Line 1 account', /Cost of Goods/);
  await pick(page, 'Line 1 shop', 1);
  await pick(page, 'Line 2 account', /1121/);
  await pick(page, 'Line 2 shop', 1);
}

test('a blank journal shows no error', async ({ page }) => {
  await open(page, '/accounting/journals/new');
  await expect(post(page)).toBeDisabled();
  await expect(page.getByTestId('journal-problem')).toHaveCount(0);
});

test('an unbalanced journal cannot be posted', async ({ page }) => {
  await startJournal(page);
  await field(page, 'Line 1 debit').fill('500');
  await field(page, 'Line 2 credit').fill('499');
  await expect(page.getByTestId('journal-problem')).toContainText('differ by 1.00');
  await expect(post(page)).toBeDisabled();
});

test('one line with an amount is not an entry', async ({ page }) => {
  await open(page, '/accounting/journals/new');
  await field(page, 'Line 1 debit').fill('500');
  await expect(post(page)).toBeDisabled();
  await expect(page.getByTestId('journal-problem')).toBeVisible();
});

test('0.1 and 0.2 balance 0.30', async ({ page }) => {
  await startJournal(page);
  await field(page, 'Line 1 debit').fill('0.30');
  await field(page, 'Line 2 credit').fill('0.1');
  await page.getByRole('button', { name: 'Add line' }).click();
  await pick(page, 'Line 3 account', /1121/);
  await pick(page, 'Line 3 shop', 1);
  await field(page, 'Line 3 credit').fill('0.2');
  await expect(post(page)).toBeEnabled();
});

test('a negative amount is refused with a message, not turned positive', async ({ page }) => {
  await startJournal(page);
  await field(page, 'Line 1 debit').fill('-5');
  await expect(field(page, 'Line 1 debit')).toHaveValue('');
  await expect(page.getByText('Amounts cannot be negative. Enter a positive figure.')).toBeVisible();
});

test('a second account with a used code is refused', async ({ page, problems }) => {
  problems.allow(/409 POST .*\/accounting\/accounts/);
  await open(page, '/accounting/chart');
  await page.getByRole('button', { name: 'New account' }).click();
  await pick(page, 'Group', /expenses/i);
  await field(page, 'Account code').fill('1121');
  await field(page, 'Account name').fill('Duplicate');
  const refused = page.waitForResponse((r) => r.url().endsWith('/accounting/accounts') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Add account' }).click();
  expect((await refused).status()).toBe(409);
  await expect(page.locator('[data-sonner-toast]')).toContainText(/code|1121/i);
});

for (const report of ['trial-balance', 'profit-and-loss']) {
  test(`${report}: a From date after the To date is explained`, async ({ page, problems }) => {
    problems.allow(/400 GET .*\/reports\//);
    await open(page, `/accounting/reports/${report}`);
    await field(page, 'From').fill('2026-12-31');
    await field(page, 'To').fill('2026-04-01');
    await expect(page.getByText(/The From date is after the To date|The end date is before the start date/)).toBeVisible();
  });
}
