import type { MeConfig } from '@/api/me-config';
import type { LucideIcon } from '@/components/ui/icons';
import { CalendarClock, ClipboardList, CornerDownLeft, MoreHorizontal, ScanBarcode, TrendingDown, UserCog } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import { APP_MANIFEST } from '@/lib/apps/manifest';
import { linkState } from '@/lib/apps/resolve';
import type { AppLink } from '@/lib/apps/types';
import { isOrgAdminUser } from '@/lib/roles';
import type { AuthUser } from '@/store/authStore';

/**
 * The simple navigation model: eight sidebar entries (Home, Products, Stock, Buying,
 * Selling, People, Reports, More tools) and four task groups whose pages show as
 * tabs on every page of the group and as cards on `/tools?section=<group>`.
 *
 * Every page here is a link of the apps manifest, so a page shows only when the
 * user's plan, modules and permissions allow it (the same rules as search and
 * More tools). Each page appears in exactly one group: stock operations live under
 * Stock (Receive stock under Buying), never under Products.
 */

export type NavGroupId = 'stock' | 'buying' | 'selling' | 'people';
export type SidebarItemId = 'home' | 'products' | NavGroupId | 'reports' | 'more';

type Access = 'show' | 'locked' | 'hide';

type GroupEntryDef = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Manifest link whose path, hint and access rules the entry uses. */
  linkId?: string;
  /** For entries that are not manifest links. */
  path?: string;
  hint?: string;
  access?: (user: AuthUser | null | undefined) => Access;
};

type NavGroupDef = {
  id: NavGroupId;
  title: string;
  description: string;
  entries: GroupEntryDef[];
};

export type NavGroupEntry = {
  id: string;
  label: string;
  hint: string;
  path: string;
  icon: LucideIcon;
  locked: boolean;
  /** Path prefixes that count as this page (its own path plus its `new`/detail routes). */
  prefixes: string[];
};

export type NavGroup = {
  id: NavGroupId;
  title: string;
  description: string;
  /** Where the group's sidebar entry and tab title go. Stock opens the stock overview directly. */
  home: string;
  entries: NavGroupEntry[];
};

export type SidebarItem = {
  id: SidebarItemId;
  label: string;
  path: string;
  icon: LucideIcon;
};

