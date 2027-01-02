/**
 * What stands on the Home of Inventory: which figures somebody sees there, where each comes from, and what its row says and opens. It goes by rights and never by the
 * name of a role, as a company can change what its roles may do. What is owed, the cash and the profit stand in Accounting. Pure, tested in blocks.test.ts.
 */
import type { Ionicons } from '@expo/vector-icons';
import type { DashboardAnswer } from '@/contracts/start';
import type { Tone } from '@/components/ui';
import { countText } from '@/lib/accounting-home';
import { isClosedToAll } from '@/lib/apps/resolve';
import { formatMoney } from '@/lib/format';
import type { ActionContext } from '@/lib/kit/actions';
import { lowStockPage } from '@/lib/low-stock';
import { ordersToReceivePage } from '@/lib/purchase-order-list';

type Modules = Readonly<Record<string, { usable: boolean; blockedBy?: string | null } | undefined>> | undefined;
/** Who looks at Home. `modules`: those of the settings. */
export type Looker = Pick<ActionContext, 'can' | 'sees' | 'serverCan'> & { modules: Modules };

/** `summary`: it stands in the one answer that has most of the figures of Home. `own`: it is asked for alone, for somebody who does not get that answer. */
export type Source = 'summary' | 'own';
export type HomePlan = {
  /** The one answer is asked for. */
  summary: boolean;
  sales: boolean;
  purchases: boolean;
  lowStock: Source | null;
  toReceive: Source | null;
  /** `none`: the way to them, without a number. */
  drafts: 'summary' | 'none' | null;
  openOrders: 'summary' | null;
  /** An open shift of this person is looked for. */
  till: boolean;
};

export function homePlan({ can, sees, serverCan, modules }: Looker): HomePlan {
  const isOff = (name: string) => {
    const module = modules?.[name];
    return module !== undefined && isClosedToAll(module);
  };
  // For most roles the settings call this module closed, as its page on the website is for the owner and admins. The server asks for the right alone.
  const summary = can('report:view') && !isOff('dashboard');
  const seesProducts = can('product:read') && !isOff('products');
  return {
    summary,
    sales: summary && !isOff('invoices'),
    purchases: summary && sees('purchase-orders'),
    lowStock: summary && (sees('low-stock') || seesProducts) ? 'summary' : sees('low-stock') ? 'own' : null,
    toReceive: !sees('purchase-orders') ? null : summary ? 'summary' : serverCan('orders-to-receive') ? 'own' : null,
    drafts: !sees('goods-receipts') ? null : summary ? 'summary' : 'none',
    openOrders: summary && sees('sales-orders') ? 'summary' : null,
    till: sees('pos') && can('shop:read'),
  };
}

export type HomeRow = {
  id: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  title: string;
  /** The number or the amount, which stands out. */
  figure?: string;
  about?: string;
  /** Null: it opens nothing. */
  route: string | null;
};

// ---- Today

/** What was sold and ordered from one day to another, in the currency that the company keeps its books in. */
export type Period = { from: string; to: string; sales: number; bills: number; returned: number; purchases: number; orders: number };

/** What is sent for it. The days are named, as the server would take a day of its own, which is still yesterday until half past five in the morning in India. */
export const summaryQuery = (shopId: string, { from, to }: { from: string; to: string }) => ({ ...(shopId ? { shop_id: shopId } : {}), date_from: from, date_to: to });

/** Null from an older server, which sends none. */
export function toPeriod(raw: DashboardAnswer['period']): Period | null {
  if (!raw?.from || !raw.to) return null;
  const figure = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
  return { from: raw.from.slice(0, 10), to: raw.to.slice(0, 10), sales: figure(raw.salesTotal), bills: figure(raw.salesCount), returned: figure(raw.salesReturns), purchases: figure(raw.purchasesTotal), orders: figure(raw.purchasesCount) };
}

/** Yesterday’s figures stay on the phone, and are not to be taken for those of today. */
export const isOf = (period: Period | null | undefined, day: string): period is Period => period?.from === day && period.to === day;

/** "37 bills, ₹320.00 returned" */
export function billsText({ bills, returned }: Pick<Period, 'bills' | 'returned'>, currency: string | null): string {
  return [countText(bills, 'bill'), ...(returned > 0 ? [`${formatMoney(returned, currency)} returned`] : [])].join(', ');
}
export const ordersText = ({ orders }: Pick<Period, 'orders'>): string => countText(orders, 'purchase order');

