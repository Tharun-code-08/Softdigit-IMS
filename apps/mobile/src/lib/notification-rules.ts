import { crmRouteFor, isCrmLink } from '@/lib/crm/crm-links';
import { hrRouteFor, isHrLink } from '@/lib/hr/hr-links';
import { lowStockPage } from '@/lib/low-stock';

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
  'journal-entries': '/journal-entries',
  'payment-entries': '/payment-entries',
  'material-requests': '/material-requests',
  quotations: '/quotations',
  rfqs: '/supplier-quotes',
};

/** Phone screens that open as a list (the server's path has no id, or the phone has no detail screen). */
const LIST_SCREENS: Record<string, string> = {
  'goods-receipts': '/goods-receipts',
  'purchase-orders': '/purchase-orders',
  invoices: '/invoices',
  'sales-orders': '/sales-orders',
  approvals: '/approvals',
  rfqs: '/supplier-quotes',
  // "SoftDigit support replied" (release 9 follow-up): opens the support chat.
  support: '/support',
};

const ID = /^[A-Za-z0-9-]{1,64}$/;

const CHAT_PAGE = '/assistant?chat=';

/**
 * Two links say in their query what they are about: a chat with Ask AI (`/?assistant=<id>`), and what is low in a shop
 * (`/reports?tab=low-stock&shopId=<id>`), which is a tab of the reports on the website.
 */
function askedRouteFor(deepLink: string): string | null {
  const [path, query = ''] = deepLink.trim().split('#')[0].split('?');
  const asked = (name: string) => query.split('&').find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
  const chatId = asked('assistant');
  if (path === '/' && ID.test(chatId)) return `${CHAT_PAGE}${chatId}`;
  const shopId = asked('shopId');
  return path === '/reports' && asked('tab') === 'low-stock' ? lowStockPage(ID.test(shopId) ? shopId : '') : null;
}

/** The chat that a route of this file opens, or null. It opens in the one page that the chat has: `openNoticed` (lib/open-ask-ai). */
export const linkedChat = (route: string): string | null => (route.startsWith(CHAT_PAGE) ? route.slice(CHAT_PAGE.length) : null);

/**
 * The phone screen for a notification's server path (`/goods-receipts/<id>`, `/approvals/<id>`,
 * `/invoices`, …). Null when the phone has no such screen: the inbox then stays where it is.
 * Only plain ids are accepted, so a path can never point anywhere unexpected. The pages of HR have
 * their own list (lib/hr/hr-links), with the part of a page that a link is about, and so has the CRM (lib/crm/crm-links).
 */
export function phoneRouteFor(deepLink: string | null | undefined): string | null {
  if (!deepLink || typeof deepLink !== 'string') return null;
  if (isHrLink(deepLink)) return hrRouteFor(deepLink);
  if (isCrmLink(deepLink)) return crmRouteFor(deepLink);
  const asked = askedRouteFor(deepLink);
  if (asked) return asked;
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

/** The records a notification can name (`referenceType`) that the phone has a page for. */
const RECORD_SCREENS: Record<string, string> = {
  product: '/products',
  invoice: '/invoices',
  purchase_order: '/purchase-orders',
  goods_receipt: '/goods-receipts',
  approval: '/approvals',
  rfq: '/supplier-quotes',
};

/** Notices that name something without a page of its own, and the page where it is looked after. */
const RECORD_PAGES: Record<string, string> = {
  whatsappdevice: '/settings/security',
  supportconversation: '/support',
};

const own = (table: Record<string, string>, key: string): string | null => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);

/** The page of the record a notification is about, or null when the phone has none. */
export function recordRoute(referenceType: unknown, referenceId: unknown): string | null {
  const type = typeof referenceType === 'string' ? referenceType.trim().toLowerCase() : '';
  const page = own(RECORD_PAGES, type);
  if (page) return page;
  if (typeof referenceId !== 'string' || !ID.test(referenceId)) return null;
  if (type === 'assistantchat') return `${CHAT_PAGE}${referenceId}`;
  const base = own(RECORD_SCREENS, type);
  return base ? `${base}/${referenceId}` : null;
}

/**
 * Where a notification leads, in the inbox and from a tapped push: the record its link names, else
 * the record it is about, else the list its link names. The link comes first because an escalated
 * approval names the document's kind beside the approval's id, while its link names the approval. A link whose query says what it
 * is about comes first too (`askedRouteFor`): several products that are low are told in one notice, which names the first of them.
 */
export function notificationRoute(notice: { deepLink?: unknown; referenceType?: unknown; referenceId?: unknown } | null | undefined): string | null {
  const link = typeof notice?.deepLink === 'string' ? phoneRouteFor(notice.deepLink) : null;
  if (link && (link.includes('?') || link === lowStockPage() || link.split('/').filter(Boolean).length > 1)) return link;
  return recordRoute(notice?.referenceType, notice?.referenceId) ?? link;
}

/** The chat with Ask AI that a notice is about, or null. */
export const noticedChat = (notice: Record<string, unknown> | null | undefined): string | null => linkedChat(notificationRoute(notice) ?? '');

