import { test, expect, type Page } from '@playwright/test';
import { gotoAuthed } from './helpers';

/**
 * The app launcher (apps plan S18): the header button opens "Your applications", each tile opens its app's home
 * page, the current app is marked, and a page opened directly lands in its own app's navigation. Uses Inventory and
 * Admin, which every company has (the e2e user is the seed owner).
 */
test.describe('app launcher', () => {
  const openLauncher = async (page: Page) => {
    await page.getByRole('button', { name: 'Open application launcher' }).click();
    const dialog = page.getByRole('dialog', { name: 'Your applications' });
    await expect(dialog).toBeVisible();
    return dialog.getByTestId('app-launcher');
  };

  test('lists the apps and moves between them', async ({ page }) => {
    await gotoAuthed(page, '/dashboard');

    let launcher = await openLauncher(page);
    const inventory = launcher.getByRole('button', { name: /^Inventory/ });
    const admin = launcher.getByRole('button', { name: /^Admin/ });
    await expect(inventory).toBeVisible();
    await expect(admin).toBeVisible();
    // The dashboard is an Inventory page.
    await expect(inventory).toHaveAttribute('aria-current', 'true');

    await admin.click();
    await expect(page.getByRole('dialog', { name: 'Your applications' })).toBeHidden();
    await expect(page).not.toHaveURL(/\/dashboard$/);
    launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Admin/ })).toHaveAttribute('aria-current', 'true');

    await launcher.getByRole('button', { name: /^Inventory/ }).click();
    await expect(page.getByRole('dialog', { name: 'Your applications' })).toBeHidden();
    launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Inventory/ })).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Escape');
  });

  test('a page opened directly lands in its app, with its section tabs', async ({ page }) => {
    await gotoAuthed(page, '/reports/enterprise');
    const tabs = page.getByRole('navigation', { name: 'Reports navigation' });
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Enterprise reports' })).toHaveAttribute('aria-current', 'page');
    // Only the page's own tab is current (a parent path such as /reports is not).
    await expect(tabs.getByRole('link', { name: 'Reports', exact: true })).not.toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page).toHaveURL(/\/reports$/);
    const launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Inventory/ })).toHaveAttribute('aria-current', 'true');
  });
});
