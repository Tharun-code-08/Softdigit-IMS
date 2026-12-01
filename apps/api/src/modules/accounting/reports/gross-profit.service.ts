import { BadRequestException, Injectable } from '@nestjs/common';
import { SO_LINE_ORDER } from '../../sales-orders/line-order';
import { CreditNoteStatus, InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { reportCsvCell } from '../../reports/report-csv';
import { documentRate } from '../posting/document-fx';
import { AccountingReportsService } from './accounting-reports.service';
import { type CostBasis, type GroupBy, groupProfit, lineCost, type ProfitLine, type Shipped } from './gross-profit';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
/** At most this many invoices in one report; a longer range is refused. */
export const MAX_INVOICES = 5000;

export type GrossProfitQuery = { from?: string; to?: string; groupBy?: GroupBy; shopId?: string };

const productSelect = { select: { id: true, productCode: true, description: true } } as const;
const label = (product: { productCode: string; description: string } | null | undefined, text: string) => (product ? `${product.productCode} ${product.description}` : text);

/**
 * Gross profit on sales (accounting roadmap 8.1b): each line of the invoices and debit notes dated in a range, at its
 * revenue before GST (in rupees at the document's rate), against what the goods cost.
 *
 * A line invoiced from a sales order is costed at what actually left stock for that order line (its shipments, or the
 * POS sale), at that unit cost; a product line with no shipment to go by is costed at the product's current average
 * cost in the shop, and counted as an estimate; a line without a product costs nothing.
 */
@Injectable()
export class GrossProfitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: AccountingReportsService,
  ) {}

  async report(companyId: string, query: GrossProfitQuery) {
    const groupBy = query.groupBy ?? 'INVOICE';
    const { from, to } = await this.reports.range(companyId, query.from, query.to);
    if (query.shopId && !(await this.prisma.shop.findFirst({ where: { id: query.shopId, companyId }, select: { id: true } }))) throw new BadRequestException('Shop not found');
    const lines = await this.lines(companyId, from, to, query.shopId);
    const grouped = groupProfit(lines, groupBy);
    const byBasis = (basis: CostBasis) => lines.filter((l) => l.basis === basis).reduce((sum, l) => sum.add(l.revenue), D(0)).toFixed(2);
    return {
      from: iso(from),
      to: iso(to),
      groupBy,
      shopId: query.shopId ?? null,
      ...grouped,
      /** Revenue by how its cost was found. */
      revenueByBasis: { SHIPPED: byBasis('SHIPPED'), AVERAGE: byBasis('AVERAGE'), NONE: byBasis('NONE') },
      /** Credit notes in the range, before GST: not taken off the figures above. */
      creditNotes: await this.creditNotes(companyId, from, to, query.shopId),
    };
  }

  async csv(companyId: string, query: GrossProfitQuery) {
    const report = await this.report(companyId, query);
    const first = { INVOICE: 'Invoice', PRODUCT: 'Product', CUSTOMER: 'Customer', SHOP: 'Shop' }[report.groupBy];
    const detail = report.groupBy === 'INVOICE' ? ['Date'] : report.groupBy === 'PRODUCT' ? ['Quantity'] : [];
    const header = [first, ...detail, 'Revenue', 'Cost', 'Gross profit', 'Margin %', 'Revenue costed by estimate'];
    const rows = report.rows.map((r) => [
      r.label,
      ...(detail.length ? [report.groupBy === 'PRODUCT' ? Number(r.detail) : (r.detail ?? '')] : []),
      Number(r.revenue),
      Number(r.cost),
      Number(r.grossProfit),
      r.margin === null ? '' : Number(r.margin),
      Number(r.estimatedRevenue),
    ]);
    const total = ['Total', ...detail.map(() => ''), Number(report.total.revenue), Number(report.total.cost), Number(report.total.grossProfit), report.total.margin === null ? '' : Number(report.total.margin), Number(report.total.estimatedRevenue)];
    const content = `${[header, ...rows, total].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
    return { filename: `gross-profit-by-${report.groupBy.toLowerCase()}-${report.from}-to-${report.to}.csv`, content };
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async lines(companyId: string, from: Date, to: Date, shopId?: string): Promise<ProfitLine[]> {
    const invoices = await this.prisma.invoiceHeader.findMany({
      where: {
        shop: { companyId },
        ...(shopId ? { shopId } : {}),
        kind: { in: [InvoiceKind.INVOICE, InvoiceKind.DEBIT_NOTE] },
        status: { notIn: [InvoiceStatus.VOID, InvoiceStatus.DRAFT] },
        // Balances taken on from a previous system, not sales made here.
        isOpening: false,
        invoiceDate: { gte: from, lte: to },
      },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        shopId: true,
        salesOrderId: true,
        deliveryNoteId: true,
        totalValue: true,
        taxAmount: true,
        fxRateUsed: true,
        customer: { select: { id: true, customerName: true } },
        shop: { select: { shopName: true } },
        items: { orderBy: { lineNo: 'asc' }, select: { lineNo: true, productId: true, description: true, quantity: true, taxableValue: true, product: productSelect } },
        salesOrder: { select: { items: { orderBy: SO_LINE_ORDER, select: { id: true, productId: true, quantity: true, lineValue: true, taxAmount: true, product: productSelect } } } },
      },
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
      take: MAX_INVOICES + 1,
    });
    if (invoices.length > MAX_INVOICES) throw new BadRequestException(`More than ${MAX_INVOICES} invoices in the range: choose a shorter one`);

    const orderLineIds = invoices.flatMap((inv) => (inv.deliveryNoteId ? [] : (inv.salesOrder?.items.map((i) => i.id) ?? [])));
    const shipped = await this.shipped(companyId, orderLineIds);
    // B3.5c: a delivery note's invoice is costed at what that note took out of stock.
    const delivered = await this.delivered(companyId, invoices.map((inv) => inv.deliveryNoteId).filter((id): id is string => Boolean(id)));
    const averages = await this.averages(invoices.flatMap((inv) => [...inv.items.map((i) => i.productId), ...(inv.salesOrder?.items.map((i) => i.productId) ?? [])].filter((p): p is string => Boolean(p)).map((p) => ({ shopId: inv.shopId, productId: p }))));

    const out: ProfitLine[] = [];
    for (const inv of invoices) {
      const rate = documentRate(inv);
      const base = {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: iso(inv.invoiceDate),
        customerId: inv.customer.id,
        customerName: inv.customer.customerName,
        shopId: inv.shopId,
        shopName: inv.shop.shopName,
      };
      const push = (line: { productId: string | null; item: string; qty: Prisma.Decimal.Value; taxable: Prisma.Decimal.Value; shipped?: Shipped | null }) => {
        const { cost, basis } = lineCost({ qty: line.qty, productId: line.productId, shipped: line.shipped, averageCost: line.productId ? averages.get(`${inv.shopId}:${line.productId}`) : null });
        out.push({ ...base, productId: line.productId, item: line.item, qty: D(line.qty), revenue: money(D(line.taxable).mul(rate)), cost, basis });
      };
      const orderItems = inv.salesOrder?.items ?? [];
      if (inv.deliveryNoteId) {
        // B3.5c: its lines are the delivery note's, not the order's in order: costed by the note's stock movements.
        for (const item of inv.items) {
          push({ productId: item.productId, item: label(item.product, item.description), qty: item.quantity, taxable: item.taxableValue, shipped: item.productId ? delivered.get(`${inv.deliveryNoteId}:${item.productId}`) : null });
        }
      } else if (inv.items.length) {
        // Lines copied from the sales order keep its order: line n is the order's n-th line (same product).
        for (const item of inv.items) {
          const orderLine = orderItems[item.lineNo - 1];
          const matched = orderLine && orderLine.productId === item.productId ? orderLine : null;
          push({ productId: item.productId, item: label(item.product, item.description), qty: item.quantity, taxable: item.taxableValue, shipped: matched ? shipped.get(matched.id) : null });
        }
      } else if (orderItems.length) {
        // An invoice that keeps no lines of its own (POS, and invoices from before lines were kept) is its order's lines.
        for (const item of orderItems) push({ productId: item.productId, item: label(item.product, ''), qty: item.quantity, taxable: D(item.lineValue).sub(item.taxAmount), shipped: shipped.get(item.id) });
      } else {
        // An invoice of a total alone: revenue, no goods.
        push({ productId: null, item: 'Invoice total (no lines)', qty: 1, taxable: D(inv.totalValue).sub(inv.taxAmount) });
      }
    }
    return out;
  }

  /**
   * What left stock for each sales order line: shipments (`so-fulfill:<order>:<line>:…`) and POS sales
   * (`pos:<order>:<line>`), by their stock ledger rows' keys.
   */
  private async shipped(companyId: string, orderLineIds: string[]): Promise<Map<string, Shipped>> {
    const out = new Map<string, Shipped>();
    if (!orderLineIds.length) return out;
    const rows = await this.prisma.$queryRaw<{ line_id: string; qty: Prisma.Decimal; value: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT split_part(l.idempotency_key, ':', 3) AS line_id, sum(l.out_qty) AS qty, sum(coalesce(l.value, 0)) AS value
      FROM stock_ledger l
      JOIN shops s ON s.id = l.shop_id
      WHERE s.company_id = ${companyId}::uuid
        AND (l.idempotency_key LIKE 'so-fulfill:%' OR l.idempotency_key LIKE 'pos:%')
        AND split_part(l.idempotency_key, ':', 3) = ANY(${orderLineIds}::text[])
      GROUP BY 1`);
    for (const row of rows) out.set(row.line_id, { qty: row.qty, value: row.value ?? 0 });
    return out;
  }

  /** B3.5c: what each delivery note took out of stock, per product, by its stock ledger rows (`dn-post:<note>:<line>`). */
  private async delivered(companyId: string, noteIds: string[]): Promise<Map<string, Shipped>> {
    const out = new Map<string, Shipped>();
    if (!noteIds.length) return out;
    const rows = await this.prisma.$queryRaw<{ note_id: string; product_id: string; qty: Prisma.Decimal; value: Prisma.Decimal | null }[]>(Prisma.sql`
      SELECT split_part(l.idempotency_key, ':', 2) AS note_id, l.product_id::text AS product_id, sum(l.out_qty) AS qty, sum(coalesce(l.value, 0)) AS value
      FROM stock_ledger l
      JOIN shops s ON s.id = l.shop_id
      WHERE s.company_id = ${companyId}::uuid
        AND l.idempotency_key LIKE 'dn-post:%'
        AND split_part(l.idempotency_key, ':', 2) = ANY(${noteIds}::text[])
      GROUP BY 1, 2`);
    for (const row of rows) out.set(`${row.note_id}:${row.product_id}`, { qty: row.qty, value: row.value ?? 0 });
    return out;
  }

  /** The current average cost of each product in each shop. */
  private async averages(pairs: { shopId: string; productId: string }[]): Promise<Map<string, Prisma.Decimal>> {
    const out = new Map<string, Prisma.Decimal>();
    if (!pairs.length) return out;
    const shopIds = [...new Set(pairs.map((p) => p.shopId))];
    const productIds = [...new Set(pairs.map((p) => p.productId))];
    const rows = await this.prisma.stockSummary.findMany({ where: { shopId: { in: shopIds }, productId: { in: productIds } }, select: { shopId: true, productId: true, avgCost: true } });
    for (const row of rows) out.set(`${row.shopId}:${row.productId}`, row.avgCost);
    return out;
  }

  private async creditNotes(companyId: string, from: Date, to: Date, shopId?: string) {
    const notes = await this.prisma.creditNote.findMany({
      where: { shop: { companyId }, ...(shopId ? { shopId } : {}), status: { not: CreditNoteStatus.VOID }, creditDate: { gte: from, lte: to } },
      select: { amount: true, taxableValue: true },
    });
    // Before GST; a note from before lines were kept has only its total.
    return { count: notes.length, amount: notes.reduce((sum, n) => sum.add(D(n.taxableValue).gt(0) ? n.taxableValue : n.amount), D(0)).toFixed(2) };
  }
}
