import { useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useAccountingStatus } from '@/hooks/accounting/use-accounting-status';
import { useMeConfig } from '@/hooks/use-me-config';
import { useAuthStore } from '@/store/authStore';
import { resolveActiveApp, visibleApps, appForPath, withExtensions, type BooksStatus } from './resolve';
import type { AppId, ResolvedApp } from './types';

/** sessionStorage key for the app last shown in this tab; only used by shared pages. */
export const LAST_APP_KEY = 'softdigit:last-app';

function readLastApp(): string | null {
  try {
    return sessionStorage.getItem(LAST_APP_KEY);
  } catch {
    return null;
  }
}

function writeLastApp(app: AppId) {
  try {
    sessionStorage.setItem(LAST_APP_KEY, app);
  } catch {
    // Storage blocked (private window): shared pages fall back to the home app.
  }
}

/** The apps this user may open, with the books status applied to book-only sections. */
export function useVisibleApps(): ResolvedApp[] {
  const user = useAuthStore((s) => s.user);
  const config = useMeConfig();
  const accountingUsable = config ? Boolean(config.modules.accounting?.usable) : false;
  const { data: status } = useAccountingStatus(accountingUsable);
  const books: BooksStatus = accountingUsable ? status?.books : 'NOT_SET_UP';
  return useMemo(() => withExtensions(visibleApps(user, config, books), config), [user, config, books]);
}

/**
 * The app whose sidebar the current page shows, and the apps the user may open.
 * The app is derived from the URL; shared pages follow plan decision D5 (link
 * parameter, then the app last shown in this tab, then the user's home app).
 */
export function useActiveApp(): { app: ResolvedApp | null; apps: ResolvedApp[] } {
  const { pathname, search } = useLocation();
  const role = useAuthStore((s) => s.user?.role ?? null);
  const apps = useVisibleApps();
  const activeId = resolveActiveApp({ pathname, search, lastApp: readLastApp(), role, visible: apps.map((a) => a.id) });
  const ownApp = appForPath(pathname).app;

  useEffect(() => {
    // Remember the app only when the page itself (or its link) decided it, so a shared page never overrides it.
    const fromLink = new URLSearchParams(search).get('app');
    if (activeId && (ownApp === activeId || fromLink === activeId)) writeLastApp(activeId);
  }, [activeId, ownApp, search]);

  return { app: apps.find((a) => a.id === activeId) ?? null, apps };
}
