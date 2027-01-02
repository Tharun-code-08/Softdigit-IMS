import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import type { ModuleKey } from '@/common/config/module-registry';
import type { AgentFeatureFlag } from '../ai/tools/tool-registry';
import type { TaskRecordKind } from '../tasks/task-records';

/**
 * Where the person is in the app, as one line for the model, so "this", "these" and "here" have something to point at
 * ("which of these is overdue?" on the Invoices page). The app sends the route it is on; only routes listed here
 * count, a record id only if it is a UUID, and nothing else of the path (or its query) goes to the model. The line says
 * where the person is, not what is on the page: any figure still comes from a tool, with the person's own permissions.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** The kinds of record that have a page of their own, which the assistant can open too (`open_record`). */
export type RecordKind = Extract<
  TaskRecordKind,
  | 'invoice' | 'sales-order' | 'purchase-order' | 'goods-receipt' | 'supplier-bill' | 'stock-count' | 'sales-quotation' | 'delivery-note' | 'goods-issue'
  | 'stock-transfer' | 'customer' | 'supplier' | 'product'
>;

export type RecordPage = {
  /** What stands between the slash and the id in the page's address. */
  at: string;
  /** What one of them is called. */
  name: string;
  /** What its page asks for: any one of these. */
  rights: readonly [string, ...string[]];
  module: ModuleKey;
  /** The part of the assistant a company can switch off. */
  area: AgentFeatureFlag;
};

/** The pages that show one record. The assistant opens it under the rules of its page. */
export const RECORD_PAGES: Readonly<Record<RecordKind, RecordPage>> = {
  invoice: { at: 'invoices', name: 'invoice', rights: ['shop:read'], module: 'invoices', area: 'sales' },
  // The website calls it /sales, the phone app /sales-orders.
  'sales-order': { at: 'sales(?:-orders)?', name: 'sales order', rights: ['shop:read'], module: 'sales', area: 'sales' },
  'purchase-order': { at: 'purchase-orders', name: 'purchase order', rights: ['purchase_order:read'], module: 'purchase-orders', area: 'purchase' },
  'goods-receipt': { at: 'goods-receipts', name: 'goods receipt', rights: ['goods_receipt:read'], module: 'goods-receipts', area: 'purchase' },
  'supplier-bill': { at: 'supplier-bills', name: 'supplier bill', rights: ['shop:read'], module: 'supplier-bills', area: 'purchase' },
  'stock-count': { at: 'stocktakes', name: 'stock count', rights: ['shop:read', 'stock:read'], module: 'warehouse', area: 'stock' },
  'sales-quotation': { at: 'quotations', name: 'quotation', rights: ['shop:read'], module: 'sales-quotations', area: 'sales' },
  'delivery-note': { at: 'delivery-notes', name: 'delivery note', rights: ['shop:read'], module: 'dispatch', area: 'sales' },
  'goods-issue': { at: 'goods-issues', name: 'goods issue', rights: ['goods_issue:read'], module: 'goods-issues', area: 'stock' },
  'stock-transfer': { at: 'stock-transfers', name: 'stock transfer', rights: ['stock_transfer:read'], module: 'stock-transfers', area: 'stock' },
  customer: { at: 'customers', name: 'customer', rights: ['shop:read'], module: 'customers', area: 'sales' },
  supplier: { at: 'suppliers', name: 'supplier', rights: ['supplier:read'], module: 'suppliers', area: 'purchase' },
  product: { at: 'products', name: 'product', rights: ['product:read'], module: 'products', area: 'stock' },
};

export const RECORD_KINDS = Object.keys(RECORD_PAGES) as RecordKind[];

const RECORD_ROUTES = RECORD_KINDS.map((kind) => ({ kind, pattern: new RegExp(`^/${RECORD_PAGES[kind].at}/(${UUID})(?:/report)?$`, 'i') }));

