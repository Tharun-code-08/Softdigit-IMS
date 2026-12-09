import { test, expect } from '@playwright/test';
import { gotoAuthed } from './helpers';

/**
 * Mobile: the simple sidebar in its drawer, direct navigation, and short-screen access.
 */
test.describe('mobile sidebar', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await gotoAuthed(page, '/dashboard');
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true })).toBeVisible();
  });

  test('shows the fixed entries and opens Buying, then Receive stock', async ({ page }) => {
    await page.getByRole('button', { name: 'Open navigation' }).click();

    const sidebar = page.locator('aside.sidebar');
    await expect(sidebar).toBeVisible();
    const nav = sidebar.getByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'More tools']) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
    // Reports is its own app, opened from the launcher; it is not an Inventory sidebar entry.
    await expect(nav.getByRole('link', { name: 'Reports', exact: true })).toHaveCount(0);

    await nav.getByRole('link', { name: 'Buying', exact: true }).click();
    await expect(page).toHaveURL(/\/tools\?section=buying$/);
    await expect(sidebar).toHaveAttribute('aria-hidden', 'true');
    // The tool tile (the section tabs in the header link there too).
    await page.locator('a.tool-link[data-tool-id="goods-receipts"]').click();
    await expect(page).toHaveURL(/\/goods-receipts$/);
  });

  test('Stock opens the stock overview directly', async ({ page }) => {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.locator('aside.sidebar').getByRole('link', { name: 'Stock', exact: true }).click();
    await expect(page).toHaveURL(/\/warehouse$/);
  });

  test('navigation remains usable on short mobile screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 540 });
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav).toBeVisible();
    const last = nav.getByRole('link', { name: 'More tools', exact: true });
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await expect(page).toHaveURL(/\/tools$/);
  });
});
