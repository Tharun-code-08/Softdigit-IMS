import type { Page } from '@playwright/test';
import { expect, open, test } from './support';

/** Every Accounting and Compliance page: it opens, has a heading, prints no broken value and never scrolls sideways. */
const ROUTES = [
  '/accounting',
  '/accounting/assets',
  '/accounting/banking',
  '/accounting/banking/cheques',
  '/accounting/banking/guarantees',
  '/accounting/banking/reconcile',
  '/accounting/banking/rules',
  '/accounting/budgets',
  '/accounting/chart',
  '/accounting/collections',
  '/accounting/deferred',
  '/accounting/dimensions',
  '/accounting/exchange-rates',
  '/accounting/fiscal-years',
  '/accounting/group',
  '/accounting/health',
  '/accounting/invoice-discounting',
  '/accounting/journals',
  '/accounting/journals/new',
  '/accounting/modes-of-payment',
  '/accounting/opening-balances',
  '/accounting/opening-invoices',
  '/accounting/payment-entries',
  '/accounting/payment-entries/new',
  '/accounting/payment-orders',
  '/accounting/payment-terms',
  '/accounting/recurring-journals',
  '/accounting/reports/aging',
  '/accounting/reports/analysis',
  '/accounting/reports/balance-sheet',
  '/accounting/reports/bank-clearance',
  '/accounting/reports/budget-variance',
  '/accounting/reports/cash-flow',
  '/accounting/reports/custom-statements',
  '/accounting/reports/general-ledger',
  '/accounting/reports/group',
  '/accounting/reports/income-tax-depreciation',
  '/accounting/reports/party-balances',
  '/accounting/reports/party-ledger',
  '/accounting/reports/profit-and-loss',
  '/accounting/reports/trial-balance',
  '/accounting/setup',
  '/accounting/shares',
  '/accounting/subscriptions',
  '/compliance',
  '/compliance/gst',
  '/compliance/gst/bills-of-entry',
  '/compliance/gst/einvoicing',
  '/compliance/gst/gstr-2b',
  '/compliance/gst/parties',
  '/compliance/gst/party-tax',
  '/compliance/gst/portal-usage',
  '/compliance/gst/products',
  '/compliance/gst/registers',
  '/compliance/tds',
  '/compliance/tds/26q',
  '/compliance/tds/challans',
  '/compliance/tds/report',
  // The sales and purchase pages that Accounting's Receivables and Payables menus open.
  '/aging',
  '/credit-notes',
  '/invoices',
  '/invoices/new',
  '/landed-costs',
  '/payments',
  '/payments/new',
  '/statements',
  '/store-closing',
  '/supplier-bills',
  '/supplier-payments',
];

const SIZES = [
  { width: 1920, height: 1000 },
  { width: 1366, height: 850 },
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
];

/** Waits for the page to stop scrolling sideways, then lists controls that reach past the screen's edge. */
async function fits(page: Page, width: number) {
  // Polled: the layout takes a moment to settle after a resize; a lasting overflow still fails.
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `sideways scroll at ${width} px`, timeout: 5_000 })
    .toBeLessThanOrEqual(1);
  // A table that scrolls in its own box is fine; anything else past the edge cannot be reached.
  const cutOff = () =>
    page.getByRole('main').evaluate((main) =>
      [...main.querySelectorAll<HTMLElement>('button, input:not([type="hidden"]), textarea, [role="combobox"]')]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => {
          const box = el.getBoundingClientRect();
          if (box.width <= 1 || (box.right <= window.innerWidth + 1 && box.left >= -1)) return false;
          for (let up = el.parentElement; up && up !== main; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX)) return false;
          return true;
        })
        .map((el) => el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || el.outerHTML.slice(0, 80)),
    );
  await expect.poll(cutOff, { message: `controls cut off at ${width} px`, timeout: 5_000 }).toEqual([]);
}

/** A company that never said whether its prices include tax is answered 404 when a sales page asks. */
const PRICE_SETTING = /404 GET .*company-settings\/tax\.pricesIncludeTax/;

/** Forms that open from a button, which the page test does not see. */
const FORMS: [route: string, button: string][] = [
  ['/accounting/banking', 'New bank account'],
  ['/accounting/exchange-rates', 'Enter a rate'],
  ['/accounting/collections', 'Request a payment'],
  ['/accounting/assets', 'New asset'],
  ['/accounting/shares', 'New entry'],
  ['/accounting/budgets', 'New budget'],
  ['/accounting/reports/custom-statements', 'New statement'],
  ['/compliance/gst/bills-of-entry', 'Record a bill of entry'],
  ['/compliance/tds/challans', 'Record a challan'],
  ['/landed-costs', 'New landed cost'],
  ['/supplier-bills', 'Services and expenses'],
];

for (const [route, button] of FORMS) {
  test(`${route}: "${button}" fits a phone and a tablet`, async ({ page, problems }) => {
    problems.allow(PRICE_SETTING);
    await page.setViewportSize(SIZES[1]);
    await open(page, route);
    await page.getByRole('main').getByRole('button', { name: button, exact: true }).first().click();
    for (const size of SIZES.slice(2)) {
      await page.setViewportSize(size);
      await fits(page, size.width);
    }
    await expect(page.getByRole('main').locator('select'), 'plain browser dropdowns').toHaveCount(0);
    // A dropdown's list opens within the screen.
    const dropdown = page.getByRole('main').getByRole('combobox').first();
    if (await dropdown.count()) {
      await dropdown.click();
      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await expect
        .poll(() => list.evaluate((el) => { const box = el.getBoundingClientRect(); return box.left >= -1 && box.right <= window.innerWidth + 1; }), { message: 'list past the screen edge' })
        .toBe(true);
    }
  });
}

for (const route of ROUTES) {
  test(`${route} opens cleanly`, async ({ page, problems }) => {
    problems.allow(PRICE_SETTING);
    // With no company group the group report asks for one and gets 404; the screen then says how to make a group.
    if (route === '/accounting/reports/group') problems.allow(/404 GET .*\/group\/reports\//);
    await page.setViewportSize(SIZES[0]);
    await open(page, route);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible();
      await fits(page, size.width);
    }
    await expect(page.getByRole('main').locator('select'), 'plain browser dropdowns').toHaveCount(0);
    // Every box, dropdown and tick box can be named by a screen reader.
    const unnamed = await page.getByRole('main').evaluate((main) =>
      [...main.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]), select, textarea')]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !(el.labels && el.labels.length))
        .map((el) => el.outerHTML.slice(0, 120)),
    );
    expect(unnamed, 'fields with no label').toEqual([]);
    await expect(page.getByRole('main')).not.toContainText(/something went wrong|\bNaN\b|\bundefined\b|Invalid Date|\[object Object\]/);
  });
}

test('the Ask AI button leaves "Create Invoice" clear', async ({ page, problems }) => {
  problems.allow(PRICE_SETTING);
  await page.setViewportSize(SIZES[0]);
  await open(page, '/invoices/new');
  const bubble = page.getByRole('button', { name: 'Open AI assistant' });
  test.skip((await bubble.count()) === 0, 'AI is off in this workspace');
  const button = page.getByRole('button', { name: 'Create Invoice' });
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect
      .poll(async () => {
        const [a, b] = [await button.boundingBox(), await bubble.boundingBox()];
        return !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      }, { message: `the two overlap at ${size.width} px` })
      .toBe(false);
  }
});