/** Whether a push makes no sound and shows nothing: it is about the chat that the person has in front of them. `inFront`: null under the app lock, and on any other page. */
export function isQuiet(data: Record<string, unknown> | null | undefined, inFront: { chatId: string; companyId: string | null } | null): boolean {
  return inFront !== null && noticedChat(data) === inFront.chatId && (typeof data?.companyId !== 'string' || data?.companyId === inFront.companyId);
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
    route: notificationRoute(data),
  };
}

/** For a notice whose record the phone has no screen for. */
export const OPENS_ON_WEBSITE = 'Opens on the website.';

/** What a tapped push says once it has opened: the other workspace it went to, and a record that is not on the phone. */
export function afterTapWords(route: string | null, switchedTo: string | null): string | null {
  return [switchedTo ? `Now in ${switchedTo}.` : '', route ? '' : OPENS_ON_WEBSITE].filter(Boolean).join(' ') || null;
}

/** A push from another workspace needs a switch before its screen can open. */
export function needsWorkspaceSwitch(target: PushTarget, currentCompanyId: string | null | undefined): boolean {
  return !!target.companyId && !!currentCompanyId && target.companyId !== currentCompanyId;
}

/**
 * Whether a push belongs to a workspace this person is not in: its record is not looked for in the
 * one that is open. With no list of workspaces yet, the switch is tried and the server answers.
 */
export function pushFromElsewhere(target: PushTarget, currentCompanyId: string | null | undefined, workspaces: ReadonlyArray<{ companyId: string }> | undefined): boolean {
  if (!needsWorkspaceSwitch(target, currentCompanyId) || !workspaces?.length) return false;
  return !workspaces.some((w) => w.companyId === target.companyId);
}

/** How long "Not now" to the notification question is kept before it is asked again. */
export const PUSH_ASK_AGAIN_MS = 14 * 24 * 60 * 60 * 1000;

/** Whether to say why notifications are wanted, before the phone's own permission question. */
export function shouldExplainPush(permission: { granted: boolean; canAskAgain: boolean }, declinedAt: number | null, now: number): boolean {
  if (permission.granted || !permission.canAskAgain) return false;
  return declinedAt === null || !Number.isFinite(declinedAt) || now - declinedAt >= PUSH_ASK_AGAIN_MS;
}

/** Why notifications are wanted, said before the phone's own question. Somebody who works only for HR has no stock here. */
export function pushReason(hrAlone: boolean): string {
  return hrAlone ? 'Get told when something in HR waits for an answer.' : 'Get told when something needs your approval or your stock runs low.';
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

/**
 * The switches the phone shows: only those that decide a push the server sends. The others the
 * server keeps (the website shows them) control nothing on a phone.
 */
type AlwaysThere = 'pushEnabled' | 'lowStockAlert' | 'grCreated' | 'poApprovalRequired' | 'deviceAlert';
/** An older server does not send these, and refuses them. */
const SENT_LATELY = ['assistantNotices'] as const;
type SentLately = (typeof SENT_LATELY)[number];
export type PreferenceKey = AlwaysThere | SentLately;

export type NotificationPreferences = Record<AlwaysThere, boolean> & Partial<Record<SentLately, boolean>>;

type PreferenceGroup = { title: string; notForHrAlone?: true; items: Array<{ key: PreferenceKey; label: string }> };
/** `notForHrAlone`: nothing for somebody who works only for HR. */
export const PREFERENCE_GROUPS: readonly PreferenceGroup[] = [
  { title: 'Ask AI', notForHrAlone: true, items: [
    { key: 'assistantNotices', label: 'Papers read and drafts waiting' },
  ] },
  { title: 'Stock and buying', notForHrAlone: true, items: [
    { key: 'lowStockAlert', label: 'Low stock' },
    { key: 'grCreated', label: 'Goods received' },
    { key: 'poApprovalRequired', label: 'New purchase orders' },
  ] },
  { title: 'Security', items: [
    { key: 'deviceAlert', label: 'A WhatsApp number linked to your account' },
  ] },
];

const isSentLately = (key: PreferenceKey): key is SentLately => (SENT_LATELY as readonly PreferenceKey[]).includes(key);

/** The groups with the switches that this server knows, for whoever looks. */
export const preferenceGroups = (preferences: NotificationPreferences, hrAlone: boolean): PreferenceGroup[] =>
  PREFERENCE_GROUPS.filter((group) => !(hrAlone && group.notForHrAlone))
    .map((group) => ({ ...group, items: group.items.filter(({ key }) => preferences[key] !== undefined) }))
    .filter(({ items }) => items.length > 0);

/** Only the switches shown here, as booleans (missing ones stay on, the server's default). One that an older server does not know is left out. */
export function toPreferences(raw: Record<string, unknown> | null | undefined): NotificationPreferences {
  const keys: PreferenceKey[] = ['pushEnabled', ...PREFERENCE_GROUPS.flatMap((g) => g.items.map((i) => i.key))];
  const sent = keys.filter((key) => !isSentLately(key) || typeof raw?.[key] === 'boolean');
  return Object.fromEntries(sent.map((k) => [k, raw?.[k] !== false])) as NotificationPreferences;
}
