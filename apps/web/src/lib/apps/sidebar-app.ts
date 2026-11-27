import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import type { MenuIconKey } from '@/config/iconMap';
import { activeSidebarItem, groupForPath, isNavGroupId } from '@/lib/simple-navigation';
import { activeLinkIn, homeAppFor } from './resolve';
import type { AppId, ResolvedApp } from './types';
import { useActiveApp } from './use-active-app';
import { useAuthStore } from '@/store/authStore';

/**
 * Which app's sidebar is showing. Inventory has the fixed simple sidebar (Home,
 * Products, Stock, Buying, Selling, People, Reports, More tools); Accounting,
 * Compliance and Admin each list their own sections.
 *
 * The app picked in the launcher sticks while the user stays on its pages: a page
 * that sits in two apps (Invoices is under Inventory's Selling and Accounting's
 * Receivables) keeps the sidebar it was opened from instead of flipping to the
 * other app. Leaving the app's pages switches to the page's own app. A new tab
 * starts in the user's home app (Accounting for accountants, Inventory otherwise).
 */

/** sessionStorage key for the app whose sidebar is showing in this tab. */
export const SIDEBAR_APP_KEY = 'softdigit:sidebar-app';

/** Pages that belong to no app's sidebar: they keep whichever sidebar is showing. */
const NEUTRAL_PATHS = ['/tools', '/help', '/settings', '/profile', '/notifications', '/approvals'];

const startsAt = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

function readStored(): string | null {
  try {
    return sessionStorage.getItem(SIDEBAR_APP_KEY);
  } catch {
    return null;
  }
}

/** Remembers the app whose sidebar should show (the launcher calls it when a tile is picked). */
export function rememberSidebarApp(app: AppId) {
  try {
    sessionStorage.setItem(SIDEBAR_APP_KEY, app);
  } catch {
    // Storage blocked (private window): the sidebar follows the page's own app.
  }
}

/** Whether the app's sidebar has an entry for this page. */
export function appListsPage(app: ResolvedApp, pathname: string, search = ''): boolean {
  if (app.id === 'inventory') {
    if (groupForPath(pathname)) return true;
    const item = activeSidebarItem(pathname, search);
    if (item && item !== 'more') return true;
  }
  return activeLinkIn(app, pathname) !== null;
}

/** The app whose sidebar to show: the remembered one while it lists the page (or the page is neutral), else the page's own. */
export function chooseSidebarApp(input: {
  pathname: string;
  search?: string;
  stored: string | null;
  pageApp: ResolvedApp | null;
  apps: ResolvedApp[];
}): ResolvedApp | null {
  const { pathname, search = '' } = input;
  const stored = input.apps.find((app) => app.id === input.stored) ?? null;
  if (!stored) return input.pageApp;
  if (appListsPage(stored, pathname, search)) return stored;
  // More tools for a Stock/Buying/Selling/People group is Inventory's page.
  const groupLanding = pathname === '/tools' && isNavGroupId(new URLSearchParams(search).get('section'));
  if (!groupLanding && NEUTRAL_PATHS.some((prefix) => startsAt(pathname, prefix))) return stored;
  return input.pageApp;
}

export type AppSidebarEntry = { id: string; label: string; path: string; icon: MenuIconKey; active: boolean; locked: boolean };

/**
 * An app's own sidebar: one entry per section it shows this user, opening the
 * section's first page they can use; the section the page is in is active. The
 * section's pages show as tabs in the header row.
 */
export function appSidebarEntries(app: ResolvedApp, pathname: string): AppSidebarEntry[] {
  const current = activeLinkIn(app, pathname);
  return app.sections
    .filter((section) => section.links.length > 0)
    .map((section) => {
      const target = section.links.find((link) => !link.locked) ?? section.links[0];
      return {
        id: `${app.id}:${section.id}`,
        label: section.title,
        path: target.path,
        icon: section.icon,
        active: current?.sectionId === section.id,
        locked: section.links.every((link) => link.locked),
      };
    });
}

/** The app whose sidebar is showing, and the apps the user may open. */
export function useSidebarApp(): { app: ResolvedApp | null; apps: ResolvedApp[] } {
  const { pathname, search } = useLocation();
  const { app: pageApp, apps } = useActiveApp();
  const role = useAuthStore((s) => s.user?.role ?? null);
  const app = chooseSidebarApp({ pathname, search, stored: readStored() ?? homeAppFor(role), pageApp, apps });
  const appId = app?.id ?? null;
  useEffect(() => {
    if (appId) rememberSidebarApp(appId);
  }, [appId]);
  return { app, apps };
}
