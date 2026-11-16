import { Prisma } from '@prisma/client';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * How a line's cost was found:
 * - SHIPPED: what actually left stock for its sales order line (sales order shipments and POS sales), at that unit cost;
 * - AVERAGE: a product line with no shipment to go by (an invoice of its own lines), at the product's current average
 *   cost in the shop: an estimate;
 * - NONE: a line without a product (a service, a charge), which costs nothing here.
 */
export type CostBasis = 'SHIPPED' | 'AVERAGE' | 'NONE';

/** What the shipments of one sales order line came to: quantity out and the cost that left with it. */
export type Shipped = { qty: Prisma.Decimal.Value; value: Prisma.Decimal.Value };

export function lineCost(input: { qty: Prisma.Decimal.Value; productId: string | null; shipped?: Shipped | null; averageCost?: Prisma.Decimal.Value | null }): { cost: Prisma.Decimal; basis: CostBasis } {
  const qty = D(input.qty);
  if (!input.productId) return { cost: ZERO, basis: 'NONE' };
  const shippedQty = D(input.shipped?.qty);
  if (input.shipped && shippedQty.gt(0)) return { cost: money(D(input.shipped.value).div(shippedQty).mul(qty)), basis: 'SHIPPED' };
  return { cost: money(D(input.averageCost).mul(qty)), basis: 'AVERAGE' };
}

/** One costed line of a sales document, in the base currency. */
export type ProfitLine = {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerId: string;
  customerName: string;
  shopId: string;
  shopName: string;
  productId: string | null;
  /** The product's code and name, or the line's description. */
  item: string;
  qty: Prisma.Decimal;
  /** Before GST. */
  revenue: Prisma.Decimal;
  cost: Prisma.Decimal;
  basis: CostBasis;
};

export type GroupBy = 'INVOICE' | 'PRODUCT' | 'CUSTOMER' | 'SHOP';

export type ProfitRow = {
  key: string;
  label: string;
  /** For an invoice: its date; for a product: its quantity sold. */
  detail: string | null;
  revenue: string;
  cost: string;
  grossProfit: string;
  /** Gross profit as a share of revenue; null without revenue. */
  margin: string | null;
  /** Revenue whose cost is an estimate (the current average cost). */
  estimatedRevenue: string;
  lines: number;
};

type Acc = { key: string; label: string; detail: string | null; qty: Prisma.Decimal; revenue: Prisma.Decimal; cost: Prisma.Decimal; estimated: Prisma.Decimal; lines: number; sortDate?: string };

function keyOf(line: ProfitLine, by: GroupBy): { key: string; label: string } {
  if (by === 'INVOICE') return { key: line.invoiceId, label: line.invoiceNumber };
  if (by === 'PRODUCT') return { key: line.productId ?? `text:${line.item}`, label: line.item };
  if (by === 'CUSTOMER') return { key: line.customerId, label: line.customerName };
  return { key: line.shopId, label: line.shopName };
}

export function profitView(acc: { revenue: Prisma.Decimal; cost: Prisma.Decimal; estimated: Prisma.Decimal; lines: number }) {
  const gross = acc.revenue.sub(acc.cost);
  return {
    revenue: acc.revenue.toFixed(2),
    cost: acc.cost.toFixed(2),
    grossProfit: gross.toFixed(2),
    margin: acc.revenue.gt(0) ? gross.mul(100).div(acc.revenue).toFixed(2) : null,
    estimatedRevenue: acc.estimated.toFixed(2),
    lines: acc.lines,
  };
}

/**
 * The lines grouped by invoice, product, customer or shop: revenue, cost, gross profit and margin, and how much of the
 * revenue was costed by estimate. Invoices come in date order; the rest by gross profit, largest first.
 */
export function groupProfit(lines: ProfitLine[], by: GroupBy): { rows: ProfitRow[]; total: ReturnType<typeof profitView> } {
  const groups = new Map<string, Acc>();
  const total = { revenue: ZERO, cost: ZERO, estimated: ZERO, lines: 0 };
  for (const line of lines) {
    const { key, label } = keyOf(line, by);
    const acc = groups.get(key) ?? { key, label, detail: null, qty: ZERO, revenue: ZERO, cost: ZERO, estimated: ZERO, lines: 0, sortDate: line.invoiceDate };
    acc.qty = acc.qty.add(line.qty);
    acc.revenue = acc.revenue.add(line.revenue);
    acc.cost = acc.cost.add(line.cost);
    if (line.basis === 'AVERAGE') acc.estimated = acc.estimated.add(line.revenue);
    acc.lines += 1;
    groups.set(key, acc);
    total.revenue = total.revenue.add(line.revenue);
    total.cost = total.cost.add(line.cost);
    if (line.basis === 'AVERAGE') total.estimated = total.estimated.add(line.revenue);
    total.lines += 1;
  }
  const accs = [...groups.values()];
  if (by === 'INVOICE') accs.sort((a, b) => (a.sortDate ?? '').localeCompare(b.sortDate ?? '') || a.label.localeCompare(b.label));
  else accs.sort((a, b) => b.revenue.sub(b.cost).cmp(a.revenue.sub(a.cost)) || a.label.localeCompare(b.label));
  return {
    rows: accs.map((acc) => ({
      key: acc.key,
      label: acc.label,
      detail: by === 'INVOICE' ? (acc.sortDate ?? null) : by === 'PRODUCT' ? acc.qty.toString() : null,
      ...profitView(acc),
    })),
    total: profitView(total),
  };
}
