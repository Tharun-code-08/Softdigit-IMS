import type { Page } from '@playwright/test';
import { confirmIfAsked, expect, open, pick, saves, test, today } from './support';

/**
 * Every Accounting form filled in the browser and accepted by the server. They run in order: later forms use what
 * earlier ones made (the bank account's ledger, the categories, the recurring journal).
 */
test.describe.configure({ mode: 'serial' });

const run = String(Date.now()).slice(-6);

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true }).first();
const fill = (page: Page, name: string, value: string) => field(page, name).fill(value);
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();

async function twoLines(page: Page, amount: string) {
  await pick(page, 'Line 1 account', /Cost of Goods/);
  await pick(page, 'Line 1 shop', 1);
  await pick(page, 'Line 2 account', /1121/);
  await pick(page, 'Line 2 shop', 1);
  await fill(page, 'Line 1 debit', amount);
  await fill(page, 'Line 2 credit', amount);
}

test('chart of accounts: a new ledger', async ({ page }) => {
  await open(page, '/accounting/chart');
  await click(page, 'New account');
  await pick(page, 'Group', /expenses/i);
  await fill(page, 'Account code', `9${run.slice(-4)}`);
  await fill(page, 'Account name', `Browser Expense ${run}`);
  await saves(page, () => click(page, 'Add account'));
});

test('journal: post, then cancel it', async ({ page }) => {
  await open(page, '/accounting/journals/new');
  await twoLines(page, '500');
  await saves(page, () => click(page, 'Post'));
  await open(page, '/accounting/journals');
  await page.locator('tbody tr', { hasText: 'Posted' }).first().locator('a').first().click();
  await click(page, 'Cancel entry');
  await page.getByLabel('Why is it being cancelled?').fill('Browser test');
  await saves(page, () => click(page, 'Cancel entry'));
});

test('dimension', async ({ page }) => {
  await open(page, '/accounting/dimensions');
  await click(page, 'New dimension');
  await fill(page, 'Dimension name', `Project ${run}`);
  await saves(page, () => click(page, 'Add dimension'));
});

test('payment terms', async ({ page }) => {
  await open(page, '/accounting/payment-terms');
  await click(page, 'New terms');
  await fill(page, 'Terms name', `Net 7 ${run}`);
  await saves(page, () => click(page, /^(save|add|create)( terms)?$/i));
});

test('mode of payment', async ({ page }) => {
  await open(page, '/accounting/modes-of-payment');
  await click(page, 'New mode');
  await fill(page, 'Mode name', `UPI ${run}`);
  await pick(page, 'Mode account', 1);
  await saves(page, () => click(page, /^(save|add)/i));
});

test('bank account', async ({ page }) => {
  await open(page, '/accounting/banking');
  await click(page, 'New bank account');
  await fill(page, 'Bank name', 'HDFC Bank');
  await fill(page, 'Account number', `50100${run}`);
  await fill(page, 'IFSC', 'HDFC0000123');
  await pick(page, 'Ledger', /1121/);
  // The ledger can belong to one bank account only, so a second run of the suite is told so.
  await saves(page, () => click(page, 'Add bank account'));
});

test('bank statement: import a file, then match it', async ({ page }) => {
  const day = today().split('-').reverse().join('/');
  const statement = `Date,Narration,Reference,Withdrawal,Deposit,Balance\n${day},Bank charges,CHG${run},250.00,,9750.00\n${day},Customer receipt,UTR${run},,1000.00,10750.00\n`;
  await open(page, '/accounting/banking');
  await field(page, 'Statement file').setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(statement) });
  await saves(page, () => click(page, /^import/i));
  await open(page, '/accounting/banking/reconcile');
  await saves(page, () => click(page, /match automatically|auto.?match/i));
});

test('receive money against an invoice', async ({ page }) => {
  await open(page, '/accounting/payment-entries/new');
  await pick(page, 'Customer', /Browser Test Customer/);
  await fill(page, 'Amount', '4000');
  await click(page, 'Allocate oldest first');
  await saves(page, () => click(page, 'Record receipt'));
});

test('pay a supplier bill', async ({ page }) => {
  await open(page, '/accounting/payment-entries/new');
  await click(page, 'Paid to a supplier');
  await pick(page, 'Supplier', /Browser Test Supplier/);
  await fill(page, 'Amount', '2000');
  await click(page, 'Allocate oldest first');
  await saves(page, () => click(page, /record payment|submit for approval/i));
});

test('exchange rate', async ({ page }) => {
  await open(page, '/accounting/exchange-rates');
  await click(page, 'Enter a rate');
  await pick(page, 'Rate currency', /USD/);
  await fill(page, 'Rate', '83.25');
  await saves(page, () => click(page, 'Save rate'));
});

