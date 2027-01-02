/** The reports on sales by day and by shop, and on how long goods have been lying there: what the phone reads of their answers, and the words. Pure, tested in sales-reports.test.ts. */
import type { ListPage, PageAt } from '@/lib/paged';
import { fieldsOf, figure, words, type Fields } from '@/lib/report-page';

/** The rows of an answer, which the server puts into one envelope or into several, once inside of other `rows`. */
function rowsIn(body: unknown): unknown[] {
  let found = fieldsOf(body);
  for (let depth = 0; depth < 4; depth += 1) {
    if (Array.isArray(found.rows)) return found.rows;
    found = fieldsOf(found.rows ?? found.data);
  }
  return [];
}
/** Two amounts of one currency together, to the paisa. */
const sum = (one: number, other: number) => Math.round((one + other) * 100) / 100;

// ---- Sales by day

/** One shop on one day, in one currency. Amounts of two currencies are never added up. */
export type DayRow = {
  key: string;
  day: string;
  shopId: string;
  currency: string;
  bills: number;
  /** What the bills come to, as Home counts it, and what was credited for returns on that day. */
  sales: number;
  returned: number;
  tax: number;
  averageBill: number;
  /** What was paid on that day, also for older bills. */
  cash: number;
  upi: number;
  card: number;
  other: number;
};
export function toDayRow(raw: unknown): DayRow {
  const row = fieldsOf(raw);
  const [day, shopId, currency] = [words(row.day).slice(0, 10), words(row.shop_id), words(row.currency)];
  const returned = figure(row.returns);
  return {
    key: [day, shopId, currency].join('|'), day, shopId, currency, bills: figure(row.transactions),
    // The server sends them without what was returned.
    sales: sum(figure(row.net_sales), returned), returned,
    tax: figure(row.tax), averageBill: figure(row.average_bill), cash: figure(row.cash_received), upi: figure(row.upi_received), card: figure(row.card_received), other: figure(row.other_received),
  };
}

/** So many rows come at a time. */
export const DAY_ROWS = 50;
/** The server does not say how many there are: there can be more for as long as a page is full. */
export function readDayRows(body: unknown, map: (raw: unknown) => DayRow, at: PageAt): ListPage<DayRow> {
  const items = rowsIn(body).map(map);
  return { items, next: items.length >= DAY_ROWS ? (typeof at === 'number' ? at : 1) + 1 : null, total: null };
}

// ---- Shops beside each other

/** One shop in one currency. `currency` null: credit that belongs to no bill, so that nobody knows its currency. */
export type ShopSales = { key: string; shopId: string; shopName: string; currency: string | null; bills: number; sales: number; returned: number; tax: number; averageBill: number; purchases: number; orders: number };
const NO_CURRENCY = 'UNLINKED';
function toShopSales(raw: unknown): ShopSales {
  const row = fieldsOf(raw);
  const [shopId, currency] = [words(row.shop_id), words(row.currency)];
  return {
    key: [shopId, currency].join('|'), shopId, shopName: words(row.shop_name), currency: currency === NO_CURRENCY ? null : currency, bills: figure(row.transactions), sales: figure(row.gross_sales),
    returned: figure(row.returns), tax: figure(row.tax), averageBill: figure(row.average_bill), purchases: figure(row.purchasing), orders: figure(row.purchase_orders),
  };
}
/** In the order of the server: the most sales first. */
export const readShopRows = (body: unknown): ShopSales[] => rowsIn(body).map(toShopSales);

// ---- Stock ageing

/** The names of the server. */
export const AGE_BANDS = ['0-30', '31-60', '61-90', '90+'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];
export const AGE_WORDS: Readonly<Record<AgeBand, string>> = { '0-30': 'Up to 30 days', '31-60': '31 to 60 days', '61-90': '61 to 90 days', '90+': 'Over 90 days' };
/** In an address, where "+" can come back as a blank. */
export const AGE_IN_ADDRESS: Readonly<Record<AgeBand, string>> = { '0-30': 'to-30', '31-60': 'to-60', '61-90': 'to-90', '90+': 'over-90' };
export const AGES_ASKED: readonly string[] = AGE_BANDS.map((band) => AGE_IN_ADDRESS[band]);
export const bandAsked = (asked: string | undefined): AgeBand | undefined => AGE_BANDS.find((band) => AGE_IN_ADDRESS[band] === asked);

export type AgeingRow = { key: string; productId: string; productCode: string; name: string; shopId: string; currentStock: number; days: number; value: number; lastMovedAt: string | null };
export type AgeingBand = { band: AgeBand; items: number; value: number };
export type Ageing = { rows: AgeingRow[]; bands: AgeingBand[] };
/** The server sends the oldest, and no more than these. */
export const MOST_AGEING = 200;

function toAgeingRow(row: Fields, at: number): AgeingRow {
  return {
    key: String(at), productId: words(row.productId), productCode: words(row.productCode), name: words(row.description), shopId: words(row.shopId),
    currentStock: figure(row.currentStock), days: figure(row.ageDays), value: figure(row.stockValue), lastMovedAt: words(row.lastMovementAt) || null,
  };
}
export function readAgeing(body: unknown): Ageing {
  const outer = fieldsOf(body);
  const report = 'data' in outer ? fieldsOf(outer.data) : outer;
  const sums = Array.isArray(report.buckets) ? report.buckets.map(fieldsOf) : [];
  return {
    rows: rowsIn(report).map((raw, at) => toAgeingRow(fieldsOf(raw), at)),
    bands: AGE_BANDS.map((band) => {
      const found = sums.find(({ bucket }) => bucket === band);
      return { band, items: figure(found?.itemCount), value: figure(found?.totalValue) };
    }),
  };
}
