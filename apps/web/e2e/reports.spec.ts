import { test, expect } from '@playwright/test';
import { gotoAuthed } from './helpers';

/**
 * Phase 8 — Reports: the list of reports, a report's table, switching between reports and tables on a phone-width
 * screen load without layout break. /reports opens on a list of report cards; a report opens on its own, headed by
 * its name, with a back link ("All reports") and a report switcher.
 */
test.describe('reports page (Phase 8)', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAuthed(page, '/reports');
    await expect(page.getByRole('heading', { level: 1, name: 'Reports', exact: true })).toBeVisible();
  });

  test('loads the low-stock report with its data table', async ({ page }) => {
    await page.getByRole('button', { name: /^Low stock/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Low stock', exact: true })).toBeVisible();
    const table = page.locator('table').first();
    await expect(table).toBeVisible({ timeout: 25_000 });
    await expect(table.locator('tbody tr').first()).toBeVisible({ timeout: 25_000 });
  });

  test('switches reports without losing the page shell', async ({ page }) => {
    await page.getByRole('button', { name: /^Low stock/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Low stock', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Switch report' }).click();
    await page.getByRole('option', { name: 'Goods receipts' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Goods receipts', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'All reports' })).toBeVisible();
    await expect(page.locator('table').first()).toBeVisible({ timeout: 25_000 });
  });

  test('report tables scroll horizontally on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: /^Low stock/ }).click();
    // The shared table component wraps every table in its own scroll container.
    const scrollWrap = page.locator('.table-scroll').first();
    await expect(scrollWrap).toBeVisible({ timeout: 20_000 });
    const metrics = await scrollWrap.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    // The table is wider than its box on a phone screen, so it scrolls sideways inside it.
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  });
});
