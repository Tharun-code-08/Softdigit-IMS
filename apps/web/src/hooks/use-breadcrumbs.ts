import { useMemo } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { isOrgAdminUser } from '@/lib/roles';
import { useRfq } from '@/hooks/use-rfqs';
import { useSalesOrder } from '@/hooks/use-sales-orders';
import { breadcrumbRoutes, type BreadcrumbLabelMap } from '@/lib/breadcrumbs';
import { useCustomModuleLabel } from '@/hooks/use-module-config';
import { useActiveApp } from '@/lib/apps/use-active-app';
import { activeLinkIn } from '@/lib/apps/resolve';
import type { ResolvedApp } from '@/lib/apps/types';

type BreadcrumbResult = {
  items: { label: string; href?: string }[];
  subtitle?: string;
};

function resolveHomeHref(user: AuthUser | null): string {
  if (isOrgAdminUser(user)) return '/dashboard';
  return '/products';
}

type Crumb = BreadcrumbResult['items'][number];

/**
 * Apps plan S4: the first crumb is the app the page belongs to, linking to its home.
 * The old "Home" crumb is replaced, and a crumb repeating the app's name is dropped.
 */
export function withAppCrumb(items: Crumb[], app: ResolvedApp | null): Crumb[] {
  if (!app || items.length === 0) return items;
  const rest = items[0].label === 'Home' ? items.slice(1) : items;
  const appCrumb: Crumb = { label: app.title, href: app.homePath };
  const trimmed = rest[0]?.label.toLowerCase() === app.title.toLowerCase() && rest.length > 1 ? rest.slice(1) : rest;
  // Two crumbs in a row with the same name ("Settings / Settings") show once, as the later one.
  const deduped = trimmed.filter((item, i) => item.label !== trimmed[i + 1]?.label);
  return [appCrumb, ...deduped];
}

export function useBreadcrumbs(): BreadcrumbResult {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const homeHref = resolveHomeHref(user);
  const customLabel = useCustomModuleLabel();
  const { app } = useActiveApp();

  const rfqDetailMatch =
    matchPath({ path: '/rfqs/:id/compare', end: true }, location.pathname) ??
    matchPath({ path: '/rfqs/:id', end: true }, location.pathname);
  const rfqId = rfqDetailMatch?.params?.id;
  const resolvedRfqId = rfqId && rfqId !== 'new' ? rfqId : undefined;
  const rfqQuery = useRfq(resolvedRfqId);

  const salesMatch = matchPath({ path: '/sales/:id', end: true }, location.pathname);
  const salesId = salesMatch?.params?.id;
  const salesQuery = useSalesOrder(salesId ?? '', Boolean(salesId && salesId !== 'new'));

  const labels: BreadcrumbLabelMap = useMemo(
    () => ({
      rfqNumber: rfqQuery.data?.rfqNumber,
      salesOrderNumber: salesQuery.data?.soNumber,
    }),
    [rfqQuery.data?.rfqNumber, salesQuery.data?.soNumber],
  );

  return useMemo(() => {
    const searchParams = new URLSearchParams(location.search);
    for (const route of breadcrumbRoutes) {
      const match = matchPath({ path: route.path, end: true }, location.pathname);
      if (!match) continue;
      const ctx = { homeHref, params: match.params, searchParams, labels };
      const built = route.buildItems(ctx);
      // Crumbs for a module's list page use the organisation's own name for it, if set.
      const named = built.map((item, i) => {
        const target = item.href ?? (i === built.length - 1 ? location.pathname : undefined);
        const label = target ? customLabel(target) : undefined;
        return label ? { ...item, label } : item;
      });
      return { items: withAppCrumb(named, app), subtitle: route.subtitle ? route.subtitle(ctx) : undefined };
    }
    // Pages missing from the table get "App / Page" from the app manifest.
    const link = activeLinkIn(app, location.pathname);
    if (app && link) {
      const label = customLabel(link.path) ?? link.label;
      const onList = location.pathname === link.path;
      return {
        items: [{ label: app.title, href: app.homePath }, onList ? { label } : { label, href: link.path }, ...(onList ? [] : [{ label: location.pathname.endsWith('/new') ? 'New' : 'Details' }])],
        subtitle: undefined,
      };
    }
    return { items: [], subtitle: undefined };
  }, [app, customLabel, homeHref, labels, location.pathname, location.search]);
}
