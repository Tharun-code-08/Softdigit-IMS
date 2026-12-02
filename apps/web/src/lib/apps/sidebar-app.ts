import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { activeSidebarItem } from '@/lib/simple-navigation';
import { appForPath } from './resolve';
import { useActiveApp } from './use-active-app';
import type { AppId, ResolvedApp } from './types';

/** sessionStorage key for the app whose sidebar this tab showed last. */
export const SIDEBAR_APP_KEY = 'softdigit:sidebar-app';

/**
 * Which app's sidebar a page shows.
 * - Pages of the Inventory sidebar (Home, Products, Stock, Buying, Selling, People, Reports)
 *   keep the Inventory sidebar, unless the user reached a page that also sits in another
 *   app from that app's sidebar (Customer bills under Accounting): then that sidebar stays.
 * - Shared pages (Help, approvals) keep the sidebar shown last.
 * - Every other page shows its own app's sidebar (Accounting, Compliance, Admin).
 */
export function sidebarAppFor(input: {
  pathname: string;
  search?: string;
  pageApp: ResolvedApp | null;
  apps: ResolvedApp[];
  stored?: string | null;
}): ResolvedApp | null {
  const { pathname, search = '', pageApp, apps, stored } = input;
  const inventory = apps.find((app) => app.id === 'inventory') ?? null;
  const item = activeSidebarItem(pathname, search);
  const inventoryPage = item !== null && item !== 'more';
  if (inventoryPage) {
    if (!pageApp || pageApp.id === 'inventory') return inventory ?? pageApp;
    return stored === pageApp.id ? pageApp : (inventory ?? pageApp);
  }
  if (appForPath(pathname).shared) return apps.find((app) => app.id === stored) ?? pageApp;
  return pageApp;
}

function readStored(): string | null {
  try {
    return sessionStorage.getItem(SIDEBAR_APP_KEY);
  } catch {
    return null;
  }
}

/** The app whose sidebar shows on this page; remembered per tab so shared pages keep it. */
export function useSidebarApp(): ResolvedApp | null {
  const { pathname, search } = useLocation();
  const { app: pageApp, apps } = useActiveApp();
  const shown = sidebarAppFor({ pathname, search, pageApp, apps, stored: readStored() });
  const shownId: AppId | undefined = shown?.id;
  useEffect(() => {
    if (!shownId) return;
    try {
      sessionStorage.setItem(SIDEBAR_APP_KEY, shownId);
    } catch {
      // Storage blocked: shared pages fall back to the page's own app.
    }
  }, [shownId]);
  return shown;
}
