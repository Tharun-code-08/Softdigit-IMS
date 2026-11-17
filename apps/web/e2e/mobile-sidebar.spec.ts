import { test, expect } from '@playwright/test';
import { gotoAuthed } from './helpers';

/**
 * Mobile: the app's sidebar (apps plan S3), switching apps, and short-screen access.
 */
test.describe('mobile sidebar', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await gotoAuthed(page, '/dashboard');
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard', exact: true })).toBeVisible();
  });

  test("shows Inventory's sections and routes to Purchase Orders", async ({ page }) => {
    await page.getByRole('button', { name: 'Open navigation' }).click();

    const sidebar = page.locator('aside.sidebar');
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId('app-switcher')).toHaveAccessibleName('Inventory: switch app');
    for (const section of ['Overview', 'Catalog', 'Stock', 'Buying', 'Selling', 'Parties', 'Reports']) {
      await expect(sidebar.getByRole('group', { name: section, exact: true })).toBeVisible();
    }
    // Billing documents live in Accounting.
    await expect(sidebar.getByRole('button', { name: 'Customer bills', exact: true })).toHaveCount(0);

    await sidebar.getByRole('group', { name: 'Buying', exact: true }).getByRole('button', { name: 'Purchase orders', exact: true }).click();
    await expect(page).toHaveURL(/\/purchase-orders/);
    await expect(sidebar).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('heading', { level: 1, name: 'Purchase Orders', exact: true })).toBeVisible();
  });

  test('switches to Accounting from the launcher', async ({ page }) => {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.locator('aside.sidebar').getByTestId('app-switcher').click();
    const launcher = page.getByTestId('app-launcher');
    await expect(launcher).toBeVisible();
    await launcher.getByRole('button', { name: /^Accounting/ }).click();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.locator('aside.sidebar').getByTestId('app-switcher')).toHaveAccessibleName('Accounting: switch app');
  });

  test('navigation remains usable on short mobile screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 540 });
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await expect(nav).toBeVisible();

    const metrics = await nav.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
    expect(metrics.scrollHeight).toBeGreaterThanOrEqual(metrics.clientHeight);
    const last = nav.getByRole('button', { name: 'Enterprise reports', exact: true });
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await expect(page).toHaveURL(/\/reports\/enterprise$/);
  });
});
