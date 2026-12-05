/**
 * The phone's notifications inbox (mobile roadmap P13): the server's list, not a list kept on the
 * phone. Pure rules, tested in notification-rules.test.ts.
 */

export type ServerNotification = {
  id: string;
  companyId: string;
  title: string;
  message: string;
  type: string;
  priority: 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW';
  module: string;
  referenceType?: string | null;
  referenceId?: string | null;
  deepLink?: string | null;
  isRead: boolean;
  createdAt: string;
};

export type NotificationPage = { data: ServerNotification[]; total: number; unreadCount: number; hasMore: boolean; page: number };

/** Phone screens that open by id, keyed by the server's path segment. */
const DETAIL_SCREENS: Record<string, string> = {
  'goods-receipts': '/goods-receipts',
  'purchase-orders': '/purchase-orders',
  invoices: '/invoices',
  'sales-orders': '/sales-orders',
  'goods-issues': '/goods-issues',
  'stock-transfers': '/stock-transfers',
  returns: '/returns',
  customers: '/customers',
  suppliers: '/suppliers',
  'damaged-stock': '/damaged-stock',
  warehouses: '/warehouses',
  products: '/products',
  approvals: '/approvals',
};

/** Phone screens that open as a list (the server's path has no id, or the phone has no detail screen). */
const LIST_SCREENS: Record<string, string> = {
  'goods-receipts': '/goods-receipts',
  'purchase-orders': '/purchase-orders',
  invoices: '/invoices',
  'sales-orders': '/sales-orders',
  approvals: '/approvals',
  // "SoftDigit support replied" (release 9 follow-up): opens the support chat.
  support: '/support',
};

const ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The phone screen for a notification's server path (`/goods-receipts/<id>`, `/approvals/<id>`,
 * `/invoices`, …). Null when the phone has no such screen: the inbox then stays where it is.
 * Only plain ids are accepted, so a path can never point anywhere unexpected.
 */
export function phoneRouteFor(deepLink: string | null | undefined): string | null {
  if (!deepLink || typeof deepLink !== 'string') return null;
  const path = deepLink.split(/[?#]/)[0].trim();
  if (!path.startsWith('/')) return null;
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 1) return LIST_SCREENS[parts[0]] ?? null;
  if (parts.length !== 2 || !ID.test(parts[1])) return null;
  const [section, id] = parts;
  const base = DETAIL_SCREENS[section];
  // No detail screen on the phone: its list instead.
  return base ? `${base}/${id}` : (LIST_SCREENS[section] ?? null);
}

/** What a tapped push asks for: which notification, in which workspace, and where to go. */
export type PushTarget = { notificationId: string | null; companyId: string | null; route: string | null };

export function pushTarget(data: Record<string, unknown> | null | undefined): PushTarget {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const id = str(data?.notificationId);
  const companyId = str(data?.companyId);
  return {
    notificationId: id && ID.test(id) ? id : null,
    companyId: companyId && ID.test(companyId) ? companyId : null,
    route: phoneRouteFor(str(data?.deepLink)),
  };
}

/** A push from another workspace needs a switch before its screen can open. */
export function needsWorkspaceSwitch(target: PushTarget, currentCompanyId: string | null | undefined): boolean {
  return !!target.companyId && !!currentCompanyId && target.companyId !== currentCompanyId;
}

export type Tone = 'danger' | 'warning' | 'info' | 'default';

export function priorityTone(priority: ServerNotification['priority']): Tone {
  if (priority === 'CRITICAL') return 'danger';
  if (priority === 'HIGH') return 'warning';
  if (priority === 'NORMAL') return 'info';
  return 'default';
}

export function priorityLabel(priority: ServerNotification['priority']): string | null {
  if (priority === 'CRITICAL') return 'Urgent';
  if (priority === 'HIGH') return 'Important';
  return null;
}

/** "Unread (3)" etc.: the badge never shows more than 99. */
export function countLabel(count: number): string {
  if (!count || count < 0) return '';
  return count > 99 ? '99+' : String(count);
}

/** The server's notification settings, in the order Settings › Notifications shows them. */
export type PreferenceKey =
  | 'pushEnabled'
  | 'grCreated'
  | 'grApproved'
  | 'grRejected'
  | 'poApprovalRequired'
  | 'poApproved'
  | 'poRejected'
  | 'lowStockAlert'
  | 'transferCompleted'
  | 'inventoryAdjustment'
  | 'loginAlert'
  | 'deviceAlert';

export type NotificationPreferences = Record<PreferenceKey, boolean>;

export const PREFERENCE_GROUPS: Array<{ title: string; items: Array<{ key: PreferenceKey; label: string }> }> = [
  { title: 'Goods receipts', items: [
    { key: 'grCreated', label: 'Goods received' },
    { key: 'grApproved', label: 'Approved' },
    { key: 'grRejected', label: 'Rejected' },
  ] },
  { title: 'Purchase orders', items: [
    { key: 'poApprovalRequired', label: 'New purchase orders' },
    { key: 'poApproved', label: 'Approved' },
    { key: 'poRejected', label: 'Rejected' },
  ] },
  { title: 'Stock', items: [
    { key: 'lowStockAlert', label: 'Low stock' },
    { key: 'transferCompleted', label: 'Transfers completed' },
    { key: 'inventoryAdjustment', label: 'Stock adjustments' },
  ] },
  { title: 'Security', items: [
    { key: 'loginAlert', label: 'Failed sign-in attempts' },
    { key: 'deviceAlert', label: 'Sign-ins on a new device' },
  ] },
];

/** Only the switches the server knows, as booleans (missing ones stay on, the server's default). */
export function toPreferences(raw: Record<string, unknown> | null | undefined): NotificationPreferences {
  const keys: PreferenceKey[] = ['pushEnabled', ...PREFERENCE_GROUPS.flatMap((g) => g.items.map((i) => i.key))];
  return Object.fromEntries(keys.map((k) => [k, raw?.[k] !== false])) as NotificationPreferences;
}