export const NAV_GROUPS: NavGroupDef[] = [
  {
    id: 'stock',
    title: 'Stock',
    description: 'See what you have, send it out, move it between places and print labels.',
    entries: [
      { id: 'warehouse', linkId: 'warehouse', label: 'Stock overview', icon: menuIcons.warehouseOps },
      { id: 'low-stock', linkId: 'low-stock', label: 'Low stock', icon: TrendingDown },
      { id: 'stock-transfers', linkId: 'stock-transfers', label: 'Move stock', icon: menuIcons.stockTransfers },
      { id: 'goods-issues', linkId: 'goods-issues', label: 'Send stock', icon: menuIcons.goodsIssue },
      { id: 'storage-locations', linkId: 'storage-locations', label: 'Storage areas', icon: menuIcons.storageLocations },
      { id: 'barcode-print', linkId: 'barcode-print', label: 'Print labels', icon: menuIcons.printLabels },
      { id: 'stocktakes', linkId: 'stocktakes', label: 'Stock counts', icon: ClipboardList },
    ],
  },
  {
    id: 'buying',
    title: 'Buying',
    description: 'Order items, receive deliveries and pay suppliers.',
    entries: [
      { id: 'purchase-orders', linkId: 'purchase-orders', label: 'Purchase orders', icon: menuIcons.purchaseOrders },
      { id: 'goods-receipts', linkId: 'goods-receipts', label: 'Receive stock', icon: menuIcons.goodsReceipt },
      { id: 'returns', linkId: 'returns', label: 'Return items', icon: menuIcons.goodsReturns },
      { id: 'rfqs', linkId: 'rfqs', label: 'Ask for prices', icon: menuIcons.rfqs },
      { id: 'contracts', linkId: 'contracts', label: 'Supplier agreements', icon: menuIcons.contracts },
      { id: 'supplier-bills', linkId: 'supplier-bills', label: 'Supplier bills', icon: menuIcons.supplierBills },
      { id: 'supplier-payments', linkId: 'supplier-payments', label: 'Pay suppliers', icon: menuIcons.supplierPayments },
      { id: 'supplier-portal', linkId: 'supplier-portal', label: 'Supplier portal', icon: menuIcons.supplierPortal },
    ],
  },
  {
    id: 'selling',
    title: 'Selling',
    description: 'Sell at the counter, take orders, bill customers and collect payments.',
    entries: [
      { id: 'pos', linkId: 'pos', label: 'Point of sale', icon: ScanBarcode },
      { id: 'pricing', linkId: 'pricing', label: 'Pricing', icon: menuIcons.pricing },
      { id: 'sales', linkId: 'sales', label: 'Sales', icon: menuIcons.sales },
      { id: 'quotations', linkId: 'quotations', label: 'Quotations', icon: menuIcons.salesQuotations },
      { id: 'invoices', linkId: 'invoices', label: 'Invoices', icon: menuIcons.invoices },
      { id: 'payments', linkId: 'payments', label: 'Payments', icon: menuIcons.payments },
      { id: 'eway-bills', linkId: 'eway-bills', label: 'E-Way Bills', icon: menuIcons.ewayBills },
      { id: 'credit-notes', linkId: 'credit-notes', label: 'Returns & refunds', icon: CornerDownLeft },
      { id: 'store-closing', linkId: 'store-closing', label: 'Store closing', icon: CalendarClock },
    ],
  },
  {
    id: 'people',
    title: 'People',
    description: 'The customers you sell to, the suppliers you buy from, and your team.',
    entries: [
      { id: 'customers', linkId: 'customers', label: 'Customers', icon: menuIcons.customers },
      { id: 'crm', linkId: 'crm', label: 'Customer groups', icon: menuIcons.customerGroups },
      { id: 'suppliers', linkId: 'suppliers', label: 'Suppliers', icon: menuIcons.suppliers },
      {
        id: 'users-roles',
        label: 'Users and roles',
        path: '/settings?tab=users',
        hint: 'Invite people, give them roles and choose the stores they can use',
        icon: UserCog,
        access: (user) => (isOrgAdminUser(user) ? 'show' : 'hide'),
      },
    ],
  },
];

const MANIFEST_LINKS = new Map<string, AppLink>();
for (const app of APP_MANIFEST) {
  for (const section of app.sections) {
    for (const link of section.links) {
      // The first app that lists a page owns it (customers sit in Inventory and Accounting).
      if (!MANIFEST_LINKS.has(link.id)) MANIFEST_LINKS.set(link.id, link);
    }
  }
}

function manifestLink(id: string): AppLink {
  const link = MANIFEST_LINKS.get(id);
  if (!link) throw new Error(`simple-navigation: unknown manifest link "${id}"`);
  return link;
}

/** Path prefixes of one group entry (query strings are not part of a page's prefix). */
function entryPrefixes(entry: GroupEntryDef): string[] {
  if (!entry.linkId) return [];
  const link = manifestLink(entry.linkId);
  return [link.path, ...(link.matches ?? [])];
}

const startsAt = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

function entryAccess(entry: GroupEntryDef, user: AuthUser | null | undefined, config?: MeConfig | null): Access {
  if (entry.access) return entry.access(user);
  return entry.linkId ? linkState(manifestLink(entry.linkId), user, config) : 'show';
}

/** The group a page belongs to, by the longest matching path prefix; null for pages outside the groups. */
export function groupForPath(pathname: string): NavGroupId | null {
  let best: NavGroupId | null = null;
  let bestLength = -1;
  for (const group of NAV_GROUPS) {
    for (const entry of group.entries) {
      for (const prefix of entryPrefixes(entry)) {
        if (startsAt(pathname, prefix) && prefix.length > bestLength) {
          best = group.id;
          bestLength = prefix.length;
        }
      }
    }
  }
  return best;
}

