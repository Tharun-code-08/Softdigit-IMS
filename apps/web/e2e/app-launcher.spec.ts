import { test, expect, type Page } from '@playwright/test';
import { gotoAuthed } from './helpers';

/**
 * The app launcher (apps plan S18): the header button opens "Your applications", each tile opens its app's home
 * page, the current app is marked, and a page opened directly lands in its own app's navigation. Uses Inventory and
 * Reports, which the seeded company can open (the e2e user is the seed owner). Admin is not a tile: its pages open
 * from Settings.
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
    const reports = launcher.getByRole('button', { name: /^Reports/ });
    await expect(inventory).toBeVisible();
    await expect(reports).toBeVisible();
    // Admin is not a tile: its pages open from Settings.
    await expect(launcher.getByRole('button', { name: /^Admin/ })).toHaveCount(0);
    // The dashboard is an Inventory page.
    await expect(inventory).toHaveAttribute('aria-current', 'true');

    await reports.click();
    await expect(page.getByRole('dialog', { name: 'Your applications' })).toBeHidden();
    await expect(page).toHaveURL(/\/reports$/);
    launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Reports/ })).toHaveAttribute('aria-current', 'true');

    await launcher.getByRole('button', { name: /^Inventory/ }).click();
    await expect(page.getByRole('dialog', { name: 'Your applications' })).toBeHidden();
    launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Inventory/ })).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Escape');
  });

  test('a page opened directly lands in its app, with its sidebar', async ({ page }) => {
    await gotoAuthed(page, '/reports/enterprise');
    // Reports is its own app: its sidebar lists the app's sections (Reports, Enterprise).
    const sidebar = page.getByRole('navigation', { name: 'Reports navigation' });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByRole('link', { name: 'Enterprise', exact: true })).toHaveAttribute('aria-current', 'page');
    // Only the page's own entry is current (a parent path such as /reports is not).
    await expect(sidebar.getByRole('link', { name: 'Reports', exact: true })).not.toHaveAttribute('aria-current', 'page');
    await sidebar.getByRole('link', { name: 'Reports', exact: true }).click();
    await expect(page).toHaveURL(/\/reports$/);
    const launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Reports/ })).toHaveAttribute('aria-current', 'true');
  });

  // Every page belongs to one app: customer bills are Accounting pages, with store closing beside them.
  test('a customer bill page opened directly lands in Accounting, with the Receivables tabs', async ({ page }) => {
    await gotoAuthed(page, '/invoices');
    const tabs = page.getByRole('navigation', { name: 'Receivables navigation' });
    await expect(tabs.getByRole('link', { name: 'Customer bills', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(tabs.getByRole('link', { name: 'Store closing', exact: true })).toBeVisible();
    const sidebar = page.getByRole('navigation', { name: 'Accounting navigation' });
    await expect(sidebar.getByRole('link', { name: 'Receivables', exact: true })).toHaveAttribute('aria-current', 'page');
    // The Inventory sidebar is not shown on an Accounting page.
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
    const launcher = await openLauncher(page);
    await expect(launcher.getByRole('button', { name: /^Accounting/ })).toHaveAttribute('aria-current', 'true');
  });
});
