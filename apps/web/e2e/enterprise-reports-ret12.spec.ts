import { test, expect, type APIRequestContext } from '@playwright/test';
import { apiAuthHeaders, skipFirstRunTour } from './helpers';

/**
 * The store comparison lists a store once it has a sale, purchase or credit in the period, and the seeded database
 * has none. This gives the headquarters store one sale (a walk-in invoice with a service line) through the API,
 * unless the report already has rows, so there is a store to compare and drill into.
 */
async function ensureStoreActivity(request: APIRequestContext) {
  const headers = await apiAuthHeaders(request);
  const comparison = await request.get('/api/v1/reports/enterprise', { headers, params: { type: 'store-comparison' } });
  expect(comparison.ok()).toBeTruthy();
  const body = (await comparison.json()) as { data: { data: { rows: { rows: unknown[] } } } };
  if (body.data.data.rows.rows.length > 0) return;
  const sale = await request.post('/api/v1/invoices', {
    headers,
    data: { walkIn: true, walkInName: 'E2E walk-in', items: [{ description: 'E2E store comparison sale', quantity: 1, unitPrice: 100, gstRate: 0 }] },
  });
  expect(sale.ok()).toBeTruthy();
}

/**
 * RET-12 - enterprise store-wise consolidated reports page: consolidated
 * dashboard KPIs, product sales table, store comparison drill-down and the
 * Excel export path all run against the real API.
 */
test.describe('enterprise consolidated reports (RET-12)', () => {
  test.beforeEach(async ({ page }) => {
    await skipFirstRunTour(page);
    await page.goto('/reports/enterprise');
    await expect(page.getByRole('heading', { level: 1, name: 'Enterprise reports' })).toBeVisible({ timeout: 30_000 });
  });

  test('shows a consolidated-dashboard KPI grid', async ({ page }) => {
    await expect(page.getByText('Consolidated KPIs')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Net sales \(INR\)/).first()).toBeVisible({ timeout: 60_000 });
  });

  test('runs the product-sales report against invoice facts', async ({ page }) => {
    // Choosing a report runs it; there is no separate Run button.
    await page.getByRole('combobox', { name: /^Report/ }).selectOption('product-sales');
    // A table when there are sales in the range; the empty state on a fresh database.
    await expect(page.locator('table').first().or(page.getByText('No records match this range.'))).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Manual invoices without sales-order lines|No records match this range/i).last()).toBeVisible({ timeout: 60_000 });
  });

  test('compares stores and drills down into a single store', async ({ page, request }) => {
    await ensureStoreActivity(request);
    await page.getByRole('combobox', { name: /^Report/ }).selectOption('store-comparison');
    const rowsSection = page.locator('table tbody tr');
    await expect(rowsSection.first()).toBeVisible({ timeout: 60_000 });
    // A store's first cell is a "Show only <store>" button: it narrows the report to that store, and the page
    // reloads without error. The store picker then names that store instead of "All stores".
    const showOnly = page.getByRole('button', { name: /^Show only / }).first();
    const store = ((await showOnly.getAttribute('aria-label')) ?? '').replace(/^Show only /, '');
    expect(store).not.toBe('');
    await showOnly.click();
    await expect(page.getByRole('button', { name: /^Stores/ })).toHaveText(store, { timeout: 30_000 });
    await expect(rowsSection.first()).toBeVisible({ timeout: 60_000 });
  });

  test('exports the report as Excel', async ({ page }) => {
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Excel' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.xls$/);
  });
});
