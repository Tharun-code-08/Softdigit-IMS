import { humanizeCode } from '@/lib/format';
import { addDays } from '@/lib/kit/dates';
import type { Status, StatusTone } from '@/lib/kit/status';
import { fieldsOf, figure, words, type Fields } from '@/lib/report-page';

/** The four reports on stock and sales: their answers, and the words of the website for what they advise. Pure, tested in stock-reports.test.ts. */

/** The days that the movements of a product look back. */
export const REPORT_DAYS = 90;
/** Which shops the figures are of, for somebody who has several. */
export function shopsShown(shops: readonly { id: string; shopName: string }[], listShopId: string): string | undefined {
  if (shops.length < 2) return undefined;
  return shops.find(({ id }) => id === listShopId)?.shopName ?? 'All shops';
}

/** From so many days ago to today, as YYYY-MM-DD. */
export const lastDays = (today: string, days = REPORT_DAYS) => ({ from: addDays(today, -days), to: today });

/** How the last of some months stands to the one before it. */
export function monthTrend(months: readonly number[]): string {
  const [before = 0, now = 0] = months.length > 1 ? months.slice(-2) : [0, ...months];
  if (before === 0) return now > 0 ? 'New this month' : 'None this month';
  const change = Math.round(((now - before) / before) * 100);
  return `${change >= 0 ? '+' : ''}${change}% vs last month`;
}

type Product = {
  productId: string;
  productCode: string;
  name: string;
  category: string | null;
  /** Its place in the report, which `readReport` counts. */
  at: number;
};
const productOf = (raw: Fields): Product => ({ productId: words(raw.productId), productCode: words(raw.productCode), name: words(raw.name), category: words(raw.category) || null, at: 0 });
export const placeOf = ({ at }: { at: number }): string => String(at);

const word = (table: Record<string, Status>, code: string): Status => table[code] ?? { label: humanizeCode(code) || 'Unknown', tone: 'default' };
const is = (label: string, tone: StatusTone = 'default'): Status => ({ label, tone });

// ---- Dead stock
export type DeadStockRow = Product & { supplier: string; currentStock: number; stockValue: number; daysUnsold: number; severity: string; recommendation: string };
export type DeadStockSums = { items: number; quantity: number; value: number };
export function toDeadStockRow(raw: unknown): DeadStockRow {
  const row = fieldsOf(raw);
  return { ...productOf(row), supplier: words(row.supplier), currentStock: figure(row.currentStock), stockValue: figure(row.stockValue), daysUnsold: figure(row.daysUnsold), severity: words(row.severity), recommendation: words(row.recommendation) };
}
export const deadStockSums = (summary: Fields): DeadStockSums => ({ items: figure(summary.totalDeadItems), quantity: figure(summary.totalDeadQty), value: figure(summary.totalDeadValue) });
const SEVERITY = { CRITICAL: is('Critical', 'danger'), HIGH: is('High', 'warning'), MEDIUM: is('Medium') };
export const severityOf = (code: string): Status => word(SEVERITY, code);
const DEAD_STOCK_ADVICE = { STOP_REORDER: is('Stop ordering'), OFFER_DISCOUNT: is('Offer discount'), MONITOR: is('Monitor closely') };
export const deadStockAdvice = (code: string): string => word(DEAD_STOCK_ADVICE, code).label;

// ---- What to reorder
export type ReorderRow = Product & { currentStock: number; minStockLevel: number; avgSalesPerDay: number; daysRemaining: number; suggestedOrderQty: number; urgency: string };
export type ReorderSums = { urgent: number; warning: number; healthy: number };
export function toReorderRow(raw: unknown): ReorderRow {
  const row = fieldsOf(raw);
  return {
    ...productOf(row), currentStock: figure(row.currentStock), minStockLevel: figure(row.minStockLevel), avgSalesPerDay: figure(row.avgSalesPerDay),
    daysRemaining: figure(row.daysRemaining), suggestedOrderQty: figure(row.suggestedOrderQty), urgency: words(row.urgency),
  };
}
export const reorderSums = ({ urgent, warning, normal }: Fields): ReorderSums => ({ urgent: figure(fieldsOf(urgent).count), warning: figure(fieldsOf(warning).count), healthy: figure(fieldsOf(normal).count) });
const URGENCY = { HIGH: is('Order today', 'danger'), MEDIUM: is('Order this week', 'warning'), LOW: is('Monitor') };
export const urgencyOf = (code: string): Status => word(URGENCY, code);

/** The server says so many days for a product that was not sold at all. */
const NEVER_SOLD_OUT = 999;
/** Inside a sentence. */
export const daysLeft = (days: number): string => (days >= NEVER_SOLD_OUT ? 'no sales' : days === 1 ? '1 day left' : `${days} days left`);

// ---- Profit by product
export type ProfitRow = Product & { unitsSold: number; revenue: number; cogs: number; profit: number; margin: number; recommendation: string };
export type ProfitSums = { revenue: number; cogs: number; profit: number; margin: number; lossMaking: number };
export function toProfitRow(raw: unknown): ProfitRow {
  const row = fieldsOf(raw);
  return {
    ...productOf(row), unitsSold: figure(row.unitsSold), revenue: figure(row.revenue), cogs: figure(row.cogs), profit: figure(row.profit),
    // An older server names it `margin`.
    margin: figure(row.marginPercentage ?? row.margin), recommendation: words(row.recommendation),
  };
}
export const profitSums = (summary: Fields): ProfitSums => ({
  revenue: figure(summary.totalRevenue), cogs: figure(summary.totalCogs), profit: figure(summary.totalProfit), margin: figure(summary.avgMargin), lossMaking: figure(summary.lossMakingProducts),
});
const PROFIT_ADVICE = { STOP_SELLING: is('Stop selling', 'danger'), REDUCE_DISCOUNT: is('Reduce discount', 'warning'), MONITOR: is('Monitor'), PROMOTE: is('Promote', 'success') };
export const profitAdvice = (code: string): Status => word(PROFIT_ADVICE, code);

// ---- What moves fast. It comes all at once, up to `limit` rows.
export type MovementRow = { /** '' from an older server. */ productId: string; productCode: string; name: string; issued: number; perDay: number; isFast: boolean };
export function toMovementRow(raw: unknown): MovementRow {
  const row = fieldsOf(raw);
  return { productId: words(row.product_id), productCode: words(row.product_code), name: words(row.description), issued: figure(row.total_issued_qty), perDay: figure(row.velocity), isFast: row.is_top_velocity_decile === true };
}
