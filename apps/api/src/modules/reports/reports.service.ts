import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  DocumentEmailStatus,
  DocumentStatus,
  InvoiceStatus,
  Prisma,
  PurchaseOrderStatus,
  SalesOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { accessibleShopIds, assertShopScope, requireCompanyId, isShopScopedRole, shopIdsForUser, shopListWhere } from '../../common/utils/shop-scope';
import { SubscriptionService } from '../billing/subscription.service';
import { StockService } from '../stock/stock.service';
import { effectiveCurrentStockExpr } from '../stock/effective-current-stock';
import { movementSource } from '../stock/movement-source';
import { businessDate } from '../../common/utils/business-date';
import { companyToday } from '../../common/utils/tenant-today';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { goodsOnTheWay, lastOrdered, type LastOrdered } from '../../common/purchasing/on-the-way';
import { valueToCome } from '../../common/purchasing/order-progress';

/** Upper bound on rows a single register request loads into memory. */
const REGISTER_ROW_LIMIT = 5000;

/** Rows a PO or sales report download holds at most (the same cap as enterprise exports). */
export const EXPORT_ROW_LIMIT = 20_000;

/**
 * Per-day groups folded into calendar months ("2026-11"), oldest first. The dates are
 * date columns (midnight UTC), so the UTC month is the document's month.
 */
export function monthlyTotals(groups: Array<{ date: Date; count: number; value: Prisma.Decimal | number | null }>) {
  const months = new Map<string, { month: string; count: number; totalValue: number }>();
  for (const g of groups) {
    const month = g.date.toISOString().slice(0, 7);
    const entry = months.get(month) ?? { month, count: 0, totalValue: 0 };
    entry.count += g.count;
    entry.totalValue += Number(g.value ?? 0);
    months.set(month, entry);
  }
  return [...months.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({ ...m, totalValue: Math.round(m.totalValue * 100) / 100 }));
}

/** Opt-in paging for the registers: with `page` they return `{ rows, pagination }`, without it the old array. */
export type RegisterPaging = { page?: number; limit?: number; q?: string };

function pageOf(paging: RegisterPaging) {
  const page = Math.max(Math.trunc(Number(paging.page) || 1), 1);
  const limit = Math.min(Math.max(Math.trunc(Number(paging.limit) || 50), 1), 200);
  return { page, limit, skip: (page - 1) * limit };
}

/** What somebody needs to know of a product in a shop before ordering it. */
type OrderFacts = {
  /** How much is ordered at a time; null when nobody has set it. */
  reorderQty: Prisma.Decimal | null;
  onOrder: Prisma.Decimal;
  onDraftOrder: Prisma.Decimal;
  requested: Prisma.Decimal;
  lastSupplier: LastOrdered['supplier'] | null;
  lastRate: Prisma.Decimal | null;
};

const documentColumns = (row: Parameters<typeof movementSource>[0]) => {
  const { type, id } = movementSource(row);
  return { source_type: type, source_id: id };
};

function searchText(paging?: RegisterPaging): string | undefined {
  const q = paging?.q?.trim();
  return q ? q.slice(0, 100) : undefined;
}

function emptyPage(paging: RegisterPaging) {
  const { page, limit } = pageOf(paging);
  return { rows: [], pagination: { page, limit, totalCount: 0 } };
}

/** Same bands the Low stock page shows: none left, under a quarter, under half, otherwise low. */
export function lowStockBand(current: number, min: number): 'Out of stock' | 'Critical' | 'Very low' | 'Low' {
  const ratio = min > 0 ? current / min : 0;
  return ratio <= 0 ? 'Out of stock' : ratio < 0.25 ? 'Critical' : ratio < 0.5 ? 'Very low' : 'Low';
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
/** Inventory aging buckets, in days since the last stock movement. */
export const AGING_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;
const AGING_ROW_LIMIT = 200;
/** Reorder intelligence: order enough to cover the supplier's lead time, a safety margin and a month of sales. */
export const REORDER_LEAD_DAYS = 7;
export const REORDER_SAFETY_DAYS = 3;
export const REORDER_TARGET_DAYS = 30;
const REORDER_COVER_DAYS = REORDER_LEAD_DAYS + REORDER_SAFETY_DAYS + REORDER_TARGET_DAYS;

/** The sentence shown under a reorder suggestion; it states the same sum the SQL works out. */
export function reorderReasoning(r: { salesQty: number; periodDays: number; avgSalesPerDay: number; currentStock: number; minStockLevel: number; suggestedOrderQty: number }): string {
  // Postgres rounds numeric → int casts; so does this.
  const cover = Math.round((r.salesQty / r.periodDays) * REORDER_COVER_DAYS);
  const days = `Lead time (${REORDER_LEAD_DAYS}) + safety (${REORDER_SAFETY_DAYS}) + target (${REORDER_TARGET_DAYS}) = ${REORDER_COVER_DAYS} days`;
  if (r.salesQty === 0) {
    return r.suggestedOrderQty > 0
      ? `No sales in the period. Top up to the minimum (${r.minStockLevel}) from current (${r.currentStock}) = ${r.suggestedOrderQty}`
      : `No sales in the period and stock (${r.currentStock}) is at or above the minimum (${r.minStockLevel}): nothing to order`;
  }
  const byMinimum = r.minStockLevel - r.currentStock > cover - r.currentStock;
  return byMinimum
    ? `${days} × ${r.avgSalesPerDay}/day = ${cover}, below the minimum (${r.minStockLevel}). Top up to the minimum from current (${r.currentStock}) = ${r.suggestedOrderQty}`
    : `${days} × ${r.avgSalesPerDay}/day = ${cover} qty. Minus current (${r.currentStock}) = ${r.suggestedOrderQty}`;
}

const isReadableDay = (value?: string): value is string => !!value && ISO_DATE.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());

/**
 * Period for the fast-moving report as YYYY-MM-DD strings. Valid dates are
 * used as given (no time-zone shift); a missing or invalid one falls back to
 * the last 30 days ending `today`, and a reversed range is swapped. `today` is
 * the company's calendar day as `companyToday` gives it (a UTC-midnight date),
 * India's when none is passed: never the server's own date, which from 18:30 to
 * 24:00 UTC is still India's yesterday.
 */
export function fastMovingPeriod(dateFrom?: string, dateTo?: string, today: Date = businessDate()): { from: string; to: string } {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const to = isReadableDay(dateTo) ? dateTo : day(today);
  const from = isReadableDay(dateFrom) ? dateFrom : day(new Date(today.getTime() - 29 * DAY_MS));
  return from <= to ? { from, to } : { from: to, to: from };
}

/**
 * The product lines of the invoices issued in a period, for the sales reports: an invoice for a whole sales order
 * counts the order's lines (its stored lines are the same); an invoice for a delivery note (B3.5c, several per
 * order) counts its own lines, as delivered. Manual invoices without an order aren't attributed to products.
 */