test('cheque layout', async ({ page }) => {
  await open(page, '/accounting/banking/cheques');
  await click(page, 'Add a layout');
  await fill(page, 'Layout name', `HDFC cheque ${run}`);
  await pick(page, 'Layout bank account', 1);
  await saves(page, () => click(page, /^(save|add)( layout)?$/i));
});

test('bank guarantee', async ({ page }) => {
  await open(page, '/accounting/banking/guarantees');
  await click(page, 'Record a guarantee');
  await fill(page, 'Guarantee number', `BG-${run}`);
  await fill(page, 'Issuing bank', 'HDFC Bank');
  await fill(page, 'Beneficiary', 'State PWD');
  await fill(page, 'Guarantee amount', '50000');
  await fill(page, 'Issued on', today());
  await fill(page, 'Expires on', '2028-12-31');
  await saves(page, () => page.getByRole('button', { name: /^(save|record)( guarantee)?$/i }).last().click());
});

test('fiscal years: lock a month, reopen it, add the next year', async ({ page }) => {
  await open(page, '/accounting/fiscal-years');
  await saves(page, () => click(page, 'Lock'));
  await saves(page, () => click(page, /^(unlock|reopen)$/i));
  const next = page.getByRole('button', { name: 'Add next fiscal year' });
  if (await next.isEnabled().catch(() => false)) await saves(page, () => next.click());
});

test('assets: categories and a draft', async ({ page }) => {
  await open(page, '/accounting/assets');
  const usual = page.getByRole('button', { name: 'Add the usual categories' });
  if (await usual.isVisible()) await saves(page, () => usual.click());
  await click(page, 'New asset');
  await fill(page, 'Asset name', `Laptop ${run}`);
  await pick(page, 'Asset category', 1);
  await pick(page, 'Asset shop', 1);
  await fill(page, 'Purchase date', today());
  await fill(page, 'Asset cost', '60000');
  await saves(page, () => click(page, 'Save draft'));
});

test('budget draft', async ({ page }) => {
  await open(page, '/accounting/budgets');
  await click(page, 'New budget');
  await pick(page, 'Budget cost center', 1);
  await pick(page, 'Line 1 account', /Cost of Goods|Rent/);
  await fill(page, 'Line 1 amount', '120000');
  await saves(page, () => click(page, 'Add draft'));
});

test('recurring journal: create and run', async ({ page }) => {
  await open(page, '/accounting/recurring-journals');
  await click(page, 'New recurring journal');
  await fill(page, 'Recurring journal name', `Monthly rent ${run}`);
  await fill(page, 'First date', today());
  await twoLines(page, '900');
  await saves(page, () => page.getByRole('button', { name: /^(save|create)/i }).last().click());
  await saves(page, () => click(page, 'Run what is due'));
});

test('subscription plan', async ({ page }) => {
  await open(page, '/accounting/subscriptions');
  await click(page, 'New plan');
  await fill(page, 'Plan name', `Support ${run}`);
  await fill(page, 'Plan price', '1500');
  await saves(page, () => click(page, 'Save plan'));
});

test('share register: a class and a holder', async ({ page }) => {
  await open(page, '/accounting/shares');
  await click(page, 'New class');
  await fill(page, 'Class name', `Equity ${run}`);
  await fill(page, 'Face value', '10');
  await fill(page, 'Authorised shares', '10000');
  await saves(page, () => click(page, 'Save class'));
  await click(page, 'New shareholder');
  await fill(page, 'Shareholder name', `Asha Kumar ${run}`);
  await saves(page, () => click(page, 'Save shareholder'));
});

test('custom statement from the sample', async ({ page }) => {
  await open(page, '/accounting/reports/custom-statements');
  const sample = page.getByRole('button', { name: 'Add the sample profit and loss' });
  test.skip(!(await sample.isVisible()), 'the sample was added by an earlier run');
  await saves(page, () => sample.click());
});

test('company group', async ({ page, problems }) => {
  problems.allow(/404 GET .*\/group\//);
  await open(page, '/accounting/group');
  test.skip(!(await field(page, 'Group name').isVisible()), 'the company already has a group');
  await fill(page, 'Group name', `Group ${run}`);
  await saves(page, () => click(page, 'Make group'));
});

test('ledger health run', async ({ page }) => {
  await open(page, '/accounting/health');
  await saves(page, () => click(page, 'Run now'));
  await confirmIfAsked(page);
  await expect(page.getByRole('main')).toContainText(/Trial balance|debits equal credits|balanced/i);
});
