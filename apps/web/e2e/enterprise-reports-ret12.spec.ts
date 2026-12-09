import { test, expect } from '@playwright/test';
import { skipFirstRunTour } from './helpers';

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
    await page.getByRole('combobox', { name: /^Report/ }).selectOption('product-sales');
    // A table when there are sales in the range; the empty state on a fresh database.
    await expect(page.locator('table').first().or(page.getByText('No records match this range.'))).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Manual invoices without sales-order lines|No records match this range/i).last()).toBeVisible({ timeout: 60_000 });
  });

  test('compares stores and drills down into a single store', async ({ page }) => {
    await page.getByRole('combobox', { name: /^Report/ }).selectOption('store-comparison');
    const rowsSection = page.locator('table tbody tr');
    await expect(rowsSection.first()).toBeVisible({ timeout: 60_000 });
    // A store row narrows the report to that store; the page reloads without error.
    // dispatchEvent skips Playwright's stability wait because the table re-renders
    // while the narrowed report streams in; the click itself still lands and the
    // assertions below verify the narrowing took effect.
    await rowsSection.first().dispatchEvent('click');
    // The store picker now names the one store instead of "All stores".
    await expect(page.getByRole('button', { name: /^Stores/ })).not.toHaveText(/All stores/, { timeout: 30_000 });
    await expect(rowsSection.first()).toBeVisible({ timeout: 60_000 });
  });

  test('exports the report as Excel', async ({ page }) => {
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Excel' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.xls$/);
  });
});