/** `route`: where the same amounts stand. */
export function todayRows({ sales, purchases }: Pick<HomePlan, 'sales' | 'purchases'>, period: Period, { currency, route }: { currency: string | null; route: string | null }): HomeRow[] {
  return [
    ...(sales ? [{ id: 'sales', icon: 'receipt-outline', tone: 'success', title: 'Sales', figure: formatMoney(period.sales, currency), about: billsText(period, currency), route } as const] : []),
    ...(purchases ? [{ id: 'purchases', icon: 'cart-outline', tone: 'info', title: 'Purchases', figure: formatMoney(period.purchases, currency), about: ordersText(period), route } as const] : []),
  ];
}

// ---- Stock

/** Undefined: on its way. Null: it could not be read. */
export type Count = number | null | undefined;
export type StockCounts = { lowStock: Count; /** Such as "2 of them out of stock". */ lowStockAbout?: string; toReceive: Count; drafts: Count; openOrders: Count };

/**
 * How many of those that are low are out of stock. The answer names the lowest only, so that when all of them are out there can be more. Undefined while it says nothing
 * that is worth a line.
 */
export function outOfStockText(count: number, lowest: readonly { currentStock?: unknown }[]): string | undefined {
  const out = lowest.filter(({ currentStock }) => currentStock !== undefined && currentStock !== null && Number(currentStock) <= 0).length;
  if (out === 0) return undefined;
  return out === lowest.length && count > out ? `At least ${out} of them out of stock` : outText(out);
}
/** The same where the server says how many. */
export const outText = (out: number): string | undefined => (out > 0 ? `${out} of them out of stock` : undefined);

const NOT_READ = 'How many could not be read';
/** What is there to be done with the stock. Nothing stands there for what is zero, or on its way. `shopId`: the one that the figures are of, '' for every shop. */
export function stockRows(plan: HomePlan, counts: StockCounts, { shopId, seesLowStock }: { shopId: string; seesLowStock: boolean }): HomeRow[] {
  const ofShop = shopId ? `&shop=${shopId}` : '';
  const row = (isAsked: boolean, count: Count, made: Omit<HomeRow, 'figure' | 'about'>, about?: string): HomeRow[] => {
    if (!isAsked || count === undefined || count === 0) return [];
    return [{ ...made, ...(count === null ? { about: NOT_READ } : { figure: String(count), about }) }];
  };
  return [
    ...row(plan.lowStock !== null, counts.lowStock, { id: 'low-stock', icon: 'alert-circle-outline', tone: 'danger', title: 'Low stock', route: seesLowStock ? lowStockPage(shopId) : '/products?show=low_stock' }, counts.lowStockAbout).map(
      // The list of the products counts in another way, so there the number would not be that of the list.
      (low) => (seesLowStock || low.figure === undefined ? low : { ...low, figure: undefined, about: 'See which ones in Products' }),
    ),
    ...row(plan.toReceive !== null, counts.toReceive, { id: 'to-receive', icon: 'document-text-outline', tone: 'warning', title: 'Orders to receive', route: ordersToReceivePage(shopId) }, 'Something is still to come'),
    ...(plan.drafts === 'none'
      ? [{ id: 'drafts', icon: 'enter-outline', tone: 'info', title: 'Draft receipts', about: 'See whether one waits to be posted', route: '/goods-receipts?status=DRAFT' } as const]
      : row(plan.drafts !== null, counts.drafts, { id: 'drafts', icon: 'enter-outline', tone: 'info', title: 'Draft receipts', route: `/goods-receipts?status=DRAFT${ofShop}` }, 'Not posted, so not in stock yet')),
    ...row(plan.openOrders !== null, counts.openOrders, { id: 'open-orders', icon: 'cart-outline', tone: 'primary', title: 'Open sales orders', route: `/sales-orders?status=CONFIRMED${ofShop}` }, 'Something is still to ship'),
  ];
}

// ---- Whether something waits

/** `unknown`: it was asked for and not answered, or nobody can say. */
export type Waiting = 'some' | 'none' | 'unknown';
export const waitingOf = (count: Count): Waiting => (count === undefined || count === null ? 'unknown' : count > 0 ? 'some' : 'none');
/** Home says that nothing waits only when all of it is known. */
export const allOf = (parts: readonly Waiting[]): Waiting => (parts.includes('some') ? 'some' : parts.includes('unknown') ? 'unknown' : 'none');

export function stockWaits(plan: HomePlan, counts: StockCounts): Waiting {
  const asked = ([[plan.lowStock, counts.lowStock], [plan.toReceive, counts.toReceive], [plan.openOrders, counts.openOrders]] as const).flatMap(([source, count]) => (source ? [waitingOf(count)] : []));
  const drafts: Waiting[] = plan.drafts === null ? [] : [plan.drafts === 'none' ? 'unknown' : waitingOf(counts.drafts)];
  return allOf([...asked, ...drafts]);
}
