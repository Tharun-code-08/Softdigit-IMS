import { WooError, wooRequest, type WooAccess, type WooCall } from './woocommerce-rest';

/**
 * Orders in (#195): the store's orders, oldest change first, for the import to
 * turn into SoftdigitIMS sales orders. Reads `modified_after` (WooCommerce
 * 5.8+) with `dates_are_gmt` (5.4+).
 */

/** Import the store's new orders as sales orders (an order sync). */
export const WOO_ORDERS_ACTION = 'woocommerce.orders.import';
/** The link entity an imported order is stored under: externalId the WooCommerce order id, localId the sales order. */
export const WOO_ORDER_LINK = 'woocommerce-order';
/**
 * How the orders SoftdigitIMS itself makes in WooCommerce (an invoice's) say so, so they are never
 * imported back: created_via, which WooCommerce takes on a new order from 9.9 (before, every REST
 * order is "rest-api"), and the payment method, which every version keeps.
 */
export const WOO_CREATED_VIA = 'softdigit-ims';
export const WOO_PAYMENT_METHOD = 'softdigit-ims';
/** Orders one page reads. */
export const WOO_ORDERS_PER_PAGE = 50;
/** Pages one run reads past a second shared by a whole page of orders (a bulk edit), before it gives up. */
export const WOO_SAME_SECOND_PAGES = 20;
/**
 * The statuses of an order that is a sale: WooCommerce has taken its stock
 * (on hold, processing) or it is done (completed). A pending order is not paid
 * yet; it is read once it moves on.
 */
export const WOO_SALE_STATUSES = ['on-hold', 'processing', 'completed'] as const;
/** The fields an import reads, so a page stays small (WordPress's _fields; a store that ignores it sends everything). */
const ORDER_FIELDS = ['id', 'number', 'status', 'created_via', 'payment_method', 'currency', 'date_created_gmt', 'date_modified_gmt', 'customer_id', 'billing', 'line_items'];

export type WooOrderLine = {
  readonly sku: string | null;
  readonly name: string;
  readonly quantity: number;
  /** After discounts, before tax: WooCommerce keeps line totals without tax. */
  readonly total: number;
  readonly totalTax: number;
};

export type WooOrder = {
  readonly id: number;
  /** The order number the store shows (its id, unless a plugin numbers orders). */
  readonly number: string;
  readonly status: string;
  readonly createdVia: string;
  readonly paymentMethod: string;
  readonly currency: string;
  /** ISO times, UTC. */
  readonly createdAt: string;
  readonly modifiedAt: string;
  /** The customer's account, 0 for a guest. */
  readonly customerId: number;
  readonly billing: { readonly firstName: string; readonly lastName: string; readonly company: string; readonly email: string | null; readonly phone: string | null };
  readonly lines: readonly WooOrderLine[];
};

/** A UTC time as WooCommerce's date filters take it with dates_are_gmt: with no offset, which every version reads as given. */
export const wooDate = (date: Date) => date.toISOString().slice(0, 19);

