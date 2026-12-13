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
];

const SIZES = [
  { width: 1920, height: 1000 },
  { width: 1366, height: 850 },
  { width: 768, height: 1024 },
];

for (const route of ROUTES) {
  test(`${route} opens cleanly`, async ({ page, problems }) => {
    // With no company group the group report asks for one and gets 404; the screen then says how to make a group.
    if (route === '/accounting/reports/group') problems.allow(/404 GET .*\/group\/reports\//);
    await page.setViewportSize(SIZES[0]);
    await open(page, route);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible();
      // Polled: the layout takes a moment to settle after a resize; a lasting overflow still fails.
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `sideways scroll at ${size.width} px`, timeout: 5_000 })
        .toBeLessThanOrEqual(1);
    }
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