function invoicedLines(scope: Prisma.Sql, from: Date, to: Date) {
  return Prisma.sql`
    SELECT i.shop_id, i.currency, soi.product_id, soi.quantity, soi.unit_price, soi.discount_amount, soi.tax_amount, soi.line_value
    FROM invoice_header i
    JOIN sales_order_header soh ON soh.id=i.sales_order_id AND soh.shop_id=i.shop_id
    JOIN sales_order_items soi ON soi.so_header_id=soh.id
    WHERE i.shop_id=ANY(${scope}) AND i.status NOT IN ('DRAFT','VOID') AND i.delivery_note_id IS NULL
      AND i.invoice_date BETWEEN ${from} AND ${to}
    UNION ALL
    SELECT i.shop_id, i.currency, ii.product_id, ii.quantity, ii.unit_price, ii.discount_amount,
      ii.cgst_amount + ii.sgst_amount + ii.igst_amount + ii.cess_amount, ii.line_value
    FROM invoice_header i
    JOIN invoice_items ii ON ii.invoice_id=i.id
    WHERE i.shop_id=ANY(${scope}) AND i.status NOT IN ('DRAFT','VOID') AND i.delivery_note_id IS NOT NULL AND ii.product_id IS NOT NULL
      AND i.invoice_date BETWEEN ${from} AND ${to}`;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionService,
    private readonly stock: StockService,
  ) {}

  private async assertReportsAllowed(user: RequestUser) {
    const companyId = requireCompanyId(user);
    if (companyId) {
      await this.subscriptions.assertFeature(companyId, 'reports');
    }
  }

  /**
   * The report's dates: those asked for, else the 30 days up to today. "Today" is the company's calendar day, not the
   * server's: sales are dated in the company's time zone, and the UTC date lags India's from 18:30 to 24:00 UTC.
   */
  private async resolveDateRange(user: RequestUser, dateFrom?: string, dateTo?: string) {
    const parse = (value?: string) => {
      const date = value ? new Date(value) : null;
      return date && !Number.isNaN(date.getTime()) ? date : null;
    };
    let from = parse(dateFrom);
    let to = parse(dateTo);
    if (!from || !to) {
      // Only a missing or unreadable date needs the company's today (one settings lookup).
      const today = await companyToday(this.prisma, user.companyId);
      from ??= new Date(today.getTime() - 30 * DAY_MS);
      to ??= new Date(today.getTime() + DAY_MS - 1);
    }

    return from <= to ? { from, to } : { from: to, to: from };
  }

  private async resolveShopIds(user: RequestUser, shopId?: string): Promise<string[]> {
    requireCompanyId(user);
    if (isShopScopedRole(user.role)) {
      // B6.1a-3: the shops it may act in (home and granted), not only the home shop.
      if (accessibleShopIds(user).length === 0) throw new ForbiddenException('Store assignment is required');
      if (shopId) {
        assertShopScope(user, shopId);
        return [shopId];
      }
      return accessibleShopIds(user);
    }
    if (shopId) {
      assertShopScope(user, shopId);
      return [shopId];
    }
    const tenantShops = shopIdsForUser(user) ?? [];
    if (tenantShops.length === 0) {
      throw new ForbiddenException('Organisation scope is required');
    }
    return tenantShops;
  }

  private shopWhere(user: RequestUser, shopId?: string): Prisma.ShopWhereInput {
    if (shopId) assertShopScope(user, shopId);
    if (shopId) {
      return { ...shopListWhere(user), id: shopId };
    }
    if (user.tenantShopIds?.length && !isShopScopedRole(user.role)) {
      return { AND: [shopListWhere(user), { id: { in: user.tenantShopIds } }] };
    }
    return shopListWhere(user);
  }

  /**
   * Per-store, per-currency comparison. Currencies are never mixed: sales,
   * returns and purchasing rows are keyed by (store, currency). Inventory
   * valuation holds no currency and is therefore reported separately from the
   * currency-carrying facts. Credits without an invoice link stay unknown in
   * currency and are shown as UNLINKED rather than guessed.
   */
  async storeComparison(user: RequestUser, filters: { date_from?: string; date_to?: string }) {
    await this.assertReportsAllowed(user);
    const ids = await this.resolveShopIds(user);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);

    const [rows, valuation] = await Promise.all([
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        WITH invoices AS (
          SELECT shop_id, currency, COUNT(*)::int transactions, SUM(total_value) sales,
            SUM(discount_amount) discounts, SUM(tax_amount) tax
          FROM invoice_header WHERE shop_id=ANY(${scope}) AND status NOT IN ('DRAFT','VOID') AND NOT is_opening
            AND invoice_date BETWEEN ${from} AND ${to}
          GROUP BY shop_id,currency
        ), credits AS (
          SELECT c.shop_id,COALESCE(i.currency,'UNLINKED') currency,SUM(c.amount) returns
          FROM credit_notes c LEFT JOIN invoice_header i ON i.id=c.invoice_id
          WHERE c.shop_id=ANY(${scope}) AND c.status IN ('ISSUED','APPLIED')
            AND c.credit_date BETWEEN ${from} AND ${to} GROUP BY c.shop_id,COALESCE(i.currency,'UNLINKED')
        ), purchasing AS (
          SELECT shop_id,currency,COUNT(*)::int purchase_orders,SUM(total_value) purchasing
          FROM purchase_order_header WHERE shop_id=ANY(${scope}) AND status NOT IN ('DRAFT','CANCELLED')
            AND po_date BETWEEN ${from} AND ${to} GROUP BY shop_id,currency
        ), keys AS (
          SELECT shop_id,currency FROM invoices
          UNION SELECT shop_id,currency FROM credits
          UNION SELECT shop_id,currency FROM purchasing
        )
        SELECT k.shop_id, sh.shop_name, k.currency,
          COALESCE(i.transactions,0) transactions,
          COALESCE(i.sales,0) gross_sales,
          COALESCE(i.sales,0)-COALESCE(c.returns,0) net_sales,
          COALESCE(i.discounts,0) discounts, COALESCE(i.tax,0) tax,
          COALESCE(c.returns,0) returns,
          CASE WHEN COALESCE(i.transactions,0)>0 THEN COALESCE(i.sales,0)/i.transactions ELSE 0 END average_bill,
          COALESCE(p.purchasing,0) purchasing, COALESCE(p.purchase_orders,0) purchase_orders
        FROM keys k
        JOIN shops sh ON sh.id=k.shop_id
        LEFT JOIN invoices i ON i.shop_id=k.shop_id AND i.currency=k.currency
        LEFT JOIN credits c ON c.shop_id=k.shop_id AND c.currency=k.currency
        LEFT JOIN purchasing p ON p.shop_id=k.shop_id AND p.currency=k.currency
        ORDER BY net_sales DESC, sh.shop_name, k.currency
      `),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT pp.shop_id, sh.shop_name,
          COALESCE(SUM(${stockQty}*COALESCE(NULLIF(ss.avg_cost,0),NULLIF(p.purchase_price,0),0)),0) valuation,
          COALESCE(SUM(CASE WHEN pp.min_stock_level>0 AND ${stockQty}<=pp.min_stock_level THEN 1 ELSE 0 END),0)::int low_stock_count
        FROM product_plants pp
        JOIN products p ON p.id=pp.product_id AND p.is_active
        LEFT JOIN stock_summary ss ON ss.shop_id=pp.shop_id AND ss.product_id=pp.product_id
        JOIN shops sh ON sh.id=pp.shop_id
        WHERE pp.is_active AND pp.shop_id=ANY(${scope})
        GROUP BY pp.shop_id, sh.shop_name ORDER BY valuation DESC
      `),
    ]);
    return { rows, valuation };
  }

  async returnsReport(user: RequestUser, kind: 'sales' | 'purchase', filters: { shop_id?: string; date_from?: string; date_to?: string; page?: number; limit?: number }) {
    await this.assertReportsAllowed(user);
    const ids = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const page = filters.page ?? 1; const limit = filters.limit ?? 50;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new BadRequestException('Invalid pagination');
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    if (kind === 'sales') return this.prisma.$queryRaw(Prisma.sql`
      SELECT r.shop_id,r.return_number,r.return_date,r.reason,p.product_code,p.description,p.category,
        ri.quantity,ri.taxable_value,ri.cgst_amount,ri.sgst_amount,ri.igst_amount,ri.line_value AS credited_value,
        i.currency, c.credit_number
      FROM customer_returns r JOIN customer_return_items ri ON ri.return_id=r.id
      JOIN products p ON p.id=ri.product_id
      LEFT JOIN invoice_header i ON i.id=r.invoice_id AND i.shop_id=r.shop_id
      LEFT JOIN credit_notes c ON c.return_id=r.id AND c.status IN ('ISSUED','APPLIED')
      WHERE r.shop_id=ANY(${scope}) AND r.status IN ('POSTED','DONE') AND r.return_date BETWEEN ${from} AND ${to}
      ORDER BY r.return_date DESC,r.id,ri.id LIMIT ${limit} OFFSET ${(page-1)*limit}
    `);
    return this.prisma.$queryRaw(Prisma.sql`
      SELECT r.shop_id,r.return_number,r.return_date,r.reason,r.supplier_name,
        p.product_code,p.description,p.category,ri.quantity,ri.line_value,ri.reason_code
      FROM supplier_returns r JOIN supplier_return_items ri ON ri.return_id=r.id
      JOIN products p ON p.id=ri.product_id
      WHERE r.shop_id=ANY(${scope}) AND r.status IN ('POSTED','DONE') AND r.return_date BETWEEN ${from} AND ${to}
      ORDER BY r.return_date DESC,r.id,ri.id LIMIT ${limit} OFFSET ${(page-1)*limit}
    `);
  }

  /** Posted invoice facts only; currencies remain separate and credits count once. */
  async outstanding(user: RequestUser, party: 'customer' | 'supplier', shopId?: string, page = 1, limit = 50) {
    await this.assertReportsAllowed(user);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new BadRequestException('Invalid pagination');
    const ids = await this.resolveShopIds(user, shopId);
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    if (party === 'customer') {
      return this.prisma.$queryRaw(Prisma.sql`
        SELECT i.shop_id, c.id AS customer_id, c.customer_code, c.customer_name, i.currency,
          SUM(i.total_value) AS invoiced, SUM(i.paid_value) AS paid,
          SUM(i.credited_value) AS credits,
          SUM(i.total_value-i.paid_value-i.credited_value) AS outstanding,
          COUNT(*)::int AS invoice_count
        FROM invoice_header i JOIN customers c ON c.id=i.customer_id AND c.shop_id=i.shop_id
        WHERE i.shop_id=ANY(${scope}) AND i.status NOT IN ('DRAFT','VOID')
        GROUP BY i.shop_id,c.id,i.currency ORDER BY c.customer_name,c.id,i.shop_id,i.currency
        LIMIT ${limit} OFFSET ${(page-1)*limit}
      `);
    }
    return this.prisma.$queryRaw(Prisma.sql`
      SELECT b.shop_id, s.id AS supplier_id, s.supplier_code, s.supplier_name,
        SUM(b.total_value) AS billed, SUM(b.paid_value) AS paid,
        SUM(b.debited_value) AS debit_notes,
        SUM(b.tds_amount) AS tds,
        SUM(b.total_value-b.paid_value-b.debited_value-b.tds_amount) AS outstanding,
        COUNT(*)::int AS bill_count
      FROM supplier_bill_header b JOIN suppliers s ON s.id=b.supplier_id
      WHERE b.shop_id=ANY(${scope}) AND b.status NOT IN ('DRAFT','VOID')
      GROUP BY b.shop_id,s.id ORDER BY s.supplier_name,s.id,b.shop_id
      LIMIT ${limit} OFFSET ${(page-1)*limit}
    `);
  }

  async closingHistory(user: RequestUser, filters: { shop_id?: string; date_from?: string; date_to?: string; page?: number; limit?: number }) {
    await this.assertReportsAllowed(user);
    const ids = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const page = filters.page ?? 1; const limit = filters.limit ?? 50;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) throw new BadRequestException('Invalid pagination');
    return this.prisma.storeClosingSession.findMany({
      where: { shopId: { in: ids }, closingDate: { gte: from, lte: to } },
      orderBy: [{ closingDate: 'desc' }, { id: 'asc' }], skip: (page-1)*limit, take: limit,
      select: { id: true, shopId: true, closingDate: true, status: true, openingCash: true, cashSales: true, cashRefunds: true, cashExpenses: true, cashDeposits: true, cashWithdrawals: true, expectedCash: true, actualCash: true, variance: true, paymentTotals: true },
    });
  }

  async dailySales(user: RequestUser, filters: { shop_id?: string; date_from?: string; date_to?: string; page?: number; limit?: number }) {
    await this.assertReportsAllowed(user);
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 50;
    if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new BadRequestException('Page must be positive and limit must be between 1 and 500');
    }
    for (const date of [filters.date_from, filters.date_to]) {
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
        throw new BadRequestException('Report dates must be valid YYYY-MM-DD dates');
      }
    }
    if (filters.date_from && filters.date_to && filters.date_from > filters.date_to) throw new BadRequestException('Start date must precede end date');
    const ids = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    return this.prisma.$queryRaw(Prisma.sql`
      WITH sales AS (
        SELECT shop_id, invoice_date AS day, currency,
          COUNT(*)::int AS transactions,
          SUM(total_value - tax_amount + discount_amount) AS gross_sales,
          SUM(discount_amount) AS discounts, SUM(tax_amount) AS tax,
          SUM(total_value) AS invoice_total
        FROM invoice_header
        WHERE shop_id = ANY(${scope}) AND status NOT IN ('DRAFT', 'VOID') AND NOT is_opening
          AND invoice_date BETWEEN ${from} AND ${to}
        GROUP BY shop_id, invoice_date, currency
      ), credits AS (
        SELECT c.shop_id, c.credit_date AS day, i.currency,
          SUM(c.amount) AS returns
        FROM credit_notes c JOIN invoice_header i ON i.id = c.invoice_id
        WHERE c.shop_id = ANY(${scope}) AND c.status IN ('ISSUED', 'APPLIED')
          AND c.credit_date BETWEEN ${from} AND ${to}
        GROUP BY c.shop_id, c.credit_date, i.currency
      ), payments AS (
        SELECT p.shop_id, p.receipt_date AS day, p.currency,
          SUM(p.amount) FILTER (WHERE UPPER(TRIM(COALESCE(p.method,'')))='CASH') AS cash,
          SUM(p.amount) FILTER (WHERE UPPER(TRIM(COALESCE(p.method,'')))='UPI') AS upi,
          SUM(p.amount) FILTER (WHERE UPPER(TRIM(COALESCE(p.method,'')))='CARD') AS card,
          SUM(p.amount) FILTER (WHERE UPPER(TRIM(COALESCE(p.method,''))) NOT IN ('CASH','UPI','CARD')) AS other
        FROM payment_receipts p JOIN invoice_header i ON i.id=p.invoice_id AND i.shop_id=p.shop_id
        WHERE p.shop_id=ANY(${scope}) AND i.status NOT IN ('DRAFT','VOID') AND p.reversed_at IS NULL
          AND p.receipt_date BETWEEN ${from} AND ${to}
        GROUP BY p.shop_id,p.receipt_date,p.currency
      ), keys AS (
        SELECT shop_id,day,currency FROM sales UNION SELECT shop_id,day,currency FROM credits
        UNION SELECT shop_id,day,currency FROM payments
      )
      SELECT k.shop_id, k.day, k.currency,
        COALESCE(s.transactions,0) AS transactions,
        COALESCE(s.gross_sales,0) AS gross_sales,
        COALESCE(s.discounts,0) AS discounts, COALESCE(s.tax,0) AS tax,
        COALESCE(c.returns,0) AS returns,
        COALESCE(p.cash,0) AS cash_received, COALESCE(p.upi,0) AS upi_received,
        COALESCE(p.card,0) AS card_received, COALESCE(p.other,0) AS other_received,
        COALESCE(s.invoice_total,0)-COALESCE(c.returns,0) AS net_sales,
        CASE WHEN s.transactions > 0 THEN s.invoice_total/s.transactions ELSE 0 END AS average_bill
      FROM keys k LEFT JOIN sales s USING(shop_id,day,currency)
      LEFT JOIN credits c USING(shop_id,day,currency)
      LEFT JOIN payments p USING(shop_id,day,currency)
      ORDER BY day DESC, shop_id, currency LIMIT ${limit} OFFSET ${(page - 1) * limit}
    `);
  }

  /**
   * Invoice-based product and category sales (RET-12). Invoice facts, not order
   * intent: one non-void invoice is created per sales order, so the order's lines
   * are the invoice's lines and cannot be double counted. Manual invoices carry a
   * header total only and no lines, so they are reported as unattributed rather
   * than estimated. Sales returns subtract the stored line values of posted/done
   * returns instead of inventing a refund. Currencies stay separate.
   */
  async invoiceProductSales(
    user: RequestUser,
    filters: { group_by?: 'product' | 'category' | 'template'; shop_id?: string; date_from?: string; date_to?: string; page?: number; limit?: number },
  ) {
    await this.assertReportsAllowed(user);
    const groupBy = filters.group_by === 'category' || filters.group_by === 'template' ? filters.group_by : 'product';
    // B3.2c: by template, a variant's sales count under its template (a plain product stands for itself).
    const pid = groupBy === 'template' ? Prisma.sql`COALESCE(p.template_id, p.id)` : Prisma.sql`p.id`;
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 50;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new BadRequestException('Page must be positive and limit must be between 1 and 500');
    }
    for (const date of [filters.date_from, filters.date_to]) {
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
        throw new BadRequestException('Report dates must be valid YYYY-MM-DD dates');
      }
    }
    if (filters.date_from && filters.date_to && filters.date_from > filters.date_to) throw new BadRequestException('Start date must precede end date');
    const ids = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    const lines = invoicedLines(scope, from, to);

    const [countRows, rows, unattributedRows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: bigint }]>(Prisma.sql`
        WITH lines AS (${lines}), sold AS (
          SELECT l.shop_id, ${pid} product_id, p.category, l.currency
          FROM lines l
          JOIN products p ON p.id=l.product_id
        ), returned AS (
          SELECT r.shop_id, ${pid} product_id, p.category, i.currency
          FROM customer_returns r
          JOIN customer_return_items ri ON ri.return_id=r.id
          JOIN products p ON p.id=ri.product_id
          JOIN invoice_header i ON i.id=r.invoice_id AND i.shop_id=r.shop_id
          WHERE r.shop_id=ANY(${scope}) AND r.status IN ('POSTED','DONE')
            AND r.return_date BETWEEN ${from} AND ${to}
        ), combined AS (
          ${groupBy === 'category'
            ? Prisma.sql`SELECT DISTINCT category, shop_id, currency FROM sold
              UNION SELECT DISTINCT category, shop_id, currency FROM returned`
            : Prisma.sql`SELECT DISTINCT product_id, shop_id, currency FROM sold
              UNION SELECT DISTINCT product_id, shop_id, currency FROM returned`}
        ) SELECT COUNT(*)::bigint AS count FROM combined
      `),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        WITH lines AS (${lines}), sold AS (
          SELECT l.shop_id, ${pid} product_id, l.currency,
            SUM(l.quantity) units, SUM(l.line_value - COALESCE(l.tax_amount,0) + COALESCE(l.discount_amount,0)) gross,
            SUM(l.discount_amount) discounts, SUM(l.tax_amount) tax, SUM(l.line_value) value
          FROM lines l
          JOIN products p ON p.id=l.product_id
          GROUP BY l.shop_id,${pid},l.currency
        ), returned AS (
          SELECT r.shop_id, ${pid} product_id, i.currency,
            SUM(ri.quantity) units, SUM(ri.line_value) value
          FROM customer_returns r
          JOIN customer_return_items ri ON ri.return_id=r.id
          JOIN products p ON p.id=ri.product_id
          JOIN invoice_header i ON i.id=r.invoice_id AND i.shop_id=r.shop_id
          WHERE r.shop_id=ANY(${scope}) AND r.status IN ('POSTED','DONE')
            AND r.return_date BETWEEN ${from} AND ${to}
          GROUP BY r.shop_id,${pid},i.currency
        ), keys AS (
          SELECT shop_id,product_id,currency FROM sold
          UNION
          SELECT shop_id,product_id,currency FROM returned
        )
        SELECT k.shop_id, sh.shop_name,
          ${groupBy === 'category' ? Prisma.sql`p.category` : Prisma.sql`p.product_code || ' - ' || p.description`} AS dimension,
          k.currency,
          (COALESCE(s.units,0)-COALESCE(r.units,0))::text AS units_sold,
          COALESCE(s.gross,0) AS gross_sales,
          COALESCE(s.discounts,0) AS discounts,
          COALESCE(s.value,0)-COALESCE(s.tax,0) AS taxable_value,
          COALESCE(s.tax,0) AS tax,
          COALESCE(s.value,0) AS sales_value,
          COALESCE(r.value,0) AS returns_value,
          COALESCE(s.value,0)-COALESCE(r.value,0) AS net_sales
        FROM keys k
        JOIN products p ON p.id=k.product_id
        LEFT JOIN shops sh ON sh.id=k.shop_id
        LEFT JOIN sold s ON s.shop_id=k.shop_id AND s.product_id=k.product_id AND s.currency=k.currency
        LEFT JOIN returned r ON r.shop_id=k.shop_id AND r.product_id=k.product_id AND r.currency=k.currency
        ${groupBy === 'category' ? Prisma.sql`ORDER BY p.category, k.currency, k.shop_id` : Prisma.sql`ORDER BY sales_value DESC, p.product_code, k.currency, k.shop_id`}
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `),
      this.prisma.$queryRaw<[{ count: bigint; total: Prisma.Decimal | null }]>(Prisma.sql`
        SELECT COUNT(*)::bigint AS count, COALESCE(SUM(total_value),0) AS total
        FROM invoice_header
        WHERE shop_id=ANY(${scope}) AND status NOT IN ('DRAFT','VOID') AND NOT is_opening
          AND invoice_date BETWEEN ${from} AND ${to}
          AND (sales_order_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM sales_order_header soh WHERE soh.id=invoice_header.sales_order_id AND soh.shop_id=invoice_header.shop_id
          ))
      `),
    ]);

    const unattributed = unattributedRows[0];
    return {
      groupBy,
      items: rows.map((row) => ({ ...row })),
      reconciliation: {
        manualInvoiceCount: Number(unattributed?.count ?? 0),
        manualInvoiceTotal: Number(unattributed?.total ?? 0),
        note: 'Manual invoices without sales-order lines are shown here instead of being spread across products.',
      },
      pagination: { page, limit, totalCount: Number(countRows[0]?.count ?? 0) },
    };
  }

  /**
   * Consolidated owner dashboard: store KPIs, comparison ranking, daily trend,
   * top products, returns analysis, purchasing, outstanding, inventory, and
   * cash summaries in one authorized aggregate. Every section goes through the
   * same store scoping and currency separation used by its dedicated report.
   */
  async consolidatedDashboard(user: RequestUser, filters: { shop_id?: string; date_from?: string; date_to?: string }) {
    await this.assertReportsAllowed(user);
    const ids = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const scope = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);

    const [comparison, trend, productRows, customerOutstanding, supplierOutstanding, cashRows, returnRows, inventoryByCategory] = await Promise.all([
      this.storeComparison(user, { date_from: filters.date_from, date_to: filters.date_to }),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        WITH sales AS (
          SELECT invoice_date AS day,currency,SUM(total_value) sales,COUNT(*)::int transactions
          FROM invoice_header WHERE shop_id=ANY(${scope}) AND status NOT IN ('DRAFT','VOID') AND NOT is_opening
            AND invoice_date BETWEEN ${from} AND ${to}
          GROUP BY invoice_date,currency
        ), credits AS (
          SELECT c.credit_date AS day,COALESCE(i.currency,'UNLINKED') currency,SUM(c.amount) returns
          FROM credit_notes c LEFT JOIN invoice_header i ON i.id=c.invoice_id
          WHERE c.shop_id=ANY(${scope}) AND c.status IN ('ISSUED','APPLIED')
            AND c.credit_date BETWEEN ${from} AND ${to} GROUP BY c.credit_date,COALESCE(i.currency,'UNLINKED')
        ), keys AS (
          SELECT day,currency FROM sales UNION SELECT day,currency FROM credits
        )
        SELECT k.day,k.currency,COALESCE(s.transactions,0)::int transactions,
          COALESCE(s.sales,0)-COALESCE(c.returns,0) net_sales,
          COALESCE(c.returns,0) returns_value
        FROM keys k LEFT JOIN sales s USING(day,currency) LEFT JOIN credits c USING(day,currency)
        ORDER BY k.day,k.currency
      `),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        WITH lines AS (${invoicedLines(scope, from, to)})
        SELECT p.id product_id,p.product_code,p.description,p.category,l.currency,
          SUM(l.quantity)::text units_sold,SUM(l.line_value - COALESCE(l.tax_amount,0) + COALESCE(l.discount_amount,0)) gross_sales,
          SUM(l.line_value) sales_value,SUM(l.tax_amount) tax_value
        FROM lines l
        JOIN products p ON p.id=l.product_id
        GROUP BY p.id,p.product_code,p.description,p.category,l.currency
        ORDER BY sales_value DESC LIMIT 10
      `),
      this.prismOutstandingSafely(user, 'customer', filters.shop_id),
      this.prismOutstandingSafely(user, 'supplier', filters.shop_id),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT shop_id, status, COUNT(*)::int sessions,
          SUM(opening_cash) opening_cash, SUM(cash_sales) cash_sales, SUM(cash_refunds) cash_refunds,
          SUM(cash_expenses) cash_expenses, SUM(expected_cash) expected_cash, SUM(actual_cash) actual_cash,
          SUM(variance) variance
        FROM store_closing_sessions
        WHERE shop_id=ANY(${scope}) AND closing_date BETWEEN ${from} AND ${to}
        GROUP BY shop_id,status ORDER BY shop_id,status
      `),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT c.shop_id, sh.shop_name, COALESCE(i.currency,'UNLINKED') currency,
          COUNT(c.id)::int credit_count, COALESCE(SUM(c.amount),0) returns_value,
          COALESCE(SUM(c.taxable_value),0) taxable_value,
          COALESCE(SUM(c.cgst_amount),0) cgst, COALESCE(SUM(c.sgst_amount),0) sgst, COALESCE(SUM(c.igst_amount),0) igst
        FROM credit_notes c
        LEFT JOIN invoice_header i ON i.id=c.invoice_id
        JOIN shops sh ON sh.id=c.shop_id
        WHERE c.shop_id=ANY(${scope}) AND c.status IN ('ISSUED','APPLIED')
          AND c.credit_date BETWEEN ${from} AND ${to}
        GROUP BY c.shop_id,sh.shop_name,COALESCE(i.currency,'UNLINKED')
        ORDER BY returns_value DESC
      `),
      this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT p.category,
          SUM(${stockQty}*COALESCE(NULLIF(ss.avg_cost,0),NULLIF(p.purchase_price,0),0)) valuation,
          SUM(ABS(${stockQty}))::text units_on_hand,
          COUNT(*) FILTER (WHERE pp.min_stock_level>0 AND ${stockQty}<=pp.min_stock_level)::int low_stock
        FROM product_plants pp
        JOIN products p ON p.id=pp.product_id AND p.is_active
        LEFT JOIN stock_summary ss ON ss.shop_id=pp.shop_id AND ss.product_id=pp.product_id
        WHERE pp.is_active AND pp.shop_id=ANY(${scope})
        GROUP BY p.category ORDER BY valuation DESC
      `),
    ]);

    // KPI totals aggregate per currency only, so different currencies are never added together.
    const currencyTotals: Record<string, { currency: string; transactions: number; gross_sales: number; returns: number; net_sales: number; purchasing: number }> = {};
    for (const row of comparison.rows as Record<string, unknown>[]) {
      const currency = String(row.currency ?? 'UNKNOWN');
      const entry = (currencyTotals[currency] ??= { currency, transactions: 0, gross_sales: 0, returns: 0, net_sales: 0, purchasing: 0 });
      entry.transactions += Number(row.transactions ?? 0);
      entry.gross_sales += Number(row.gross_sales ?? 0);
      entry.returns += Number(row.returns ?? 0);
      entry.net_sales += Number(row.net_sales ?? 0);
      entry.purchasing += Number(row.purchasing ?? 0);
    }

    return {
      range: { from: filters.date_from ?? from.toISOString().slice(0, 10), to: filters.date_to ?? to.toISOString().slice(0, 10) },
      currencyTotals: Object.values(currencyTotals),
      stores: comparison.rows,
      inventoryValuation: comparison.valuation,
      trend,
      topProducts: productRows,
      customerOutstanding,
      supplierOutstanding,
      cashSummary: cashRows,
      returnsByStore: returnRows,
      inventoryByCategory,
      storeIds: ids,
    };
  }

  private async prismOutstandingSafely(user: RequestUser, party: 'customer' | 'supplier', shopId?: string) {
    try {
      return await this.outstanding(user, party, shopId, 1, 100);
    } catch (error) {
      // Outstanding is per-party and point-in-time; a missing party table or
      // variant must not block the whole dashboard.
      if (error instanceof ForbiddenException || error instanceof BadRequestException) throw error;
      return [];
    }
  }

  async inventory(user: RequestUser, filters: { shop_id?: string; category?: string; low_stock_only?: boolean; q?: string; product_id?: string }) {
    await this.assertReportsAllowed(user);
    const shopWhere = this.shopWhere(user, filters.shop_id);
    const lowOnly = filters.low_stock_only === true;
    const q = searchText(filters);
    // Inventory is now per-plant. Drive the listing off ProductPlant so each
    // assignment becomes one row, even when a single Product is stocked at
    // many plants. Stock summary lookups stay (shopId, productId)-keyed.
    const assignments = await this.prisma.productPlant.findMany({
      where: {
        isActive: true,
        ...(filters.product_id ? { productId: filters.product_id } : {}),
        // Only assignments with a minimum can be low, so the row cap is spent on those.
        ...(lowOnly ? { minStockLevel: { gt: 0 } } : {}),
        product: {
          isActive: true,
          ...(filters.category ? { category: filters.category } : {}),
          ...(q
            ? { OR: [{ productCode: { contains: q, mode: 'insensitive' } }, { description: { contains: q, mode: 'insensitive' } }] }
            : {}),
        },
        shop: shopWhere,
      },
      include: {
        product: { select: { id: true, productCode: true, description: true, category: true, uom: true } },
        shop: { select: { id: true, shopName: true } },
      },
      orderBy: [{ product: { productCode: 'asc' } }, { shopId: 'asc' }],
      take: REGISTER_ROW_LIMIT,
    });

    const productIds = [...new Set(assignments.map((a) => a.productId))];
    const shopIds = [...new Set(assignments.map((a) => a.shopId))];
    const stockByKey = await this.stock.buildStockBalanceMap(this.prisma, productIds, shopIds);

    return assignments
      .map((a) => ({
        product_id: a.productId,
        product_code: a.product.productCode,
        description: a.product.description,
        category: a.product.category,
        shop_id: a.shopId,
        current_stock: new Prisma.Decimal(
          stockByKey.get(`${a.productId}:${a.shopId}`) ?? 0,
        ),
        min_stock_level: a.minStockLevel,
        // Last, as downloads take their columns from here in this order.
        shop_name: a.shop.shopName,
        uom: a.product.uom,
      }))
      .filter((r) =>
        lowOnly
          ? r.min_stock_level.gt(0) && r.current_stock.lte(r.min_stock_level)
          : true,
      );
  }

  /**
   * For each of these rows what is ordered and asked for already, how much one reorders, and who sold it last for how
   * much. Supplier and price stand on a purchase order, so only people who may see the orders of that shop get them.
   */
  private async orderFacts(user: RequestUser, rows: ReadonlyArray<{ productId: string; shopId: string }>): Promise<OrderFacts[]> {
    if (!rows.length) return [];
    const productIds = [...new Set(rows.map((r) => r.productId))];
    const shopIds = [...new Set(rows.map((r) => r.shopId))];
    const seesOrders = shopIds.filter((shopId) => holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions ?? [], 'purchase_order:read'));
    const [plants, onTheWay, last] = await Promise.all([
      this.prisma.productPlant.findMany({ where: { productId: { in: productIds }, shopId: { in: shopIds } }, select: { productId: true, shopId: true, reorderQty: true } }),
      goodsOnTheWay(this.prisma, shopIds, productIds),
      lastOrdered(this.prisma, seesOrders, productIds),
    ]);
    const reorderQtyOf = new Map(plants.map((p) => [`${p.productId}:${p.shopId}`, p.reorderQty]));
    return rows.map(({ productId, shopId }) => {
      const { onOrder, onDraftOrder, requested } = onTheWay(productId, shopId);
      const before = last(productId, shopId);
      return { reorderQty: reorderQtyOf.get(`${productId}:${shopId}`) ?? null, onOrder, onDraftOrder, requested, lastSupplier: before?.supplier ?? null, lastRate: before?.rate ?? null };
    });
  }

  /**
   * With `paging.page` each row also says its shop and what is needed to order the product. The plain list stays as it
   * is: it is printed column by column in downloads and read out in messages.
   */
  async lowStock(user: RequestUser, shop_id?: string, category?: string, paging?: RegisterPaging) {
    const data = await this.inventory(user, { shop_id, category, low_stock_only: true, q: searchText(paging) });
    const rows = data.map((r) => ({
      product_id: r.product_id,
      product_code: r.product_code,
      description: r.description,
      category: r.category,
      current_stock: r.current_stock,
      min_stock_level: r.min_stock_level,
    }));
    if (!paging?.page) return rows;
    // Stock is worked out per product and shop, so the list is built whole and one page is sent.
    const { page, limit, skip } = pageOf(paging);
    const bands: Record<string, number> = {};
    for (const r of rows) {
      const band = lowStockBand(Number(r.current_stock), Number(r.min_stock_level));
      bands[band] = (bands[band] ?? 0) + 1;
    }
    return {
      rows: await this.withOrderFacts(user, data.slice(skip, skip + limit)),
      summary: { bands },
      pagination: { page, limit, totalCount: rows.length },
    };
  }

  /** One product as the paged list has it, in each shop that keeps it: also where it is not low. */
  async lowStockOf(user: RequestUser, productId: string, shop_id?: string) {
    return { rows: await this.withOrderFacts(user, await this.inventory(user, { shop_id, product_id: productId })) };
  }

  /** Rows of `inventory` with what is needed to order the product. */
  private async withOrderFacts(user: RequestUser, data: Awaited<ReturnType<ReportsService['inventory']>>) {
    const facts = await this.orderFacts(user, data.map((r) => ({ productId: r.product_id, shopId: r.shop_id })));
    return data.map((r, index) => ({
      product_id: r.product_id,
      product_code: r.product_code,
      description: r.description,
      category: r.category,
      current_stock: r.current_stock,
      min_stock_level: r.min_stock_level,
      shop_id: r.shop_id,
      shop_name: r.shop_name,
      uom: r.uom,
      reorder_qty: facts[index].reorderQty,
      on_order: facts[index].onOrder,
      on_draft_order: facts[index].onDraftOrder,
      requested: facts[index].requested,
      last_supplier: facts[index].lastSupplier,
      last_rate: facts[index].lastRate,
    }));
  }

  async analyticsOverview(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;

    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);
    const unitCost = Prisma.raw(
      'COALESCE(NULLIF(ss.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)',
    );
    const [stockRows, poAgg, salesAgg, grCount, soCount] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{ stock_value: string | null; low_stock_count: string | null }>
      >(Prisma.sql`
        SELECT
          COALESCE(SUM(${stockQty} * ${unitCost}), 0)::text AS stock_value,
          COALESCE(SUM(CASE
            WHEN pp.min_stock_level > 0 AND ${stockQty} <= pp.min_stock_level
            THEN 1 ELSE 0 END), 0)::text AS low_stock_count
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id AND p.is_active = true
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
        WHERE pp.is_active = true AND pp.shop_id = ANY(${shopArray})
      `),
      this.prisma.purchaseOrderHeader.aggregate({
        _sum: { totalValue: true },
        _count: { _all: true },
        where: {
          shopId: { in: shopIds },
          poDate: { gte: from, lte: to },
          status: { not: PurchaseOrderStatus.CANCELLED },
        },
      }),
      this.prisma.salesOrderHeader.aggregate({
        _sum: { totalValue: true },
        _count: { _all: true },
        where: {
          shopId: { in: shopIds },
          orderDate: { gte: from, lte: to },
          status: { not: SalesOrderStatus.CANCELLED },
        },
      }),
      this.prisma.goodsReceiptHeader.count({
        where: {
          shopId: { in: shopIds },
          status: DocumentStatus.POSTED,
          grDate: { gte: from, lte: to },
        },
      }),
      this.prisma.salesOrderHeader.count({
        where: {
          shopId: { in: shopIds },
          orderDate: { gte: from, lte: to },
        },
      }),
    ]);

    const stockRow = stockRows[0] ?? { stock_value: '0', low_stock_count: '0' };

    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      stockValue: Number(stockRow.stock_value ?? 0),
      lowStockCount: Number(stockRow.low_stock_count ?? 0),
      poValue: Number(poAgg._sum.totalValue ?? 0),
      poCount: poAgg._count._all,
      salesValue: Number(salesAgg._sum.totalValue ?? 0),
      salesCount: salesAgg._count._all,
      grCount,
      salesOrderCount: soCount,
    };
  }

  private async purchaseOrderWhere(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string; po_number?: string; supplier?: string; status?: string },
  ): Promise<Prisma.PurchaseOrderHeaderWhereInput> {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const statusFilter = Object.values(PurchaseOrderStatus).includes(filters.status as PurchaseOrderStatus)
      ? (filters.status as PurchaseOrderStatus)
      : undefined;
    return {
      shopId: { in: shopIds },
      poDate: { gte: from, lte: to },
      ...(filters.po_number ? { poNumber: { contains: filters.po_number, mode: 'insensitive' } } : {}),
      ...(filters.supplier ? { supplier: { contains: filters.supplier, mode: 'insensitive' } } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
    };
  }

  async purchaseOrderSummary(
    user: RequestUser,
    filters: {
      shop_id?: string;
      date_from?: string;
      date_to?: string;
      po_number?: string;
      supplier?: string;
      status?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const where = await this.purchaseOrderWhere(user, filters);
    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);

    const [rows, totals, statusGroups, byDate] = await Promise.all([
      this.prisma.purchaseOrderHeader.findMany({
        where,
        orderBy: [{ poDate: 'desc' }, { poNumber: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: { id: true, poNumber: true, poDate: true, supplier: true, status: true, totalValue: true },
      }),
      this.prisma.purchaseOrderHeader.aggregate({ _sum: { totalValue: true }, _count: { _all: true }, where }),
      this.prisma.purchaseOrderHeader.groupBy({ by: ['status'], where, _count: { _all: true } }),
      // po_date is a date column, so this is at most one row per day of the range.
      this.prisma.purchaseOrderHeader.groupBy({ by: ['poDate'], where, _count: { _all: true }, _sum: { totalValue: true } }),
    ]);

    const statusCounts = statusGroups.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count._all;
      return acc;
    }, {});

    return {
      kpis: {
        totalCount: totals._count._all,
        totalValue: Number(totals._sum.totalValue ?? 0),
        confirmedCount: statusCounts[PurchaseOrderStatus.CONFIRMED] ?? 0,
        draftCount: statusCounts[PurchaseOrderStatus.DRAFT] ?? 0,
        cancelledCount: statusCounts[PurchaseOrderStatus.CANCELLED] ?? 0,
      },
      monthly: monthlyTotals(byDate.map((g) => ({ date: g.poDate, count: g._count._all, value: g._sum.totalValue }))),
      rows: rows.map((row) => ({
        id: row.id,
        poNumber: row.poNumber,
        poDate: row.poDate.toISOString(),
        supplier: row.supplier,
        status: row.status,
        totalValue: Number(row.totalValue ?? 0),
      })),
      pagination: { page, limit, totalCount: totals._count._all },
    };
  }

  /** Every purchase order the filters match (up to EXPORT_ROW_LIMIT), with readable column names, for the file download. */
  async purchaseOrderExport(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string; po_number?: string; supplier?: string; status?: string },
  ) {
    const where = await this.purchaseOrderWhere(user, filters);
    const found = await this.prisma.purchaseOrderHeader.findMany({
      where,
      orderBy: [{ poDate: 'desc' }, { poNumber: 'desc' }],
      take: EXPORT_ROW_LIMIT + 1,
      select: { poNumber: true, poDate: true, supplier: true, status: true, totalValue: true },
    });
    return {
      truncated: found.length > EXPORT_ROW_LIMIT,
      rows: found.slice(0, EXPORT_ROW_LIMIT).map((row) => ({
        'PO Number': row.poNumber,
        Date: row.poDate.toISOString().slice(0, 10),
        Supplier: row.supplier,
        Status: row.status,
        'Total Value': Number(row.totalValue ?? 0),
      })),
    };
  }

  private async salesOrderWhere(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string; order_number?: string; customer?: string; status?: string },
  ): Promise<Prisma.SalesOrderHeaderWhereInput> {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const statusFilter = Object.values(SalesOrderStatus).includes(filters.status as SalesOrderStatus)
      ? (filters.status as SalesOrderStatus)
      : undefined;
    return {
      shopId: { in: shopIds },
      orderDate: { gte: from, lte: to },
      ...(filters.order_number ? { soNumber: { contains: filters.order_number, mode: 'insensitive' } } : {}),
      ...(filters.customer ? { customer: { customerName: { contains: filters.customer, mode: 'insensitive' } } } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
    };
  }

  async salesOrderSummary(
    user: RequestUser,
    filters: {
      shop_id?: string;
      date_from?: string;
      date_to?: string;
      order_number?: string;
      customer?: string;
      status?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const where = await this.salesOrderWhere(user, filters);
    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);

    const [rows, totals, statusGroups, byDate] = await Promise.all([
      this.prisma.salesOrderHeader.findMany({
        where,
        orderBy: [{ orderDate: 'desc' }, { soNumber: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          soNumber: true,
          orderDate: true,
          status: true,
          totalValue: true,
          customer: { select: { customerName: true } },
        },
      }),
      this.prisma.salesOrderHeader.aggregate({ _sum: { totalValue: true }, _count: { _all: true }, where }),
      this.prisma.salesOrderHeader.groupBy({ by: ['status'], where, _count: { _all: true } }),
      // order_date is a date column, so this is at most one row per day of the range.
      this.prisma.salesOrderHeader.groupBy({ by: ['orderDate'], where, _count: { _all: true }, _sum: { totalValue: true } }),
    ]);

    const statusCounts = statusGroups.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count._all;
      return acc;
    }, {});

    return {
      kpis: {
        totalCount: totals._count._all,
        totalValue: Number(totals._sum.totalValue ?? 0),
        confirmedCount: statusCounts[SalesOrderStatus.CONFIRMED] ?? 0,
        fulfilledCount: statusCounts[SalesOrderStatus.FULFILLED] ?? 0,
        cancelledCount: statusCounts[SalesOrderStatus.CANCELLED] ?? 0,
      },
      monthly: monthlyTotals(byDate.map((g) => ({ date: g.orderDate, count: g._count._all, value: g._sum.totalValue }))),
      rows: rows.map((row) => ({
        id: row.id,
        orderNumber: row.soNumber,
        orderDate: row.orderDate.toISOString(),
        customer: row.customer?.customerName ?? '',
        status: row.status,
        totalValue: Number(row.totalValue ?? 0),
      })),
      pagination: { page, limit, totalCount: totals._count._all },
    };
  }

  /** Every sales order the filters match (up to EXPORT_ROW_LIMIT), with readable column names, for the file download. */
  async salesOrderExport(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string; order_number?: string; customer?: string; status?: string },
  ) {
    const where = await this.salesOrderWhere(user, filters);
    const found = await this.prisma.salesOrderHeader.findMany({
      where,
      orderBy: [{ orderDate: 'desc' }, { soNumber: 'desc' }],
      take: EXPORT_ROW_LIMIT + 1,
      select: { soNumber: true, orderDate: true, status: true, totalValue: true, customer: { select: { customerName: true } } },
    });
    return {
      truncated: found.length > EXPORT_ROW_LIMIT,
      rows: found.slice(0, EXPORT_ROW_LIMIT).map((row) => ({
        'Order Number': row.soNumber,
        Date: row.orderDate.toISOString().slice(0, 10),
        Customer: row.customer?.customerName ?? '',
        Status: row.status,
        'Total Value': Number(row.totalValue ?? 0),
      })),
    };
  }

  async listSavedFilters(user: RequestUser, reportType?: string) {
    await this.assertReportsAllowed(user);
    const userId = user.id;
    return this.prisma.reportSavedFilter.findMany({
      where: {
        userId,
        ...(reportType ? { reportType } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createSavedFilter(
    user: RequestUser,
    payload: { reportType: string; name: string; filterJson: Prisma.InputJsonValue },
  ) {
    await this.assertReportsAllowed(user);
    return this.prisma.reportSavedFilter.create({
      data: {
        userId: user.id,
        reportType: payload.reportType,
        name: payload.name,
        filterJson: payload.filterJson,
      },
    });
  }

  async deleteSavedFilter(user: RequestUser, id: string) {
    await this.assertReportsAllowed(user);
    return this.prisma.reportSavedFilter.deleteMany({
      where: { id, userId: user.id },
    });
  }

  private async sumStockValue(shopIds: string[]) {
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);
    const unitCost = Prisma.raw(
      'COALESCE(NULLIF(ss.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)',
    );
    const rows = await this.prisma.$queryRaw<Array<{ total_value: string | null }>>(
      Prisma.sql`
        SELECT COALESCE(SUM(${stockQty} * ${unitCost}), 0)::text AS total_value
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id AND p.is_active = true
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
        WHERE pp.is_active = true AND pp.shop_id = ANY(${shopArray})
      `,
    );
    const row = rows[0] ?? { total_value: '0' };
    return Number(row.total_value ?? 0);
  }

  private async countLowStock(shopIds: string[]) {
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);
    const rows = await this.prisma.$queryRaw<Array<{ low_count: string | null }>>(
      Prisma.sql`
        SELECT COALESCE(SUM(CASE
          WHEN pp.min_stock_level > 0 AND ${stockQty} <= pp.min_stock_level
          THEN 1 ELSE 0 END), 0)::text AS low_count
        FROM product_plants pp
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
        WHERE pp.is_active = true AND pp.shop_id = ANY(${shopArray})
      `,
    );
    const row = rows[0] ?? { low_count: '0' };
    return Number(row.low_count ?? 0);
  }

  private computeChangePct(current: number, prior: number) {
    if (!prior) return null;
    return Math.round(((current - prior) / prior) * 1000) / 10;
  }

  private async periodSalesMetrics(shopIds: string[], from: Date, to: Date) {
    const [salesAgg, poAgg, grAgg, soCount] = await Promise.all([
      this.prisma.salesOrderHeader.aggregate({
        _sum: { totalValue: true },
        where: {
          shopId: { in: shopIds },
          orderDate: { gte: from, lte: to },
          status: { not: SalesOrderStatus.CANCELLED },
        },
      }),
      this.prisma.purchaseOrderHeader.aggregate({
        _sum: { totalValue: true },
        where: {
          shopId: { in: shopIds },
          poDate: { gte: from, lte: to },
          status: { not: PurchaseOrderStatus.CANCELLED },
        },
      }),
      this.prisma.goodsReceiptHeader.aggregate({
        _sum: { totalValue: true },
        where: {
          shopId: { in: shopIds },
          grDate: { gte: from, lte: to },
          status: DocumentStatus.POSTED,
        },
      }),
      this.prisma.salesOrderHeader.count({
        where: { shopId: { in: shopIds }, orderDate: { gte: from, lte: to } },
      }),
    ]);
    return {
      revenue: Number(salesAgg._sum.totalValue ?? 0),
      poValue: Number(poAgg._sum.totalValue ?? 0),
      grValue: Number(grAgg._sum.totalValue ?? 0),
      salesOrders: soCount,
    };
  }

  /** What the confirmed orders of the period still wait for, goods that went back to the supplier among it, at the prices of the orders. */
  private openPoValue(shopIds: string[], from: Date, to: Date) {
    return valueToCome(this.prisma, Prisma.sql`poh.status = 'CONFIRMED' AND poh.shop_id = ANY(${shopIds}::uuid[]) AND poh.po_date BETWEEN ${from} AND ${to}`);
  }

  async executiveSummary(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const days = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1);
    const priorFrom = new Date(from);
    priorFrom.setDate(priorFrom.getDate() - days);
    const priorTo = new Date(to);
    priorTo.setDate(priorTo.getDate() - days);

    const [stockValue, lowStockCount, currentMetrics, priorMetrics, openPo, openPoPrior] =
      await Promise.all([
        this.sumStockValue(shopIds),
        this.countLowStock(shopIds),
        this.periodSalesMetrics(shopIds, from, to),
        this.periodSalesMetrics(shopIds, priorFrom, priorTo),
        this.openPoValue(shopIds, from, to),
        this.openPoValue(shopIds, priorFrom, priorTo),
      ]);

    const kpis = [
      {
        key: 'revenue',
        label: 'Revenue',
        value: currentMetrics.revenue,
        priorValue: priorMetrics.revenue,
        changePct: this.computeChangePct(currentMetrics.revenue, priorMetrics.revenue),
      },
      {
        key: 'inventory_value',
        label: 'Inventory Value',
        value: stockValue,
        priorValue: stockValue,
        changePct: null,
      },
      {
        key: 'po_value',
        label: 'PO Value (period)',
        value: currentMetrics.poValue,
        priorValue: priorMetrics.poValue,
        changePct: this.computeChangePct(currentMetrics.poValue, priorMetrics.poValue),
      },
      {
        key: 'open_po_value',
        label: 'Open PO Value',
        value: openPo,
        priorValue: openPoPrior,
        changePct: this.computeChangePct(openPo, openPoPrior),
      },
      {
        key: 'low_stock',
        label: 'Low Stock',
        value: lowStockCount,
        priorValue: lowStockCount,
        changePct: null,
      },
      {
        key: 'sales_orders',
        label: 'Sales Orders',
        value: currentMetrics.salesOrders,
        priorValue: priorMetrics.salesOrders,
        changePct: this.computeChangePct(currentMetrics.salesOrders, priorMetrics.salesOrders),
      },
      {
        key: 'gr_value',
        label: 'GR Value',
        value: currentMetrics.grValue,
        priorValue: priorMetrics.grValue,
        changePct: this.computeChangePct(currentMetrics.grValue, priorMetrics.grValue),
      },
    ];

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const alertGroups = await this.prisma.alertEvent.groupBy({
      by: ['alertType'],
      _count: { _all: true },
      where: {
        shopId: { in: shopIds },
        triggeredAt: { gte: sevenDaysAgo },
      },
    });

    const alerts = alertGroups.map((row) => ({
      severity: 'warning',
      label: row.alertType.replace(/_/g, ' ').toLowerCase(),
      count: row._count._all,
      drillTab: row.alertType === 'LOW_STOCK' ? 'low-stock' : 'purchase-orders',
      drillFilters: {},
    }));

    const negativeStockCount = await this.prisma.stockSummary.count({
      where: { shopId: { in: shopIds }, currentStock: { lt: 0 } },
    });

    const pendingOutbox = await this.prisma.documentEmailOutbox.count({
      where: {
        shopId: { in: shopIds },
        status: { in: [DocumentEmailStatus.PENDING_PDF, DocumentEmailStatus.PENDING_SEND] },
      },
    });

    const failedEmails = await this.prisma.documentEmailOutbox.count({
      where: {
        shopId: { in: shopIds },
        status: DocumentEmailStatus.FAILED,
        createdAt: { gte: sevenDaysAgo },
      },
    });

    const staleDraftCutoff = new Date();
    staleDraftCutoff.setDate(staleDraftCutoff.getDate() - 30);

    const staleDrafts = await this.prisma.purchaseOrderHeader.count({
      where: { shopId: { in: shopIds }, status: PurchaseOrderStatus.DRAFT, createdAt: { lt: staleDraftCutoff } },
    });

    const systemHealth = {
      negativeStockCount,
      failedEmailCount: failedEmails,
      pendingOutboxCount: pendingOutbox,
      staleDraftCount: staleDrafts,
    };

    const topSuppliers = await this.prisma.purchaseOrderHeader.groupBy({
      by: ['supplier'],
      _sum: { totalValue: true },
      where: {
        shopId: { in: shopIds },
        poDate: { gte: from, lte: to },
        status: { not: PurchaseOrderStatus.CANCELLED },
      },
      orderBy: { _sum: { totalValue: 'desc' } },
      take: 5,
    });

    const topCustomers = await this.prisma.salesOrderHeader.groupBy({
      by: ['customerId'],
      _sum: { totalValue: true },
      where: {
        shopId: { in: shopIds },
        orderDate: { gte: from, lte: to },
        status: { notIn: [SalesOrderStatus.CANCELLED, SalesOrderStatus.DRAFT] },
      },
      orderBy: { _sum: { totalValue: 'desc' } },
      take: 5,
    });

    const customerNames = await this.prisma.customer.findMany({
      where: { id: { in: topCustomers.map((row) => row.customerId) } },
      select: { id: true, customerName: true },
    });

    const customerNameMap = new Map(customerNames.map((c) => [c.id, c.customerName]));

    const rankings = {
      topSuppliers: topSuppliers.map((row) => ({
        label: row.supplier,
        value: Number(row._sum.totalValue ?? 0),
      })),
      topCustomers: topCustomers.map((row) => ({
        label: customerNameMap.get(row.customerId) ?? 'Unknown',
        value: Number(row._sum.totalValue ?? 0),
      })),
    };

    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      kpis,
      alerts,
      rankings,
      systemHealth,
    };
  }

  async inventoryAging(
    user: RequestUser,
    filters: { shop_id?: string; bucket?: string },
  ) {
    if (filters.bucket && !(AGING_BUCKETS as readonly string[]).includes(filters.bucket)) {
      throw new BadRequestException(`bucket must be one of ${AGING_BUCKETS.join(', ')}`);
    }
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);
    const lastMovementAt = Prisma.raw(`
COALESCE(
  ss.last_movement_at,
  (
    SELECT MAX(sl.transaction_date::timestamptz)
    FROM stock_ledger sl
    WHERE sl.shop_id = pp.shop_id AND sl.product_id = pp.product_id
  ),
  pp.created_at
)`);
    const unitCost = Prisma.raw(
      'COALESCE(NULLIF(ss.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)',
    );

    // One definition of "what is in stock and how old it is", shared by the bucket totals and the rows.
    const aged = Prisma.sql`
      WITH base AS (
        SELECT
          pp.shop_id,
          p.id AS product_id,
          p.product_code,
          p.description,
          ${stockQty} AS current_stock,
          ${lastMovementAt} AS last_movement_at,
          ${unitCost} AS unit_cost
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id AND p.is_active = true
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
        WHERE pp.is_active = true AND pp.shop_id = ANY(${shopArray})
      ),
      aged AS (
        SELECT *,
          DATE_PART('day', NOW() - last_movement_at) AS age_days,
          CASE
            WHEN DATE_PART('day', NOW() - last_movement_at) <= 30 THEN '0-30'
            WHEN DATE_PART('day', NOW() - last_movement_at) <= 60 THEN '31-60'
            WHEN DATE_PART('day', NOW() - last_movement_at) <= 90 THEN '61-90'
            ELSE '90+'
          END AS bucket
        FROM base
        WHERE current_stock > 0
      )`;

    const bucketRows = await this.prisma.$queryRaw<
      Array<{ bucket: string; item_count: string; total_value: string }>
    >(Prisma.sql`
      ${aged}
      SELECT
        bucket,
        COUNT(*)::text AS item_count,
        COALESCE(SUM(current_stock * unit_cost), 0)::text AS total_value
      FROM aged
      GROUP BY bucket
      ORDER BY bucket ASC
    `);

    const bucketMap = new Map(bucketRows.map((r) => [r.bucket, r]));
    const buckets = AGING_BUCKETS.map((bucket) => {
      const row = bucketMap.get(bucket);
      return {
        bucket,
        itemCount: Number(row?.item_count ?? 0),
        totalValue: Number(row?.total_value ?? 0),
      };
    });

    // Without a bucket the rows cover every bucket, oldest first, so the table matches the totals above it.
    const rows = await this.prisma.$queryRaw<
      Array<{
        product_id: string;
        product_code: string;
        description: string;
        shop_id: string;
        current_stock: string;
        last_movement_at: Date | null;
        age_days: number;
        stock_value: string;
      }>
    >(Prisma.sql`
      ${aged}
      SELECT
        product_id,
        product_code,
        description,
        shop_id,
        current_stock::text AS current_stock,
        last_movement_at,
        age_days::int AS age_days,
        (current_stock * unit_cost)::text AS stock_value
      FROM aged
      ${filters.bucket ? Prisma.sql`WHERE bucket = ${filters.bucket}` : Prisma.empty}
      ORDER BY age_days DESC, product_code ASC
      LIMIT ${AGING_ROW_LIMIT}
    `);

    return {
      buckets,
      rows: rows.map((row) => ({
        productId: String(row.product_id ?? ''),
        productCode: String(row.product_code ?? ''),
        description: String(row.description ?? ''),
        shopId: String(row.shop_id ?? ''),
        currentStock: Number(row.current_stock ?? 0),
        lastMovementAt: row.last_movement_at ? new Date(row.last_movement_at).toISOString() : null,
        ageDays: Number(row.age_days ?? 0),
        stockValue: Number(row.stock_value ?? 0),
      })),
    };
  }

  async rfqSummary(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);

    const [createdCount, postedCount, awardedRows, cycleRows] = await Promise.all([
      this.prisma.rfqHeader.count({
        where: { shopId: { in: shopIds }, rfqDate: { gte: from, lte: to } },
      }),
      this.prisma.rfqHeader.count({
        where: {
          shopId: { in: shopIds },
          rfqDate: { gte: from, lte: to },
          status: DocumentStatus.POSTED,
        },
      }),
      this.prisma.$queryRaw<Array<{ awarded_count: string | null }>>(
        Prisma.sql`
          SELECT COUNT(DISTINCT po.rfq_id)::text AS awarded_count
          FROM purchase_order_header po
          WHERE po.rfq_id IS NOT NULL
            AND po.shop_id = ANY(${shopIds}::uuid[])
            AND po.po_date BETWEEN ${from} AND ${to}
        `,
      ),
      this.prisma.$queryRaw<Array<{ avg_days: string | null }>>(
        Prisma.sql`
          WITH rfq_po AS (
            SELECT r.id as rfq_id,
                   r.rfq_date,
                   MIN(po.po_date) as po_date
            FROM rfq_header r
            JOIN purchase_order_header po ON po.rfq_id = r.id
            WHERE r.shop_id = ANY(${shopIds}::uuid[])
              AND r.rfq_date BETWEEN ${from} AND ${to}
            GROUP BY r.id, r.rfq_date
          )
          SELECT COALESCE(AVG((po_date - rfq_date)), 0)::text AS avg_days
          FROM rfq_po
        `,
      ),
    ]);

    const awardedCount = Number(awardedRows[0]?.awarded_count ?? 0);
    const avgDays = Number(cycleRows[0]?.avg_days ?? 0);
    const conversionPct = postedCount > 0 ? Math.round((awardedCount / postedCount) * 1000) / 10 : 0;

    return {
      createdCount,
      postedCount,
      awardedCount,
      conversionPct,
      avgCycleDays: avgDays,
    };
  }

  /**
   * Products issued fastest in a period (goods issues from the stock ledger).
   *
   * - No shop_id: every shop the user can see (it used to compare the ledger
   *   with NULL and return nothing, which is what company-wide users and the
   *   mobile app hit).
   * - No dates: the last 30 days up to today on the company's calendar (missing dates also produced NULL bounds).
   * - No product_plants join: the product master is shop-independent, and a
   *   product issued from a shop without a plant row disappeared.
   * - "Top decile" is the top 10% by velocity (it was NTILE(5), a quintile, so
   *   with few products not even the fastest mover was flagged).
   */
  async fastMoving(
    user: RequestUser,
    filters: { shop_id?: string; date_from?: string; date_to?: string; limit?: number },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id || undefined);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(shopIds.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
    // The default window ends on the company's calendar day, not the server's. Only a missing or unreadable date needs it
    // (one settings lookup), as in resolveDateRange.
    const today = isReadableDay(filters.date_from) && isReadableDay(filters.date_to) ? undefined : await companyToday(this.prisma, user.companyId);
    const { from, to } = fastMovingPeriod(filters.date_from, filters.date_to, today);
    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 200);
    return this.prisma.$queryRaw<
      {
        product_code: string;
        description: string;
        total_issued_qty: Prisma.Decimal;
        velocity: Prisma.Decimal;
        is_top_velocity_decile: boolean;
        product_id: string;
      }[]
    >(Prisma.sql`
      WITH bounds AS (
        SELECT ${from}::date as d_from,
               ${to}::date as d_to,
               GREATEST(1, (${to}::date - ${from}::date) + 1) as days_in_period
      ),
      issued AS (
        SELECT sl.product_id, SUM(sl.out_qty)::numeric as total_issued_qty
        FROM stock_ledger sl CROSS JOIN bounds b
        WHERE sl.transaction_type = 'GOODS_ISSUE'
          AND sl.shop_id = ANY(${shopArray})
          AND sl.transaction_date BETWEEN b.d_from AND b.d_to
        GROUP BY sl.product_id
        HAVING SUM(sl.out_qty) > 0
      ),
      vel AS (
        SELECT i.product_id, i.total_issued_qty,
               (i.total_issued_qty / b.days_in_period) as velocity
        FROM issued i CROSS JOIN bounds b
      ),
      ranked AS (
        SELECT v.*,
               CUME_DIST() OVER (ORDER BY v.velocity ASC) as velocity_rank
        FROM vel v
      )
      SELECT p.product_code, p.description, r.total_issued_qty, r.velocity,
             (r.velocity_rank >= 0.9) as is_top_velocity_decile, p.id::text AS product_id
      FROM ranked r
      JOIN products p ON p.id = r.product_id
      ORDER BY r.total_issued_qty DESC, p.product_code ASC
      LIMIT ${limit}
    `);
  }

  async damagedRegister(user: RequestUser, shop_id?: string) {
    await this.assertReportsAllowed(user);
    const shopWhere = this.shopWhere(user, shop_id);
    return this.prisma.damagedStock.findMany({
      // Only write-offs that have taken stock out: a draft has not touched stock yet.
      where: { shop: shopWhere, status: 'POSTED', ...(shop_id ? { shopId: shop_id } : {}) },
      orderBy: { damageDate: 'desc' },
      include: { product: true, shop: true },
      take: REGISTER_ROW_LIMIT,
    });
  }

  async grRegister(
    user: RequestUser,
    filters: {
      date_from?: string;
      date_to?: string;
      shop_id?: string;
      gr_number?: string;
      status?: string;
      product_id?: string;
      category?: string;
    },
    paging?: RegisterPaging,
  ) {
    await this.assertReportsAllowed(user);
    const shopWhere = this.shopWhere(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const statusFilter = Object.values(DocumentStatus).includes(filters.status as DocumentStatus)
      ? (filters.status as DocumentStatus)
      : undefined;
    const q = searchText(paging);
    const where: Prisma.GoodsReceiptHeaderWhereInput = {
        grDate: { gte: from, lte: to },
        shop: shopWhere,
        ...(filters.shop_id ? { shopId: filters.shop_id } : {}),
        ...(filters.gr_number
          ? { grNumber: { contains: filters.gr_number, mode: 'insensitive' } }
          : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(filters.product_id || filters.category
          ? {
              items: {
                some: {
                  ...(filters.product_id ? { productId: filters.product_id } : {}),
                  ...(filters.category
                    ? { product: { category: filters.category } }
                    : {}),
                },
              },
            }
          : {}),
        ...(q
          ? {
              OR: [
                { grNumber: { contains: q, mode: 'insensitive' } },
                { supplierName: { contains: q, mode: 'insensitive' } },
                { supplierRef: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
    };
    if (!paging?.page) {
      return this.prisma.goodsReceiptHeader.findMany({
        where,
        orderBy: { grDate: 'desc' },
        include: { shop: true, items: true },
        take: REGISTER_ROW_LIMIT,
      });
    }
    const { page, limit, skip } = pageOf(paging);
    const [rows, totalCount, items] = await Promise.all([
      this.prisma.goodsReceiptHeader.findMany({
        where,
        orderBy: [{ grDate: 'desc' }, { grNumber: 'desc' }],
        include: { shop: true, items: true },
        skip,
        take: limit,
      }),
      this.prisma.goodsReceiptHeader.count({ where }),
      // The page values each receipt by its lines, so the total does too.
      this.prisma.goodsReceiptItem.aggregate({ where: { header: where }, _count: { _all: true }, _sum: { lineValue: true } }),
    ]);
    return {
      rows,
      summary: { totalValue: Number(items._sum.lineValue ?? 0), itemCount: items._count._all },
      pagination: { page, limit, totalCount },
    };
  }

  async giRegister(
    user: RequestUser,
    date_from?: string,
    date_to?: string,
    shop_id?: string,
    paging?: RegisterPaging & { reason?: string },
  ) {
    await this.assertReportsAllowed(user);
    const shopWhere = this.shopWhere(user, shop_id);
    const { from, to } = await this.resolveDateRange(user, date_from, date_to);
    const inRange: Prisma.GoodsIssueHeaderWhereInput = {
      giDate: { gte: from, lte: to },
      shop: shopWhere,
      ...(shop_id ? { shopId: shop_id } : {}),
    };
    const q = searchText(paging);
    const reason = paging?.reason?.trim() || undefined;
    const where: Prisma.GoodsIssueHeaderWhereInput = {
      ...inRange,
      ...(reason ? { issueReason: reason } : {}),
      ...(q
        ? {
            OR: [
              { giNumber: { contains: q, mode: 'insensitive' } },
              { remarks: { contains: q, mode: 'insensitive' } },
              { otherReason: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    if (!paging?.page) {
      return this.prisma.goodsIssueHeader.findMany({
        where,
        orderBy: { giDate: 'desc' },
        include: { shop: true, items: true },
        take: REGISTER_ROW_LIMIT,
      });
    }
    const { page, limit, skip } = pageOf(paging);
    const [rows, totalCount, byDate, reasons] = await Promise.all([
      this.prisma.goodsIssueHeader.findMany({
        where,
        orderBy: [{ giDate: 'desc' }, { giNumber: 'desc' }],
        include: { shop: true, items: true },
        skip,
        take: limit,
      }),
      this.prisma.goodsIssueHeader.count({ where }),
      this.prisma.goodsIssueHeader.groupBy({ by: ['giDate'], where, _count: { _all: true } }),
      // Every reason used in the period, for the filter (not narrowed by the reason itself).
      this.prisma.goodsIssueHeader.groupBy({ by: ['issueReason'], where: inRange, orderBy: { issueReason: 'asc' } }),
    ]);
    return {
      rows,
      summary: {
        monthly: monthlyTotals(byDate.map((g) => ({ date: g.giDate, count: g._count._all, value: 0 }))).map(({ month, count }) => ({ month, count })),
        reasons: reasons.map((r) => r.issueReason).filter(Boolean),
      },
      pagination: { page, limit, totalCount },
    };
  }

  async stockLedger(
    user: RequestUser,
    product_id?: string,
    date_from?: string,
    date_to?: string,
    shop_id?: string,
    paging?: RegisterPaging,
    /** A product's movements in every shop this person may see, not only in their working shop. A shop named wins. */
    allShops = false,
    /** Each row also names its document (`source_type`, `source_id`), for the pages. Downloads and messages go without. */
    withDocument = false,
  ) {
    await this.assertReportsAllowed(user);
    const { from, to } = await this.resolveDateRange(user, date_from, date_to);
    const shopWhere = this.shopWhere(user, shop_id);
    const scopedShopId = shop_id;
    let validatedProductShopId: string | undefined;

    if (product_id) {
      const product = await this.prisma.product.findUnique({
        where: { id: product_id },
        include: { plants: { select: { shopId: true } } },
      });
      if (!product) return paging?.page ? emptyPage(paging) : [];
      // The product is master data now; "shop scope" means the user must be
      // assigned to at least one of the product's plants. If they passed a
      // shop_id, assert it explicitly; otherwise default to their own shop
      // when they have one.
      if (scopedShopId) {
        const assigned = product.plants.some((pp) => pp.shopId === scopedShopId);
        if (!assigned) return paging?.page ? emptyPage(paging) : [];
        validatedProductShopId = scopedShopId;
      } else if (user.shopId && !allShops) {
        const assigned = product.plants.some((pp) => pp.shopId === user.shopId);
        if (!assigned) return paging?.page ? emptyPage(paging) : [];
        validatedProductShopId = user.shopId;
      }
    }

    const q = searchText(paging);
    const where: Prisma.StockLedgerWhereInput = {
      shop: shopWhere,
      ...(product_id ? { productId: product_id } : {}),
      ...((validatedProductShopId ?? scopedShopId) ? { shopId: validatedProductShopId ?? scopedShopId } : {}),
      transactionDate: { gte: from, lte: to },
      ...(q
        ? {
            OR: [
              { transactionRef: { contains: q, mode: 'insensitive' } },
              { product: { productCode: { contains: q, mode: 'insensitive' } } },
              { product: { description: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const include = { product: { select: { productCode: true, description: true } }, shop: { select: { shopName: true } } } as const;
    const toRow = (row: Prisma.StockLedgerGetPayload<{ include: typeof include }>) => ({
      id: row.id,
      transaction_date: row.transactionDate,
      transaction_type: row.transactionType,
      product_code: row.product.productCode,
      description: row.product.description,
      in_qty: row.inQty,
      out_qty: row.outQty,
      balance_qty: row.balanceQty,
      reference_number: row.transactionRef,
      // Last, as exports take their columns from here in this order.
      shop_id: row.shopId,
      shop_name: row.shop.shopName,
      ...(withDocument ? documentColumns(row) : {}),
    });
    if (paging?.page) {
      // Paged: newest first, so the first page is the latest movements.
      const { page, limit, skip } = pageOf(paging);
      const [rows, totalCount] = await Promise.all([
        this.prisma.stockLedger.findMany({
          where,
          orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          include,
          skip,
          take: limit,
        }),
        this.prisma.stockLedger.count({ where }),
      ]);
      return { rows: rows.map(toRow), pagination: { page, limit, totalCount } };
    }
    const rows = await this.prisma.stockLedger.findMany({
      where,
      // Newest rows win when the range exceeds the cap; shown oldest first.
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      include,
      take: REGISTER_ROW_LIMIT,
    });
    rows.reverse();
    return rows.map(toRow);
  }

  /**
   * Every item sold on a sales invoice dated in the range, one row per line, for the Stock page's
   * download. Drafts and voided invoices are left out. An invoice made from a sales order (a POS
   * sale included) keeps its lines on the order, so those come from there. With a product, only
   * that product's lines (the product's sales report on the Products page).
   */
  async soldItems(user: RequestUser, date_from?: string, date_to?: string, shop_id?: string, product_id?: string) {
    await this.assertReportsAllowed(user);
    const { from, to } = await this.resolveDateRange(user, date_from, date_to);
    const productId = product_id?.trim() || undefined;
    if (productId && !/^[0-9a-f-]{36}$/i.test(productId)) throw new BadRequestException('product_id must be a UUID');
    const product = { select: { productCode: true, description: true } };
    const lineWhere = productId ? { productId } : undefined;
    const invoices = await this.prisma.invoiceHeader.findMany({
      where: {
        shop: this.shopWhere(user, shop_id),
        ...(shop_id ? { shopId: shop_id } : {}),
        status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] },
        invoiceDate: { gte: from, lte: to },
        ...(productId ? { OR: [{ items: { some: { productId } } }, { items: { none: {} }, salesOrder: { items: { some: { productId } } } }] } : {}),
      },
      orderBy: [{ invoiceDate: 'asc' }, { invoiceNumber: 'asc' }],
      take: REGISTER_ROW_LIMIT,
      select: {
        invoiceNumber: true,
        invoiceDate: true,
        status: true,
        customer: { select: { customerName: true } },
        _count: { select: { items: true } },
        items: {
          where: lineWhere,
          orderBy: { lineNo: 'asc' },
          select: { description: true, quantity: true, uom: true, unitPrice: true, discountAmount: true, taxableValue: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true, lineValue: true, product },
        },
        salesOrder: {
          select: {
            items: {
              where: lineWhere,
              orderBy: { createdAt: 'asc' },
              select: { quantity: true, uom: true, unitPrice: true, discountAmount: true, taxAmount: true, lineValue: true, product },
            },
          },
        },
      },
    });
    const rows: Array<Record<string, string | number | Date | null>> = [];
    for (const invoice of invoices) {
      const head = { invoice_number: invoice.invoiceNumber, invoice_date: invoice.invoiceDate, customer: invoice.customer?.customerName ?? '', status: invoice.status };
      // An invoice's own lines win; only an invoice without any takes its sales order's lines.
      if (invoice._count.items > 0) {
        for (const line of invoice.items) {
          const tax = line.cgstAmount.add(line.sgstAmount).add(line.igstAmount).add(line.cessAmount);
          rows.push({ ...head, product_code: line.product?.productCode ?? '', item: line.product?.description ?? line.description, quantity: Number(line.quantity), uom: line.uom, unit_price: Number(line.unitPrice), discount: Number(line.discountAmount), taxable_value: Number(line.taxableValue), tax: Number(tax), line_total: Number(line.lineValue) });
        }
      } else {
        // Sales order lines carry the total with tax in it.
        for (const line of invoice.salesOrder?.items ?? []) {
          rows.push({ ...head, product_code: line.product.productCode, item: line.product.description, quantity: Number(line.quantity), uom: line.uom, unit_price: Number(line.unitPrice), discount: Number(line.discountAmount), taxable_value: Number(line.lineValue.sub(line.taxAmount)), tax: Number(line.taxAmount), line_total: Number(line.lineValue) });
        }
      }
    }
    return rows;
  }

  async shopSummary(user: RequestUser, filters: { shop_id?: string; date_from?: string; date_to?: string }) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const { from, to } = await this.resolveDateRange(user, filters.date_from, filters.date_to);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;
    const stockQty = Prisma.raw(`(${effectiveCurrentStockExpr('ss')})`);
    const unitCost = Prisma.raw(
      'COALESCE(NULLIF(ss.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)',
    );
    const rows = await this.prisma.$queryRaw<
      {
        shop_id: string;
        shop_name: string;
        sku_count: number;
        stock_value: Prisma.Decimal | null;
        low_stock_count: number | null;
        total_gr: number | null;
        total_gi: number | null;
        sales_value: Prisma.Decimal | null;
      }[]
    >(Prisma.sql`
      SELECT sh.id as shop_id,
             sh.shop_name,
             COUNT(DISTINCT p.id)::int as sku_count,
             SUM(${stockQty} * ${unitCost}) as stock_value,
             SUM(CASE
               WHEN pp.min_stock_level > 0 AND ${stockQty} <= pp.min_stock_level
               THEN 1 ELSE 0 END)::int as low_stock_count,
             COALESCE((
               SELECT COUNT(*) FROM goods_receipt_header gr
               WHERE gr.shop_id = sh.id
                 AND gr.status = 'POSTED'
                 AND gr.gr_date BETWEEN ${from} AND ${to}
             ), 0)::int as total_gr,
             COALESCE((
               SELECT COUNT(*) FROM goods_issue_header gi
               WHERE gi.shop_id = sh.id
                 AND gi.status = 'POSTED'
                 AND gi.gi_date BETWEEN ${from} AND ${to}
             ), 0)::int as total_gi,
             COALESCE((
               SELECT SUM(so.total_value) FROM sales_order_header so
               WHERE so.shop_id = sh.id
                 AND so.status != 'CANCELLED'
                 AND so.order_date BETWEEN ${from} AND ${to}
             ), 0) as sales_value
      FROM shops sh
      LEFT JOIN product_plants pp ON pp.shop_id = sh.id AND pp.is_active = true
      LEFT JOIN products p ON p.id = pp.product_id AND p.is_active = true
      LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
      WHERE sh.id = ANY(${shopArray})
      GROUP BY sh.id, sh.shop_name
      ORDER BY sh.shop_name ASC
    `);
    return rows.map((r) => ({
      shop_id: r.shop_id,
      shop_name: r.shop_name,
      sku_count: Number(r.sku_count ?? 0),
      stock_value: Number(r.stock_value ?? 0),
      low_stock_count: Number(r.low_stock_count ?? 0),
      total_gr: Number(r.total_gr ?? 0),
      total_gi: Number(r.total_gi ?? 0),
      sales_value: Number(r.sales_value ?? 0),
    }));
  }

  async deadStock(
    user: RequestUser,
    filters: {
      shop_id?: string;
      category?: string;
      supplier?: string;
      days_unsold: number;
      sort_by?: 'stockValue' | 'daysUnsold';
      page?: number;
      limit?: number;
    },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;

    const sortBy = filters.sort_by ?? 'stockValue';
    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);

    const whereClause = Prisma.sql`
      p.is_active = true
      AND pp.is_active = true
      AND pp.shop_id = ANY(${shopArray})
      AND EXTRACT(DAY FROM NOW() - COALESCE(sl.last_sale_date, p.created_at)) >= ${filters.days_unsold}
      ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
      ${filters.supplier ? Prisma.sql`AND s.name ILIKE ${'%' + filters.supplier + '%'}` : Prisma.empty}
      AND COALESCE(ss.current_stock, 0) > 0
    `;

    const [totalRows, rows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: bigint; total_qty: Prisma.Decimal | null; total_value: Prisma.Decimal | null }]>(Prisma.sql`
        SELECT
          COUNT(*)::bigint as count,
          SUM(COALESCE(ss.current_stock, 0))::numeric as total_qty,
          SUM(COALESCE(ss.current_stock, 0) * COALESCE(ss.avg_cost, p.purchase_price, 0))::numeric as total_value
        FROM products p
        JOIN product_plants pp ON pp.product_id = p.id
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = p.id
        LEFT JOIN (
          SELECT shop_id, product_id, MAX(transaction_date) as last_sale_date
          FROM stock_ledger
          WHERE transaction_type = 'GOODS_ISSUE' AND shop_id = ANY(${shopArray})
          GROUP BY shop_id, product_id
        ) sl ON sl.product_id = p.id AND sl.shop_id = pp.shop_id
        LEFT JOIN LATERAL (
          SELECT grh.supplier_name AS name
          FROM goods_receipt_items gri
          JOIN goods_receipt_header grh ON grh.id = gri.gr_header_id
          WHERE gri.product_id = p.id
          ORDER BY grh.gr_date DESC NULLS LAST
          LIMIT 1
        ) s ON TRUE
        WHERE ${whereClause}
      `),
      this.prisma.$queryRaw<
        Array<{
          product_id: string;
          product_code: string;
          description: string;
          category: string;
          supplier_name: string | null;
          current_stock: Prisma.Decimal;
          unit_cost: Prisma.Decimal;
          stock_value: Prisma.Decimal;
          last_sale_date: Date | null;
          days_unsold: number;
        }>
      >(Prisma.sql`
        SELECT
          p.id as product_id,
          p.product_code,
          p.description,
          p.category,
          s.name as supplier_name,
          COALESCE(ss.current_stock, 0)::numeric as current_stock,
          COALESCE(ss.avg_cost, p.purchase_price, 0)::numeric as unit_cost,
          (COALESCE(ss.current_stock, 0) * COALESCE(ss.avg_cost, p.purchase_price, 0))::numeric as stock_value,
          COALESCE(sl.last_sale_date, p.created_at) as last_sale_date,
          EXTRACT(DAY FROM NOW() - COALESCE(sl.last_sale_date, p.created_at))::int as days_unsold
        FROM products p
        JOIN product_plants pp ON pp.product_id = p.id
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = p.id
        LEFT JOIN (
          SELECT shop_id, product_id, MAX(transaction_date) as last_sale_date
          FROM stock_ledger
          WHERE transaction_type = 'GOODS_ISSUE' AND shop_id = ANY(${shopArray})
          GROUP BY shop_id, product_id
        ) sl ON sl.product_id = p.id AND sl.shop_id = pp.shop_id
        LEFT JOIN LATERAL (
          SELECT grh.supplier_name AS name
          FROM goods_receipt_items gri
          JOIN goods_receipt_header grh ON grh.id = gri.gr_header_id
          WHERE gri.product_id = p.id
          ORDER BY grh.gr_date DESC NULLS LAST
          LIMIT 1
        ) s ON TRUE
        WHERE ${whereClause}
        ORDER BY ${sortBy === 'daysUnsold' ? Prisma.sql`days_unsold DESC` : Prisma.sql`stock_value DESC`},
        -- Rows tied on the sort value keep a fixed order, so a page boundary never splits or repeats them.
        p.product_code ASC, p.id ASC, pp.shop_id ASC
        OFFSET ${(page - 1) * limit}
        LIMIT ${limit}
      `),
    ]);

    const totalCount = Number(totalRows[0]?.count ?? 0);
    // Totals cover every matching row, not just this page.
    const totalDeadValue = Number(totalRows[0]?.total_value ?? 0);

    return {
      summary: {
        totalDeadItems: totalCount,
        totalDeadQty: Number(totalRows[0]?.total_qty ?? 0),
        totalDeadValue,
        theme: totalDeadValue > 1000000 ? 'Critical' : totalDeadValue > 500000 ? 'High' : 'Medium',
      },
      items: rows.map((r) => ({
        productId: r.product_id,
        productCode: r.product_code,
        name: r.description,
        category: r.category,
        supplier: r.supplier_name ?? 'Unknown',
        currentStock: Number(r.current_stock ?? 0),
        unitCost: Number(r.unit_cost ?? 0),
        stockValue: Number(r.stock_value ?? 0),
        lastSaleDate: r.last_sale_date?.toISOString() ?? null,
        daysUnsold: r.days_unsold,
        severity:
          r.days_unsold >= 180
            ? 'CRITICAL'
            : r.days_unsold >= 120
              ? 'HIGH'
              : 'MEDIUM',
        recommendation:
          r.days_unsold >= 180
            ? 'STOP_REORDER'
            : r.days_unsold >= 120
              ? 'OFFER_DISCOUNT'
              : 'MONITOR',
      })),
      pagination: { page, limit, totalCount },
    };
  }

  async reorderIntelligence(
    user: RequestUser,
    filters: {
      shop_id: string;
      date_from?: string;
      date_to?: string;
      category?: string;
      stock_status?: 'IN_STOCK' | 'BELOW_MIN' | 'OVERSTOCK';
      sort_by?: 'urgency' | 'daysLeft' | 'avgSalesPerDay';
      page?: number;
      limit?: number;
      /** Each item also says what is on the way and who sold it last (for the pages and the chat; the action center goes without). */
      with_orders?: boolean;
    },
  ) {
    await this.assertReportsAllowed(user);
    // Reorder suggestions are per store. Without one, use the user's own store; someone with no store must pick one.
    const shopId = filters.shop_id || user.shopId;
    if (!shopId) throw new BadRequestException('Pick a store: reorder suggestions are worked out one store at a time.');
    assertShopScope(user, shopId);

    const unreadable = (value?: string) => value !== undefined && value !== '' && Number.isNaN(new Date(value).getTime());
    if (unreadable(filters.date_from) || unreadable(filters.date_to)) throw new BadRequestException('Invalid date range');
    if (filters.date_from && filters.date_to && new Date(filters.date_from) > new Date(filters.date_to)) throw new BadRequestException('Invalid date range');
    // Missing dates follow the company's calendar, like the other dated reports (not the server's UTC "now").
    const { from: dateFrom, to: dateTo } = await this.resolveDateRange(user, filters.date_from || undefined, filters.date_to || undefined);

    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const sortBy = filters.sort_by ?? 'urgency';

    // Demand rates are per day of the selected range, not a fixed 30 days. Goods move on whole days, and the first and the last day both count.
    const periodDays = Math.floor(dateTo.getTime() / DAY_MS) - Math.floor(dateFrom.getTime() / DAY_MS) + 1;
    const reorderSql = Prisma.sql`
        WITH sales_data AS (
          SELECT
            pp.product_id,
            COALESCE(SUM(CASE WHEN sl.transaction_type = 'GOODS_ISSUE' AND sl.transaction_date >= ${dateFrom} AND sl.transaction_date <= ${dateTo} THEN sl.out_qty ELSE 0 END), 0)::numeric as sales_qty
          FROM product_plants pp
          JOIN products p ON p.id = pp.product_id AND p.is_active = true
          LEFT JOIN stock_ledger sl ON sl.product_id = p.id AND sl.shop_id = pp.shop_id
          WHERE pp.shop_id = ${shopId}::uuid
          AND pp.is_active = true
          ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
          GROUP BY pp.product_id
        )
        SELECT
          p.id as product_id,
          p.product_code,
          p.description,
          p.category,
          COALESCE(ss.current_stock, 0)::numeric as current_stock,
          COALESCE(pp.min_stock_level, 0)::numeric as min_stock_level,
          COALESCE(ss.avg_cost, p.purchase_price, 0)::numeric as avg_cost,
          COALESCE(sd.sales_qty, 0)::float8 as sales_last_30,
          CASE
            WHEN COALESCE(sd.sales_qty, 0) = 0 THEN 0
            ELSE ROUND(COALESCE(sd.sales_qty, 0) / ${periodDays}, 2)
          END::float8 as avg_sales_per_day,
          CASE
            WHEN COALESCE(sd.sales_qty, 0) = 0 THEN 999
            ELSE (COALESCE(ss.current_stock, 0) / (COALESCE(sd.sales_qty, 0) / ${periodDays}))::int
          END as days_remaining,
          CASE
            -- No sales in the period: still top up to the minimum level (it used to suggest 0 below the minimum).
            WHEN COALESCE(sd.sales_qty, 0) = 0 THEN COALESCE(pp.min_stock_level, 0)::int - COALESCE(ss.current_stock, 0)::int
            ELSE GREATEST(
              (COALESCE(sd.sales_qty, 0) / ${periodDays} * ${REORDER_COVER_DAYS})::int - COALESCE(ss.current_stock, 0)::int,
              COALESCE(pp.min_stock_level, 0)::int - COALESCE(ss.current_stock, 0)::int
            )
          END as suggested_order_qty,
          ${REORDER_LEAD_DAYS}::int as lead_time_days,
          (SELECT MAX(transaction_date) FROM stock_ledger WHERE product_id = p.id AND shop_id = pp.shop_id AND transaction_type = 'GOODS_RECEIPT') as last_restock_date
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id AND p.is_active = true
        LEFT JOIN stock_summary ss ON ss.shop_id = pp.shop_id AND ss.product_id = pp.product_id
        LEFT JOIN sales_data sd ON sd.product_id = p.id
        WHERE pp.shop_id = ${shopId}::uuid
        AND pp.is_active = true
        ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
    `;

    const [totalRows, rows, bucketRows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: bigint }]>(Prisma.sql`
        SELECT COUNT(*)::bigint as count FROM (${reorderSql}) r
      `),
      this.prisma.$queryRaw<
        Array<{
          product_id: string;
          product_code: string;
          description: string;
          category: string;
          current_stock: Prisma.Decimal;
          min_stock_level: Prisma.Decimal;
          avg_cost: Prisma.Decimal;
          sales_last_30: number;
          avg_sales_per_day: number;
          days_remaining: number;
          suggested_order_qty: number;
          lead_time_days: number;
          last_restock_date: Date | null;
        }>
      >(Prisma.sql`
        SELECT * FROM (${reorderSql}) r
        ORDER BY ${
          sortBy === 'daysLeft'
            ? Prisma.sql`days_remaining ASC`
            : sortBy === 'avgSalesPerDay'
              ? Prisma.sql`avg_sales_per_day DESC`
              : // urgency: fewest days of stock remaining first. Postgres does not
                // permit an output-column alias inside a CASE expression in ORDER BY,
                // and ordering by days_remaining ASC is equivalent to the urgency
                // buckets (CRITICAL <7 < WARNING <14 < NORMAL) since they are
                // monotonic in days_remaining.
                Prisma.sql`days_remaining ASC`
        },
        -- Products tied on the sort value (every product with no sales shows 999 days left) keep a fixed order, or the
        -- same product could land on two pages or on none as the page size moves through the ties.
        product_code ASC, product_id ASC
        OFFSET ${(page - 1) * limit}
        LIMIT ${limit}
      `),
      this.prisma.$queryRaw<Array<{ bucket: string; count: bigint; order_qty: bigint | null }>>(Prisma.sql`
        SELECT
          CASE WHEN days_remaining < 7 THEN 'urgent' WHEN days_remaining < 14 THEN 'warning' ELSE 'normal' END AS bucket,
          COUNT(*)::bigint AS count,
          SUM(GREATEST(suggested_order_qty, 0))::bigint AS order_qty
        FROM (${reorderSql}) r
        GROUP BY 1
      `),
    ]);

    const totalCount = Number(totalRows[0]?.count ?? 0);

    const bucket = (name: string) => {
      const row = bucketRows.find((r) => r.bucket === name);
      return { count: Number(row?.count ?? 0), totalOrderQty: Number(row?.order_qty ?? 0) };
    };
    const summary = {
      totalProducts: totalCount,
      urgent: bucket('urgent'),
      warning: bucket('warning'),
      normal: bucket('normal'),
    };
    const facts = filters.with_orders ? await this.orderFacts(user, rows.map((r) => ({ productId: r.product_id, shopId }))) : null;

    return {
      summary,
      items: rows.map((r, index) => {
        const avgSalesPerDay = r.avg_sales_per_day;
        const daysRemaining = r.days_remaining;
        const suggestedOrderQty = Math.max(r.suggested_order_qty, 0);

        let urgency: 'HIGH' | 'MEDIUM' | 'LOW';
        let riskScore: number;

        if (daysRemaining < 7) {
          urgency = 'HIGH';
          riskScore = 90 + (7 - daysRemaining) * 5;
        } else if (daysRemaining < 14) {
          urgency = 'MEDIUM';
          riskScore = 60;
        } else {
          urgency = 'LOW';
          riskScore = 20;
        }

        return {
          productId: r.product_id,
          productCode: r.product_code,
          name: r.description,
          category: r.category,
          currentStock: Number(r.current_stock ?? 0),
          minStockLevel: Number(r.min_stock_level ?? 0),
          avgSalesPerDay,
          salesLast30Days: r.sales_last_30,
          daysRemaining,
          suggestedOrderQty,
          leadTimeDays: r.lead_time_days,
          lastRestockDate: r.last_restock_date?.toISOString() ?? null,
          ...(facts
            ? {
                shopId,
                reorderQty: facts[index].reorderQty === null ? null : Number(facts[index].reorderQty),
                onOrder: Number(facts[index].onOrder),
                onDraftOrder: Number(facts[index].onDraftOrder),
                requested: Number(facts[index].requested),
                lastSupplier: facts[index].lastSupplier,
                lastRate: facts[index].lastRate === null ? null : Number(facts[index].lastRate),
              }
            : {}),
          urgency,
          riskScore,
          calculation: {
            salesLast30Days: r.sales_last_30,
            avgSalesPerDay: Number(avgSalesPerDay),
            currentStock: Number(r.current_stock ?? 0),
            daysRemaining: Number(daysRemaining),
            leadTimeDays: r.lead_time_days,
            /** Days of sales history the averages are taken over (the picked period). */
            periodDays,
            safetyStockDays: REORDER_SAFETY_DAYS,
            targetSupplyDays: REORDER_TARGET_DAYS,
            suggestedOrderQty: Number(suggestedOrderQty),
            reasoning: reorderReasoning({
              salesQty: Number(r.sales_last_30 ?? 0),
              periodDays,
              avgSalesPerDay: Number(avgSalesPerDay),
              currentStock: Number(r.current_stock ?? 0),
              minStockLevel: Number(r.min_stock_level ?? 0),
              suggestedOrderQty: Number(suggestedOrderQty),
            }),
          },
        };
      }),
      pagination: { page, limit, totalCount },
    };
  }

  async customerAging(
    user: RequestUser,
    filters: {
      shop_id?: string;
      show_overdue_only?: boolean;
      customer_name?: string;
      sort_by?: 'totalOutstanding' | 'overdueAmount' | 'riskScore';
      page?: number;
      limit?: number;
    },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;

    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const sortBy = filters.sort_by ?? 'totalOutstanding';

    // Ages and due dates count from the company's calendar day, not from the database's NOW(): invoice and due dates are
    // business dates, and from 18:30 to 24:00 UTC the database is still on India's yesterday, which made every age a day
    // short. An invoice is overdue from the day after its due date.
    const asOf = Prisma.sql`${(await companyToday(this.prisma, user.companyId)).toISOString().slice(0, 10)}::date`;

    const [totalRows, rows, summaryRows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: bigint }]>(Prisma.sql`
        SELECT COUNT(*)::bigint as count FROM (
          SELECT c.id
          FROM customers c
          JOIN invoice_header ih ON ih.customer_id = c.id AND ih.shop_id = ANY(${shopArray}) AND ih.status::text NOT IN ('DRAFT', 'VOID')
          WHERE c.is_active = true
          ${filters.customer_name ? Prisma.sql`AND c.customer_name ILIKE ${'%' + filters.customer_name + '%'}` : Prisma.empty}
          GROUP BY c.id
          HAVING SUM(ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0
          ${filters.show_overdue_only ? Prisma.sql`AND SUM(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) > 0` : Prisma.empty}
        ) x
      `),
      this.prisma.$queryRaw<
        Array<{
          customer_id: string;
          customer_name: string;
          last_transaction_date: Date | null;
          current_0_30: Prisma.Decimal;
          watch_31_60: Prisma.Decimal;
          high_risk_61_90: Prisma.Decimal;
          critical_90plus: Prisma.Decimal;
          total_outstanding: Prisma.Decimal;
          overdue_amount: Prisma.Decimal;
          overdue_invoice_count: number;
          oldest_overdue_days: number;
          avg_payment_days: number;
        }>
      >(Prisma.sql`
        WITH customer_invoices AS (
          SELECT
            c.id as customer_id,
            c.customer_name,
            MAX(ih.invoice_date) as last_transaction_date,
            SUM(CASE WHEN (${asOf} - ih.invoice_date) <= 30 THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as current_0_30,
            SUM(CASE WHEN (${asOf} - ih.invoice_date) BETWEEN 31 AND 60 THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as watch_31_60,
            SUM(CASE WHEN (${asOf} - ih.invoice_date) BETWEEN 61 AND 90 THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as high_risk_61_90,
            SUM(CASE WHEN (${asOf} - ih.invoice_date) > 90 THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as critical_90plus,
            SUM(ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) as total_outstanding,
            SUM(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as overdue_amount,
            COUNT(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} AND (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0 THEN 1 END)::int as overdue_invoice_count,
            COALESCE(MAX(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} AND (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0 THEN ${asOf} - ih.due_date END), 0)::int as oldest_overdue_days,
            COALESCE(AVG((${asOf} - ih.invoice_date)), 0)::int as avg_payment_days
          FROM customers c
          JOIN invoice_header ih ON ih.customer_id = c.id AND ih.shop_id = ANY(${shopArray}) AND ih.status::text NOT IN ('DRAFT', 'VOID')
          WHERE c.is_active = true
          ${filters.customer_name ? Prisma.sql`AND c.customer_name ILIKE ${'%' + filters.customer_name + '%'}` : Prisma.empty}
          GROUP BY c.id, c.customer_name
          HAVING SUM(ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0
        )
        SELECT *
        FROM customer_invoices
        ${filters.show_overdue_only ? Prisma.sql`WHERE overdue_amount > 0` : Prisma.empty}
        ORDER BY ${
          sortBy === 'riskScore'
            ? Prisma.sql`(CASE WHEN overdue_amount::numeric / NULLIF(total_outstanding::numeric, 0) > 0.5 THEN 1 WHEN overdue_amount > 0 THEN 2 ELSE 3 END) ASC, overdue_amount DESC`
            : sortBy === 'overdueAmount'
              ? Prisma.sql`overdue_amount DESC`
              : Prisma.sql`total_outstanding DESC`
        },
        -- Customers tied on the sort value keep a fixed order, so a page boundary never splits or repeats them.
        customer_name ASC, customer_id ASC
        OFFSET ${(page - 1) * limit}
        LIMIT ${limit}
      `),
      this.prisma.$queryRaw<
        Array<{
          total_customers: number;
          total_outstanding: string;
          total_overdue: string;
          overdue_customers: number;
          overdue_invoices: number;
          oldest_overdue_days: number;
          avg_collection_days: number;
        }>
      >(Prisma.sql`
        WITH customer_invoices AS (
          SELECT
            c.id as customer_id,
            SUM(ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) as total_outstanding,
            SUM(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} THEN (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) ELSE 0 END) as overdue_amount,
            COUNT(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} AND (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0 THEN 1 END)::int as overdue_invoice_count,
            COALESCE(MAX(CASE WHEN ih.due_date IS NOT NULL AND ih.due_date < ${asOf} AND (ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0 THEN ${asOf} - ih.due_date END), 0)::int as oldest_overdue_days,
            COALESCE(AVG((${asOf} - ih.invoice_date)), 0)::int as avg_payment_days
          FROM customers c
          JOIN invoice_header ih ON ih.customer_id = c.id AND ih.shop_id = ANY(${shopArray}) AND ih.status::text NOT IN ('DRAFT', 'VOID')
          WHERE c.is_active = true
          ${filters.customer_name ? Prisma.sql`AND c.customer_name ILIKE ${'%' + filters.customer_name + '%'}` : Prisma.empty}
          GROUP BY c.id
          HAVING SUM(ih.total_value - COALESCE(ih.paid_value, 0) - COALESCE(ih.credited_value, 0)) > 0
        )
        -- The cards describe the same customers as the list: the name and "overdue only" filters apply here too.
        SELECT
          COUNT(*)::int as total_customers,
          SUM(total_outstanding)::text as total_outstanding,
          SUM(overdue_amount)::text as total_overdue,
          COUNT(CASE WHEN overdue_amount > 0 THEN 1 END)::int as overdue_customers,
          COALESCE(SUM(overdue_invoice_count), 0)::int as overdue_invoices,
          COALESCE(MAX(oldest_overdue_days), 0)::int as oldest_overdue_days,
          AVG(avg_payment_days)::int as avg_collection_days
        FROM customer_invoices
        ${filters.show_overdue_only ? Prisma.sql`WHERE overdue_amount > 0` : Prisma.empty}
      `),
    ]);

    const totalCount = Number(totalRows[0]?.count ?? 0);
    const summary = summaryRows[0] ?? {
      total_customers: 0,
      total_outstanding: '0',
      total_overdue: '0',
      overdue_customers: 0,
      overdue_invoices: 0,
      oldest_overdue_days: 0,
      avg_collection_days: 0,
    };

    return {
      summary: {
        totalCustomers: summary.total_customers,
        totalOutstanding: Number(summary.total_outstanding ?? 0),
        totalOverdue: Number(summary.total_overdue ?? 0),
        overdueCustomers: summary.overdue_customers,
        /** Open invoices past their due date, over all the customers the cards describe. */
        overdueInvoiceCount: summary.overdue_invoices,
        /** Days past due of the oldest of them (0 when none is overdue). */
        oldestOverdueDays: summary.oldest_overdue_days,
        avgCollectionDays: summary.avg_collection_days,
      },
      items: rows.map((r) => {
        const total = Number(r.total_outstanding ?? 0);
        const overdue = Number(r.overdue_amount ?? 0);
        const collectionRate = total > 0 ? ((total - overdue) / total) * 100 : 100;

        let riskScore: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'GREEN';
        if (overdue / total > 0.5 && total > 100000) {
          riskScore = 'CRITICAL';
        } else if (overdue > 0) {
          riskScore = 'HIGH';
        } else if (Number(r.avg_payment_days ?? 0) > 45) {
          riskScore = 'MEDIUM';
        } else {
          riskScore = 'GREEN';
        }

        const actions =
          riskScore === 'CRITICAL'
            ? ['Call customer immediately', 'Escalate to management', 'Consider stopping credit']
            : riskScore === 'HIGH'
              ? ['Send payment reminder', 'Schedule follow-up call', 'Review credit terms']
              : riskScore === 'MEDIUM'
                ? ['Send reminder email', 'Monitor next payment']
                : ['Continue normal terms'];

        return {
          customerId: r.customer_id,
          customerName: r.customer_name,
          lastTransactionDate: r.last_transaction_date?.toISOString() ?? null,
          agingBuckets: {
            current_0_30: Number(r.current_0_30 ?? 0),
            watch_31_60: Number(r.watch_31_60 ?? 0),
            highRisk_61_90: Number(r.high_risk_61_90 ?? 0),
            critical_90plus: Number(r.critical_90plus ?? 0),
          },
          totalOutstanding: total,
          overdueAmount: overdue,
          overdueInvoiceCount: r.overdue_invoice_count,
          /** Days past due of the customer's oldest open overdue invoice (0 when none is overdue). */
          oldestOverdueDays: r.oldest_overdue_days,
          collectionPercentage: Math.round(collectionRate * 10) / 10,
          avgPaymentDays: r.avg_payment_days,
          riskScore,
          actions,
        };
      }),
      pagination: { page, limit, totalCount },
    };
  }

  async productProfitability(
    user: RequestUser,
    filters: {
      shop_id?: string;
      date_from?: string;
      date_to?: string;
      category?: string;
      show_loss_only?: boolean;
      sort_by?: 'profit' | 'margin' | 'revenue';
      page?: number;
      limit?: number;
    },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);
    const shopArray = Prisma.sql`ARRAY[${Prisma.join(
      shopIds.map((id) => Prisma.sql`${id}::uuid`),
    )}]::uuid[]`;

    // The company's calendar, like the other dated reports: "now" in UTC left out sales dated today in India from
    // 18:30 to 24:00 UTC, and an unreadable date reached SQL as Invalid Date.
    const { from: dateFrom, to: dateTo } = await this.resolveDateRange(user, filters.date_from, filters.date_to);

    const page = Math.max(filters.page ?? 1, 1);
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const sortBy = filters.sort_by ?? 'profit';

    const [totalRows, rows, summaryRows] = await Promise.all([
      this.prisma.$queryRaw<[{ count: bigint }]>(Prisma.sql`
        SELECT COUNT(*)::bigint as count FROM (
          SELECT p.id
          FROM products p
          JOIN sales_order_items soi ON soi.product_id = p.id
          JOIN sales_order_header soh ON soh.id = soi.so_header_id AND soh.order_date >= ${dateFrom} AND soh.order_date <= ${dateTo} AND soh.shop_id = ANY(${shopArray}) AND soh.status::text NOT IN ('CANCELLED', 'DRAFT')
          WHERE p.is_active = true
          ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
          GROUP BY p.id
          HAVING SUM(COALESCE(soi.quantity, 0)) > 0
        ) x
      `),
      this.prisma.$queryRaw<
        Array<{
          product_id: string;
          product_code: string;
          description: string;
          category: string;
          units_sold: number;
          revenue: Prisma.Decimal;
          avg_cost_per_unit: Prisma.Decimal;
          cogs: Prisma.Decimal;
          profit: Prisma.Decimal;
          margin_percentage: number;
          avg_selling_price: Prisma.Decimal;
        }>
      >(Prisma.sql`
        SELECT
          p.id as product_id,
          p.product_code,
          p.description,
          p.category,
          COALESCE(SUM(soi.quantity), 0)::int as units_sold,
          SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0))::numeric as revenue,
          COALESCE(ss.avg_cost, p.purchase_price, 0)::numeric as avg_cost_per_unit,
          (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0))::numeric as cogs,
          (SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) - (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0)))::numeric as profit,
          CASE
            WHEN SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) = 0 THEN 0
            ELSE ((SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) - (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0))) / SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) * 100)::int
          END as margin_percentage,
          CASE
            WHEN SUM(soi.quantity) = 0 THEN 0
            ELSE (SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) / SUM(soi.quantity))::numeric
          END as avg_selling_price
        FROM products p
        JOIN sales_order_items soi ON soi.product_id = p.id
        JOIN sales_order_header soh ON soh.id = soi.so_header_id AND soh.order_date >= ${dateFrom} AND soh.order_date <= ${dateTo} AND soh.shop_id = ANY(${shopArray}) AND soh.status::text NOT IN ('CANCELLED', 'DRAFT')
        LEFT JOIN (SELECT product_id, AVG(avg_cost) AS avg_cost FROM stock_summary WHERE shop_id = ANY(${shopArray}) GROUP BY product_id) ss ON ss.product_id = p.id
        WHERE p.is_active = true
        ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
        GROUP BY p.id, p.product_code, p.description, p.category, ss.avg_cost, p.purchase_price
        HAVING SUM(COALESCE(soi.quantity, 0)) > 0
        ${filters.show_loss_only ? Prisma.sql`AND (SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) - (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0))) < 0` : Prisma.empty}
        ORDER BY ${
          sortBy === 'margin'
            ? Prisma.sql`margin_percentage DESC`
            : sortBy === 'revenue'
              ? Prisma.sql`revenue DESC`
              : Prisma.sql`profit DESC`
        },
        -- Products tied on the sort value keep a fixed order, so a page boundary never splits or repeats them.
        p.product_code ASC, p.id ASC
        OFFSET ${(page - 1) * limit}
        LIMIT ${limit}
      `),
      this.prisma.$queryRaw<
        Array<{
          total_revenue: string | null;
          total_cogs: string | null;
          total_profit: string | null;
          avg_margin: number | null;
          loss_making_products: number;
          unprofitable_value: string | null;
        }>
      >(Prisma.sql`
        SELECT
          COALESCE(SUM(revenue), 0)::text as total_revenue,
          COALESCE(SUM(cogs), 0)::text as total_cogs,
          COALESCE(SUM(profit), 0)::text as total_profit,
          CASE WHEN COALESCE(SUM(revenue), 0) = 0 THEN 0 ELSE (SUM(profit) / SUM(revenue) * 100)::int END as avg_margin,
          COUNT(CASE WHEN profit < 0 THEN 1 END)::int as loss_making_products,
          COALESCE(SUM(CASE WHEN profit < 0 THEN ABS(profit) ELSE 0 END), 0)::text as unprofitable_value
        FROM (
          SELECT
            SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) as revenue,
            (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0)) as cogs,
            (SUM(soi.line_value - COALESCE(soi.tax_amount,0) + COALESCE(soi.discount_amount,0)) - (SUM(soi.quantity) * COALESCE(ss.avg_cost, p.purchase_price, 0))) as profit
          FROM products p
          JOIN sales_order_items soi ON soi.product_id = p.id
          JOIN sales_order_header soh ON soh.id = soi.so_header_id AND soh.order_date >= ${dateFrom} AND soh.order_date <= ${dateTo} AND soh.shop_id = ANY(${shopArray}) AND soh.status::text NOT IN ('CANCELLED', 'DRAFT')
          LEFT JOIN (SELECT product_id, AVG(avg_cost) AS avg_cost FROM stock_summary WHERE shop_id = ANY(${shopArray}) GROUP BY product_id) ss ON ss.product_id = p.id
          WHERE p.is_active = true
          ${filters.category ? Prisma.sql`AND p.category = ${filters.category}` : Prisma.empty}
          GROUP BY p.id, ss.avg_cost, p.purchase_price
          HAVING SUM(COALESCE(soi.quantity, 0)) > 0
        ) per_product
      `),
    ]);

    const totalCount = Number(totalRows[0]?.count ?? 0);
    const summary = summaryRows[0] ?? {
      total_revenue: '0',
      total_cogs: '0',
      total_profit: '0',
      avg_margin: 0,
      loss_making_products: 0,
      unprofitable_value: '0',
    };

    return {
      summary: {
        totalRevenue: Number(summary.total_revenue ?? 0),
        totalCogs: Number(summary.total_cogs ?? 0),
        totalProfit: Number(summary.total_profit ?? 0),
        avgMargin: Number(summary.avg_margin ?? 0),
        lossMakingProducts: summary.loss_making_products,
        unprofitableValue: Number(summary.unprofitable_value ?? 0),
      },
      items: rows.map((r) => {
        const revenue = Number(r.revenue ?? 0);
        const cogs = Number(r.cogs ?? 0);
        const profit = Number(r.profit ?? 0);
        const margin = r.margin_percentage;

        let rank: number;
        let recommendation: 'STOP_SELLING' | 'REDUCE_DISCOUNT' | 'MONITOR' | 'PROMOTE';

        if (margin < 0) {
          rank = 1;
          recommendation = 'STOP_SELLING';
        } else if (margin < 15) {
          rank = 2;
          recommendation = 'REDUCE_DISCOUNT';
        } else if (margin < 25) {
          rank = 3;
          recommendation = 'MONITOR';
        } else {
          rank = 4;
          recommendation = 'PROMOTE';
        }

        return {
          productId: r.product_id,
          productCode: r.product_code,
          name: r.description,
          category: r.category,
          unitsSold: r.units_sold,
          revenue,
          cogs,
          profit,
          marginPercentage: margin,
          avgSellingPrice: Number(r.avg_selling_price ?? 0),
          avgCostPrice: Number(r.avg_cost_per_unit ?? 0),
          profitRank: rank,
          recommendation,
        };
      }),
      pagination: { page, limit, totalCount },
    };
  }

  async actionCenter(
    user: RequestUser,
    filters: {
      shop_id?: string;
    },
  ) {
    await this.assertReportsAllowed(user);
    const shopIds = await this.resolveShopIds(user, filters.shop_id);

    const actions: Array<{
      id: string;
      priority: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      category: 'cash-flow' | 'procurement' | 'inventory' | 'pricing' | 'opportunity';
      title: string;
      description: string;
      details: Record<string, any>;
      suggestedAction: string;
      estimatedImpact: string;
      reportSource: string;
    }> = [];

    // 1. Dead Stock Actions
    const deadStockData = await this.deadStock(user, {
      shop_id: filters.shop_id,
      days_unsold: 180,
      limit: 5,
    });

    deadStockData.items
      .filter((item) => item.daysUnsold >= 180 && item.stockValue > 500000)
      .forEach((item) => {
        actions.push({
          id: `dead-${item.productId}`,
          priority: 'CRITICAL',
          category: 'inventory',
          title: `Stop ordering ${item.productCode}`,
          description: `₹${(item.stockValue / 100000).toFixed(1)}L stuck for ${item.daysUnsold} days`,
          details: {
            productCode: item.productCode,
            stockValue: item.stockValue,
            daysUnsold: item.daysUnsold,
          },
          suggestedAction: 'Liquidate through discount or clearance sale',
          estimatedImpact: `Frees up ₹${(item.stockValue / 100000).toFixed(1)}L for other inventory`,
          reportSource: 'dead-stock',
        });
      });

    // 2. Reorder Actions
    const reorderData = shopIds[0]
      ? await this.reorderIntelligence(user, { shop_id: shopIds[0], sort_by: 'urgency', limit: 5 })
      : { items: [] as Awaited<ReturnType<ReportsService['reorderIntelligence']>>['items'] };

    reorderData.items
      .filter((item) => item.urgency === 'HIGH')
      .forEach((item) => {
        actions.push({
          id: `reorder-${item.productId}`,
          priority: 'CRITICAL',
          category: 'procurement',
          title: `Order ${item.productCode} immediately`,
          description: `Stock ends in ${item.daysRemaining} days, need ${item.suggestedOrderQty} units`,
          details: {
            productCode: item.productCode,
            currentStock: item.currentStock,
            daysRemaining: item.daysRemaining,
            suggestedOrderQty: item.suggestedOrderQty,
            avgSalesPerDay: item.avgSalesPerDay,
          },
          suggestedAction: `Place PO for ${item.suggestedOrderQty} units`,
          estimatedImpact: 'Prevents stockout, maintains revenue stream',
          reportSource: 'reorder-intelligence',
        });
      });

    // 3. Customer Aging Actions
    const agingData = await this.customerAging(user, {
      shop_id: filters.shop_id,
      show_overdue_only: true,
      sort_by: 'riskScore',
      limit: 5,
    });

    agingData.items
      .filter((item) => item.riskScore === 'CRITICAL' || (item.riskScore === 'HIGH' && item.overdueAmount > 1000000))
      .forEach((item) => {
        actions.push({
          id: `aging-${item.customerId}`,
          priority: item.riskScore === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          category: 'cash-flow',
          title: `Collect ₹${(item.overdueAmount / 100000).toFixed(1)}L from ${item.customerName}`,
          description: `${item.overdueInvoiceCount} invoice(s) overdue, the oldest by ${item.oldestOverdueDays} days`,
          details: {
            customerId: item.customerId,
            customerName: item.customerName,
            overdueAmount: item.overdueAmount,
            overdueInvoiceCount: item.overdueInvoiceCount,
            oldestOverdueDays: item.oldestOverdueDays,
            riskScore: item.riskScore,
          },
          suggestedAction: item.riskScore === 'CRITICAL' ? 'Call customer immediately, escalate to management' : 'Send payment reminder',
          estimatedImpact: `Improves cash position by ₹${(item.overdueAmount / 100000).toFixed(1)}L`,
          reportSource: 'customer-aging',
        });
      });

    // 4. Product Profitability Actions
    const profitData = await this.productProfitability(user, {
      shop_id: filters.shop_id,
      show_loss_only: true,
      limit: 5,
    });

    profitData.items
      .filter((item) => item.marginPercentage < 0)
      .forEach((item) => {
        actions.push({
          id: `profit-${item.productId}`,
          priority: 'HIGH',
          category: 'pricing',
          title: `${item.productCode}: Selling at loss (${item.marginPercentage}%)`,
          description: `Losing ₹${Math.abs(item.profit / 100000).toFixed(2)}L on ${item.unitsSold} units sold`,
          details: {
            productCode: item.productCode,
            marginPercentage: item.marginPercentage,
            profit: item.profit,
            unitsSold: item.unitsSold,
            avgSellingPrice: item.avgSellingPrice,
            avgCostPrice: item.avgCostPrice,
          },
          suggestedAction: `Increase price from ₹${item.avgSellingPrice.toFixed(0)} to ₹${(item.avgCostPrice * 1.15).toFixed(0)} or stop selling`,
          estimatedImpact: `Stop ₹${Math.abs(item.profit / 100000).toFixed(2)}L monthly loss`,
          reportSource: 'product-profitability',
        });
      });

    // Sort by priority and impact
    const priorityOrder = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
    actions.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

    // Take top 10 actions
    const topActions = actions.slice(0, 10);

    const actionsSummary = topActions.reduce(
      (acc, a) => {
        if (a.priority === 'CRITICAL') acc.critical++;
        else if (a.priority === 'HIGH') acc.high++;
        else if (a.priority === 'MEDIUM') acc.medium++;
        return acc;
      },
      { critical: 0, high: 0, medium: 0 },
    );

    return {
      generatedAt: new Date().toISOString(),
      actionsSummary,
      actions: topActions,
    };
  }
}