/** A page with a list or figures, by its route, named as the sidebar names it. `onPhone`: where the phone app calls it something else. */
const PAGES: { pattern: RegExp; label: string; onPhone?: string; /** No tool reads what is listed there. */ isUnread?: true }[] = [
  { pattern: /^\/$/, label: 'the Home dashboard', onPhone: 'Home' },
  { pattern: /^\/products(\/new)?$/, label: 'the Products page' },
  { pattern: /^\/stock(\/[a-z-]+)?$/, label: 'the Stock overview' },
  { pattern: /^\/goods-receipts(\/new)?$/, label: 'the Goods Receipt page', onPhone: 'the Goods receipts list' },
  { pattern: /^\/goods-issues(\/new)?$/, label: 'the Goods Issues page', onPhone: 'the Goods issues list' },
  { pattern: /^\/stock-transfers(\/new)?$/, label: 'the Stock transfers page' },
  { pattern: /^\/stocktakes(\/new)?$/, label: 'the Stock counts page' },
  { pattern: /^\/purchase-orders(\/new)?$/, label: 'the Purchase orders page' },
  { pattern: /^\/suppliers(\/new)?$/, label: 'the Suppliers page' },
  { pattern: /^\/customers(\/new)?$/, label: 'the Customers page' },
  { pattern: /^\/sales(-orders)?(\/new)?$/, label: 'the Sales orders page' },
  { pattern: /^\/invoices(\/new)?$/, label: 'the Invoices page', onPhone: 'the Customer bills list' },
  // Pages of the phone app.
  { pattern: /^\/low-stock$/, label: 'the list of products that are low in stock' },
  { pattern: /^\/stock-movements$/, label: 'the list of stock movements' },
  { pattern: /^\/cash-bank$/, label: 'the Cash and bank page, with the balance of each account', isUnread: true },
  { pattern: /^\/cash-expenses(\/new)?$/, label: 'the list of cash expenses', isUnread: true },
  { pattern: /^\/supplier-quotes$/, label: 'the list of quote requests to suppliers', isUnread: true },
  { pattern: /^\/serial-numbers$/, label: 'the list of serial numbers', isUnread: true },
  { pattern: /^\/supplier-bills(\/new)?$/, label: 'the Supplier bills page' },
  { pattern: /^\/reports(\/[a-z-]+)?$/, label: 'the Reports page' },
];

/** The path of a route without its query, or null for what is not a route at all. */
function pathOf(route: unknown): string | null {
  if (typeof route !== 'string' || route.length > 200) return null;
  return route.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/';
}

/** The record whose page a route is, or null. */
export function recordOnPage(route: unknown): { kind: RecordKind; id: string } | null {
  const path = pathOf(route);
  if (path === null) return null;
  for (const { kind, pattern } of RECORD_ROUTES) {
    const id = pattern.exec(path)?.[1];
    if (id) return { kind, id: id.toLowerCase() };
  }
  return null;
}

/** The line for the model, or null when the route is unknown or not a route at all. */
export function pageNote(route: unknown, isPhone = isPhoneAppRequest()): string | null {
  const record = recordOnPage(route);
  if (record) {
    return `The person is looking at one ${RECORD_PAGES[record.kind].name} (kind ${record.kind}, id ${record.id}). "This", "it", "here", "isme", "iska", "yeh", "यह", "इसमें", "இது", "இதில்", "idhula" and a question about goods, money or dates that does not say of which order, bill or party ("how much is still to come?") mean that record: open it with open_record before you answer, and never ask which one is meant. When the message names another record, or asks about the whole business ("today's sales"), that is meant.`;
  }
  const path = pathOf(route);
  const page = path === null ? undefined : PAGES.find(({ pattern }) => pattern.test(path));
  if (page?.isUnread) return `The person is on ${page.label}. "Here", "this page" or "these" mean what is listed there, which you cannot read: say so, and that the page itself shows it. Never guess a figure of it.`;
  return page ? `The person is on ${(isPhone && page.onPhone) || page.label}. "Here", "this page" or "these" mean what is listed there: look it up with the tools. Ask only if the page does not settle what they mean.` : null;
}

/** What is kept of a route with the question that was asked there: the path of a known page, and never its query. */
export function pageToKeep(route: unknown): string | undefined {
  return pageNote(route) === null ? undefined : (pathOf(route) ?? undefined);
}