export function isNavGroupId(value: string | null | undefined): value is NavGroupId {
  return NAV_GROUPS.some((group) => group.id === value);
}

/** One group with only the pages this user may see (plan-blocked pages stay, marked locked). */
export function resolveGroup(id: NavGroupId, user: AuthUser | null | undefined, config?: MeConfig | null): NavGroup | null {
  const def = NAV_GROUPS.find((group) => group.id === id);
  if (!def) return null;
  const entries = def.entries.flatMap((entry): NavGroupEntry[] => {
    const access = entryAccess(entry, user, config);
    if (access === 'hide') return [];
    const link = entry.linkId ? manifestLink(entry.linkId) : null;
    return [{
      id: entry.id,
      label: entry.label,
      hint: entry.hint ?? link?.hint ?? '',
      path: entry.path ?? link?.path ?? '/',
      icon: entry.icon,
      locked: access === 'locked',
      prefixes: entryPrefixes(entry),
    }];
  });
  if (!entries.length) return null;
  const firstOpen = entries.find((entry) => !entry.locked) ?? entries[0];
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    home: def.id === 'stock' ? firstOpen.path : `/tools?section=${def.id}`,
    entries,
  };
}

/** The entry of a group the URL is on, by the longest matching prefix. */
export function activeEntryIn(group: NavGroup | null, pathname: string): NavGroupEntry | null {
  if (!group) return null;
  let best: NavGroupEntry | null = null;
  let bestLength = -1;
  for (const entry of group.entries) {
    for (const prefix of entry.prefixes) {
      if (startsAt(pathname, prefix) && prefix.length > bestLength) {
        best = entry;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

/** The sidebar entries this user may open, in their fixed order. */
export function sidebarItems(user: AuthUser | null | undefined, config?: MeConfig | null): SidebarItem[] {
  const allowed = (linkId: string) => linkState(manifestLink(linkId), user, config) !== 'hide';
  const items: SidebarItem[] = [];
  if (allowed('home')) items.push({ id: 'home', label: 'Home', path: '/dashboard', icon: menuIcons.dashboard });
  if (allowed('products')) items.push({ id: 'products', label: 'Products', path: '/products', icon: menuIcons.products });
  const groupIcons: Record<NavGroupId, LucideIcon> = {
    stock: menuIcons.warehouseOps,
    buying: menuIcons.purchaseOrders,
    selling: menuIcons.sales,
    people: menuIcons.customers,
  };
  for (const def of NAV_GROUPS) {
    const group = resolveGroup(def.id, user, config);
    if (group) items.push({ id: def.id, label: def.title, path: group.home, icon: groupIcons[def.id] });
  }
  if (allowed('reports') || allowed('enterprise-reports')) items.push({ id: 'reports', label: 'Reports', path: '/reports', icon: menuIcons.reports });
  items.push({ id: 'more', label: 'More tools', path: '/tools', icon: MoreHorizontal });
  return items;
}

/** Pages that highlight no sidebar entry: they have their own place in the sidebar footer or header. */
const UNLISTED = ['/help', '/settings', '/profile', '/notifications', '/approvals'];

/** Which sidebar entry the URL is on. Pages outside the fixed entries count as More tools. */
export function activeSidebarItem(pathname: string, search = ''): SidebarItemId | null {
  if (pathname === '/tools') {
    const section = new URLSearchParams(search).get('section');
    return isNavGroupId(section) ? section : 'more';
  }
  if (startsAt(pathname, '/dashboard')) return 'home';
  if (startsAt(pathname, '/products')) return 'products';
  const group = groupForPath(pathname);
  if (group) return group;
  if (startsAt(pathname, '/reports') || startsAt(pathname, '/statements')) return 'reports';
  if (pathname === '/' || UNLISTED.some((prefix) => startsAt(pathname, prefix))) return null;
  return 'more';
}
