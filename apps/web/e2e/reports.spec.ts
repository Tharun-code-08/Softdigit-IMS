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

  // The catalogue lists every report of the workspace, whichever app the report's page belongs to.
  test('lists the reports by area, the tax reports among them', async ({ page }) => {
    for (const area of ['Overview', 'Sales', 'Stock', 'Buying', 'Tax']) {
      await expect(page.getByRole('heading', { level: 2, name: area, exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: /^Low stock/ }).click();
    await expect(page).toHaveURL(/[?&]tab=low-stock/);
    await page.getByRole('button', { name: 'All reports' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Reports', exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/[?&]tab=/);
  });

  test('a tax report opens its own page in Compliance', async ({ page }) => {
    const card = page.locator('[data-report-page="gst-registers"]');
    await expect(card).toContainText('GST registers and returns');
    await expect(card).toContainText('Opens in Compliance');
    await card.click();
    await expect(page).toHaveURL(/\/compliance\/gst\/registers$/);
    await expect(page.getByRole('navigation', { name: 'Compliance navigation' })).toBeVisible();
  });

  test('search finds a report in another app by what it answers', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Search reports' }).fill('gstr-1');
    await expect(page.locator('[data-report-page]')).toHaveCount(1);
    await expect(page.locator('[data-report-page="gst-registers"]')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Stock', exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Stock', exact: true })).toBeVisible();
  });
});