/** A *_gmt date from WooCommerce (UTC, no offset) as an ISO time, or null. */
export function fromWooGmt(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return null;
  const time = new Date(`${value.slice(0, 19)}Z`);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const money = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/** One order as the API gives it, checked; a store that answers otherwise is refused, not guessed at. */
function parseOrder(raw: unknown): WooOrder {
  const o = (raw ?? {}) as Record<string, unknown>;
  const createdAt = fromWooGmt(o.date_created_gmt);
  const modifiedAt = fromWooGmt(o.date_modified_gmt);
  if (typeof o.id !== 'number' || !createdAt || !modifiedAt || !Array.isArray(o.line_items)) {
    throw new WooError(`the store answered an order without its id, dates or lines (${String(o.id ?? '?')})`, false);
  }
  const billing = (o.billing ?? {}) as Record<string, unknown>;
  const lines = (o.line_items as Record<string, unknown>[]).map((l) => ({
    sku: text(l.sku) || null,
    name: text(l.name) || 'Item',
    quantity: Number(l.quantity),
    total: money(l.total),
    totalTax: money(l.total_tax),
  }));
  if (lines.some((l) => !Number.isFinite(l.quantity) || Number.isNaN(l.total) || Number.isNaN(l.totalTax))) {
    throw new WooError(`order ${o.id}: a line without its quantity or totals`, false);
  }
  return {
    id: o.id,
    number: text(o.number) || String(o.id),
    status: text(o.status),
    createdVia: text(o.created_via),
    paymentMethod: text(o.payment_method),
    currency: text(o.currency).toUpperCase(),
    createdAt,
    modifiedAt,
    customerId: typeof o.customer_id === 'number' ? o.customer_id : 0,
    billing: {
      firstName: text(billing.first_name),
      lastName: text(billing.last_name),
      company: text(billing.company),
      email: text(billing.email).toLowerCase() || null,
      phone: text(billing.phone) || null,
    },
    lines,
  };
}

/**
 * One page of the sale-status orders changed after `since` (every such order when null), oldest
 * change first. WooCommerce's modified_after is exclusive and to the second, so the page starts a
 * second early: orders that share the cursor's second are read again, and the import skips what it
 * has seen. A store that ignores modified_after (WooCommerce before 5.8) answers older orders: that
 * is refused, so its whole history is never imported.
 */
export async function ordersChangedSince(access: WooAccess, since: Date | null, call: WooCall, page = 1): Promise<{ orders: WooOrder[]; more: boolean }> {
  const res = await wooRequest<unknown>(
    access,
    'GET',
    '/orders',
    {
      query: {
        status: WOO_SALE_STATUSES,
        orderby: 'modified',
        order: 'asc',
        per_page: WOO_ORDERS_PER_PAGE,
        page,
        _fields: ORDER_FIELDS,
        ...(since ? { modified_after: wooDate(new Date(since.getTime() - 1000)), dates_are_gmt: true } : {}),
      },
    },
    call,
  );
  if (!Array.isArray(res.data)) throw new WooError('the store did not answer a list of orders', false);
  const orders = res.data.map(parseOrder);
  if (since && orders.some((o) => Date.parse(o.modifiedAt) < since.getTime() - 2000)) {
    throw new WooError('the store ignored modified_after: the order import needs WooCommerce 5.8 or later', false);
  }
  return { orders, more: res.totalPages !== null ? page < res.totalPages : orders.length === WOO_ORDERS_PER_PAGE };
}

/** An order SoftdigitIMS made in the store, by either mark. */
export const isOwnOrder = (order: Pick<WooOrder, 'createdVia' | 'paymentMethod'>) => order.createdVia === WOO_CREATED_VIA || order.paymentMethod === WOO_PAYMENT_METHOD;

/** Why an order is not imported at all, or null when it should be. */
export function skipReason(order: WooOrder): string | null {
  if (isOwnOrder(order)) return 'made by SoftdigitIMS';
  if (!(WOO_SALE_STATUSES as readonly string[]).includes(order.status)) return `status ${order.status || 'unknown'}`;
  if (!order.lines.some((l) => l.sku && l.quantity > 0)) return 'no line with a SKU';
  return null;
}

/**
 * A sales order line's price before tax, and its tax rate, from a WooCommerce line. WooCommerce
 * keeps a line's total without tax and its tax beside it, whether the store shows prices with tax
 * or not; it gives no rate per line, so the rate is the line's tax over its total, as a fraction
 * (0.18 is 18%), to the nearest whole percent when it is that close.
 */
export function lineAmounts(line: WooOrderLine): { unitPrice: number; taxRate: number } {
  const unitPrice = line.quantity > 0 ? line.total / line.quantity : 0;
  const rate = line.total > 0 ? line.totalTax / line.total : 0;
  const whole = Math.round(rate * 100) / 100;
  return { unitPrice: Math.round(unitPrice * 100) / 100, taxRate: Math.abs(rate - whole) < 0.0005 ? whole : Math.round(rate * 10_000) / 10_000 };
}
