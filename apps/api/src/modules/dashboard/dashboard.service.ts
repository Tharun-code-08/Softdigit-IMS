import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  ApprovalStatus,
  DocumentStatus,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, isShopScopedRole, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { baseCurrencyFor } from '../../common/utils/base-currency';
import { EFFECTIVE_CURRENT_STOCK_SQL } from '../stock/effective-current-stock';
import { participantWhere } from '../approvals/services/approval.service';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Longest sales/purchases period the dashboard aggregates in one request. */
const MAX_PERIOD_DAYS = 366;

/**
 * The sales/purchases period as calendar dates (YYYY-MM-DD). The client sends
 * its own local dates; with none given it is today (UTC). Invalid or reversed
 * dates are rejected rather than silently replaced, so a KPI never shows a
 * different period than the one asked for.
 */
export function dashboardPeriod(dateFrom?: string, dateTo?: string, now = new Date()): { from: string; to: string } {
  const valid = (value: string) =>
    ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  for (const value of [dateFrom, dateTo]) {
    if (value && !valid(value)) throw new BadRequestException('date_from and date_to must be valid YYYY-MM-DD dates');
  }
  const to = dateTo || dateFrom || now.toISOString().slice(0, 10);
  const from = dateFrom || to;
  if (from > to) throw new BadRequestException('date_from must be on or before date_to');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (days > MAX_PERIOD_DAYS) throw new BadRequestException(`The dashboard period can span at most ${MAX_PERIOD_DAYS} days`);
  return { from, to };
}

export type DashboardSummaryPayload = {
  totalProducts: number;
  totalStockValue: number;
  lowStockCount: number;
  lowStockCriticalCount: number;
  lowStockWarningCount: number;
  /** Active product-plant assignments with no stock on hand (zero or below). */
  outOfStockCount: number;
  /** The tenant's accounting currency; period totals are converted into it at each document's rate. */
  baseCurrency: string;
  /**
   * Sales and purchases for the requested period. Sales are billed invoices
   * (not draft, void or opening balances) and returns are issued/applied credit
   * notes, as in the daily sales report; purchases are confirmed purchase orders
   * by PO date, as in the store comparison report's purchasing figure.
   */
  period: {
    from: string;
    to: string;
    salesTotal: number;
    salesCount: number;
    salesReturns: number;
    purchasesTotal: number;
    purchasesCount: number;
  };
  recentTransactions: number;
  recentStockMovements: Array<{
    id: string;
    date: string;
    type: string;
    reference: string;
    productCode: string;
    description: string;
    shopName: string;
    inQty: number;
    outQty: number;
  }>;
  recentSales: Array<{
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    customer: string;
    totalValue: number;
    currency: string;
    status: string;
  }>;
  monthlyMovement: { month: string; receipts: number; issues: number }[];
  categoryBreakdown: { category: string; count: number }[];
  recentGoodsReceipts: Array<{
    id: string;
    grNumber: string;
    grDate: string;
    supplier: string;
    totalValue: number;
    status: string;
  }>;
  recentGoodsIssues: Array<{
    id: string;
    giNumber: string;
    giDate: string;
    issueReason: string;
    status: string;
  }>;
  lowStockProducts: Array<{
    id: string;
    shopId: string;
    productCode: string;
    description: string;
    category: string;
    currentStock: number;
    minStockLevel: number;
  }>;
  topProducts: Array<{
    id: string;
    productCode: string;
    description: string;
    category: string;
    currentStock: number;
    unitCost: number;
    stockValue: number;
  }>;
  kpiContext: {
    productsAddedThisMonth: number;
    stockValueAvgPerProduct: number;
    transactionsPriorPeriod: number;
    pendingPurchaseOrders: number;
    pendingSalesOrders: number;
    totalWarehouses: number;
    pendingGoodsReceipts: number;
    pendingRFQ: number;
    pendingQuotations: number;
  };
};

type MonthlyRow = { month: Date; receipts: bigint; issues: bigint };

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(
    user: RequestUser,
    shop_id?: string,
    range: { date_from?: string; date_to?: string } = {},
  ): Promise<DashboardSummaryPayload> {
    const period = dashboardPeriod(range.date_from, range.date_to);
    const shopIds = await this.resolveDashboardShopIds(user, shop_id);
    const shopFilter = shopIds.length === 1 ? shopIds[0] : { in: shopIds };

    // The product master is now plant-agnostic; scope means products with at
    // least one assignment to the selected plant(s).
    const productWhere: Prisma.ProductWhereInput = {
      isActive: true,
      plants: {
        some:
          typeof shopFilter === 'string'
            ? { shopId: shopFilter }
            : { shopId: shopFilter },
      },
    };

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const sixtyDaysAgo = new Date();
    sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

    // SQL buckets use month-start dates. Local midnight can become the prior
    // date in UTC, and mutating a 31st can overflow the target month.
    const now = new Date();
    const sixMonthsAgoStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [
      totalProducts,
      categoryGroups,
      stockValueAndLow,
      lowStockProducts,
      recentGrHeaders,
      recentGiHeaders,
      gr30,
      gi30,
      grPrior30,
      giPrior30,
      monthlyRows,
      topProducts,
      productsAddedThisMonth,
      pendingPurchaseOrders,
      pendingSalesOrders,
      totalWarehouses,
      pendingGoodsReceipts,
      pendingRFQ,
      pendingQuotations,
      periodTotals,
      recentLedgerRows,
      recentInvoiceRows,
      baseCurrency,
    ] = await Promise.all([
      this.prisma.product.count({ where: productWhere }),
      this.prisma.product.groupBy({
        by: ['category'],
        where: productWhere,
        _count: { _all: true },
      }),
      this.aggregateStockValueAndLowCount(shopIds),
      this.fetchLowStockProducts(shopIds, 10),
      this.prisma.goodsReceiptHeader.findMany({
        where: { shopId: shopFilter },
        orderBy: { grDate: 'desc' },
        take: 5,
        select: {
          id: true,
          grNumber: true,
          grDate: true,
          supplierName: true,
          status: true,
          totalValue: true,
          items: { select: { lineValue: true } },
        },
      }),
      this.prisma.goodsIssueHeader.findMany({
        where: { shopId: shopFilter },
        orderBy: { giDate: 'desc' },
        take: 5,
        select: {
          id: true,
          giNumber: true,
          giDate: true,
          issueReason: true,
          status: true,
        },
      }),
      this.prisma.goodsReceiptHeader.count({
        where: {
          status: DocumentStatus.POSTED,
          grDate: { gte: thirtyDaysAgo },
          shopId: shopFilter,
        },
      }),
      this.prisma.goodsIssueHeader.count({
        where: {
          status: DocumentStatus.POSTED,
          giDate: { gte: thirtyDaysAgo },
          shopId: shopFilter,
        },
      }),
      this.prisma.goodsReceiptHeader.count({
        where: {
          status: DocumentStatus.POSTED,
          grDate: { gte: sixtyDaysAgo, lt: thirtyDaysAgo },
          shopId: shopFilter,
        },
      }),
      this.prisma.goodsIssueHeader.count({
        where: {
          status: DocumentStatus.POSTED,
          giDate: { gte: sixtyDaysAgo, lt: thirtyDaysAgo },
          shopId: shopFilter,
        },
      }),
      this.fetchMonthlyMovement(shopIds, sixMonthsAgoStart),
      this.fetchTopProducts(shopIds, 10),
      this.prisma.product.count({
        where: {
          ...productWhere,
          createdAt: { gte: monthStart },
        },
      }),
      // Confirmed POs not yet fully received (net of posted supplier returns), the
      // same lifecycle the purchase order list uses. A confirmed PO stays CONFIRMED
      // after its last receipt, so counting the status alone overstated this.
      this.countPendingPurchaseOrders(shopIds),
      this.prisma.salesOrderHeader.count({
        where: {
          status: SalesOrderStatus.CONFIRMED,
          shopId: shopFilter,
        },
      }),
      this.prisma.storageLocation.count({
        where: {
          shopId: shopFilter,
          isActive: true,
        },
      }),
      this.prisma.goodsReceiptHeader.count({
        where: {
          shopId: shopFilter,
          status: DocumentStatus.DRAFT,
        },
      }),
      this.prisma.rfqHeader.count({
        where: {
          shopId: shopFilter,
          status: 'DRAFT',
        },
      }),
      this.prisma.supplierQuotationHeader.count({
        where: {
          shopId: shopFilter,
          status: DocumentStatus.DRAFT,
        },
      }),
      this.fetchPeriodTotals(shopIds, period.from, period.to),
      this.prisma.stockLedger.findMany({
        where: { shopId: shopFilter },
        orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
        take: 8,
        select: {
          id: true,
          transactionType: true,
          transactionRef: true,
          transactionDate: true,
          inQty: true,
          outQty: true,
          product: { select: { productCode: true, description: true } },
          shop: { select: { shopName: true } },
        },
      }),
      this.prisma.invoiceHeader.findMany({
        where: {
          shopId: shopFilter,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] },
          isOpening: false,
        },
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
        take: 5,
        select: {
          id: true,
          invoiceNumber: true,
          invoiceDate: true,
          totalValue: true,
          currency: true,
          status: true,
          customer: { select: { customerName: true } },
        },
      }),
      baseCurrencyFor(this.prisma, user.companyId),
    ]);

    const monthlyMovement = this.formatMonthlyMovement(monthlyRows, sixMonthsAgoStart);
    const categoryBreakdown = categoryGroups.map((g) => ({
      category: g.category?.trim() ? g.category : 'Uncategorized',
      count: g._count._all,
    }));

    const recentGoodsReceipts = recentGrHeaders.map((gr) => ({
      id: gr.id,
      grNumber: gr.grNumber,
      grDate: gr.grDate.toISOString(),
      supplier: gr.supplierName,
      totalValue: gr.totalValue
        ? Number(gr.totalValue)
        : gr.items.reduce((sum, line) => sum + Number(line.lineValue), 0),
      status: gr.status,
    }));

    const recentGoodsIssues = recentGiHeaders.map((gi) => ({
      id: gi.id,
      giNumber: gi.giNumber,
      giDate: gi.giDate.toISOString(),
      issueReason: gi.issueReason,
      status: gi.status,
    }));

    const stockValueAvgPerProduct =
      totalProducts > 0
        ? Math.round((stockValueAndLow.totalStockValue / totalProducts) * 100) / 100
        : 0;

    const recentStockMovements = (recentLedgerRows ?? []).map((row) => ({
      id: row.id,
      date: row.transactionDate.toISOString(),
      type: row.transactionType,
      reference: row.transactionRef,
      productCode: row.product?.productCode ?? '',
      description: row.product?.description ?? '',
      shopName: row.shop?.shopName ?? '',
      inQty: Number(row.inQty),
      outQty: Number(row.outQty),
    }));

    const recentSales = (recentInvoiceRows ?? []).map((invoice) => ({
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate.toISOString(),
      customer: invoice.customer?.customerName ?? '',
      totalValue: Number(invoice.totalValue),
      currency: invoice.currency,
      status: invoice.status,
    }));

    return {
      totalProducts,
      totalStockValue: stockValueAndLow.totalStockValue,
      lowStockCount: stockValueAndLow.lowStockCount,
      lowStockCriticalCount: stockValueAndLow.lowStockCriticalCount,
      lowStockWarningCount: stockValueAndLow.lowStockWarningCount,
      outOfStockCount: stockValueAndLow.outOfStockCount,
      baseCurrency,
      period: { from: period.from, to: period.to, ...periodTotals },
      recentTransactions: gr30 + gi30,
      recentStockMovements,
      recentSales,
      monthlyMovement,
      categoryBreakdown,
      recentGoodsReceipts,
      recentGoodsIssues,
      lowStockProducts,
      topProducts,
      kpiContext: {
        productsAddedThisMonth,
        stockValueAvgPerProduct,
        transactionsPriorPeriod: grPrior30 + giPrior30,
        pendingPurchaseOrders,
        pendingSalesOrders,
        totalWarehouses,
        pendingGoodsReceipts,
        pendingRFQ,
        pendingQuotations,
      },
    };
  }

  /**
   * Month 1: Executive Dashboard
   * 4 cards: Financial, Inventory, Attention, Recommendations
   * Target: 30 seconds to understand and act
   */
  async executive(user: RequestUser, shop_id?: string) {
    const shopIds = await this.resolveDashboardShopIds(user, shop_id);

    // Parallel queries for the 4 cards
    const [
      financial,
      inventory,
      attention,
    ] = await Promise.all([
      this.fetchFinancialCard(shopIds, holdsPermission(user.permissions ?? [], 'supplier_payment:read') && holdsPermission(user.permissions ?? [], 'customer_payment:read')),
      this.fetchInventoryCard(shopIds),
      this.fetchAttentionCard(shopIds, user.companyId, isShopScopedRole(user.role) ? user.id : undefined),
    ]);

    return {
      financial,
      inventory,
      attention,
      recommendations: [], // Month 1: empty. Month 5+: filled with intelligence.
    };
  }

  private dashboardPeriods() {
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { today, monthStart };
  }

  /**
   * Revenue is billed invoice value; profit is sales value less average cost. Cash available is customer payments
   * less supplier payments, so it is null unless the user may read both (ASVS V8.2.1).
   */
  private async fetchFinancialCard(shopIds: string[], readsPayments: boolean) {
    const { today, monthStart } = this.dashboardPeriods();
    const billed = [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.PAID];
    const [todayAgg, monthAgg, profitRows, receiptsAgg, supplierPaidAgg, entryAgg] = await Promise.all([
      this.prisma.invoiceHeader.aggregate({
        _sum: { totalValue: true },
        where: { shopId: { in: shopIds }, status: { in: billed }, invoiceDate: { gte: today } },
      }),
      this.prisma.invoiceHeader.aggregate({
        _sum: { totalValue: true },
        where: { shopId: { in: shopIds }, status: { in: billed }, invoiceDate: { gte: monthStart } },
      }),
      this.prisma.$queryRaw<Array<{ profit: string | null }>>(Prisma.sql`
        SELECT COALESCE(SUM(
          soi.quantity * soi.unit_price
          - soi.quantity * COALESCE(NULLIF(ss.avg_cost, 0), p.purchase_price, 0)
        ), 0)::text AS profit
        FROM sales_order_items soi
        JOIN sales_order_header soh ON soh.id = soi.so_header_id
        JOIN products p ON p.id = soi.product_id
        LEFT JOIN stock_summary ss ON ss.shop_id = soh.shop_id AND ss.product_id = soi.product_id
        WHERE soh.shop_id = ANY(${shopIds}::uuid[])
          AND soh.order_date >= ${monthStart}
          AND soh.status::text NOT IN ('CANCELLED', 'DRAFT')
      `),
      // Rows written by payment-entry allocations are counted through their entries (whole amounts, advances included).
      readsPayments ? this.prisma.paymentReceipt.aggregate({ _sum: { amount: true }, where: { shopId: { in: shopIds }, paymentEntryId: null } }) : null,
      readsPayments
        ? this.prisma.supplierPayment.aggregate({ _sum: { amount: true }, where: { shopId: { in: shopIds }, reversedAt: null, paymentEntryId: null } })
        : null,
      this.prisma.paymentEntry.groupBy({ by: ['paymentType'], _sum: { amount: true, tdsAmount: true }, where: { shopId: { in: shopIds }, status: 'SUBMITTED' } }),
    ]);
    // Money that moved: TDS deducted on an advance goes to the government later, not to the supplier now.
    const entryTotal = (type: 'RECEIVE' | 'PAY') => {
      const sums = entryAgg.find((g) => g.paymentType === type)?._sum;
      return Number(sums?.amount ?? 0) - Number(sums?.tdsAmount ?? 0);
    };
    const received = receiptsAgg ? Number(receiptsAgg._sum.amount ?? 0) + entryTotal('RECEIVE') : null;
    const paidOut = supplierPaidAgg ? Number(supplierPaidAgg._sum.amount ?? 0) + entryTotal('PAY') : null;
    return {
      revenueToday: Math.round(Number(todayAgg._sum.totalValue ?? 0)),
      revenueThisMonth: Math.round(Number(monthAgg._sum.totalValue ?? 0)),
      netProfitMonth: Math.round(Number(profitRows[0]?.profit ?? 0)),
      // Money collected from customers less money paid to suppliers.
      cashAvailable: received === null || paidOut === null ? null : Math.round(received - paidOut),
    };
  }

  /** Dead stock: on-hand value of products with no outward movement in 90 days. */
  private async fetchInventoryCard(shopIds: string[]) {
    const stockQty = Prisma.raw(`(${EFFECTIVE_CURRENT_STOCK_SQL})`);
    const since90 = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [stockData, deadRows, outflowRows] = await Promise.all([
      this.aggregateStockValueAndLowCount(shopIds),
      this.prisma.$queryRaw<Array<{ dead_value: string | null }>>(Prisma.sql`
        SELECT COALESCE(SUM(
          ${stockQty} * COALESCE(NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)
        ), 0)::text AS dead_value
        FROM product_plants pp
        JOIN products p ON p.id = pp.product_id AND p.is_active = true
        LEFT JOIN stock_summary s ON s.shop_id = pp.shop_id AND s.product_id = pp.product_id
        WHERE pp.is_active = true
          AND pp.shop_id = ANY(${shopIds}::uuid[])
          AND ${stockQty} > 0
          AND NOT EXISTS (
            SELECT 1 FROM stock_ledger sl
            WHERE sl.shop_id = pp.shop_id
              AND sl.product_id = pp.product_id
              AND sl.out_qty > 0
              AND sl.transaction_date >= ${since90}
          )
      `),
      this.prisma.$queryRaw<Array<{ out_value: string | null }>>(Prisma.sql`
        SELECT COALESCE(SUM(
          sl.out_qty * COALESCE(NULLIF(sl.unit_rate, 0), NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)
        ), 0)::text AS out_value
        FROM stock_ledger sl
        JOIN products p ON p.id = sl.product_id
        LEFT JOIN stock_summary s ON s.shop_id = sl.shop_id AND s.product_id = sl.product_id
        WHERE sl.shop_id = ANY(${shopIds}::uuid[])
          AND sl.out_qty > 0
          AND sl.transaction_date >= ${since30}
      `),
    ]);
    const dailyOutflow = Number(outflowRows[0]?.out_value ?? 0) / 30;
    return {
      inventoryValue: stockData.totalStockValue,
      lowStockCount: stockData.lowStockCount,
      deadStockValue: Math.round(Number(deadRows[0]?.dead_value ?? 0)),
      // Days the current stock value lasts at the last 30 days' outflow rate.
      coverageDays: dailyOutflow > 0 ? Math.round(stockData.totalStockValue / dailyOutflow) : 0,
    };
  }

  private async fetchAttentionCard(shopIds: string[], companyId: string | null, participantId?: string) {
    const { today } = this.dashboardPeriods();
    const [overduePayments, stockData, pendingApprovals] = await Promise.all([
      this.prisma.invoiceHeader.count({
        where: {
          shopId: { in: shopIds },
          status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] },
          dueDate: { lt: today },
        },
      }),
      this.aggregateStockValueAndLowCount(shopIds),
      companyId
        ? this.prisma.approvalRequest.count({ where: { companyId, status: ApprovalStatus.PENDING, ...participantWhere(participantId) } })
        : Promise.resolve(0),
    ]);

    const attention: Array<{ id: string; severity: 'high' | 'medium' | 'low'; title: string; action: string }> = [];
    if (overduePayments > 0) {
      attention.push({
        id: 'overdue_payments',
        severity: 'high',
        title: `${overduePayments} Overdue Payments`,
        action: 'Call customers today',
      });
    }
    if (stockData.lowStockCount > 0) {
      attention.push({
        id: 'low_stock',
        severity: 'medium',
        title: `${stockData.lowStockCount} Items stock finishes soon`,
        action: 'Reorder now',
      });
    }
    if (pendingApprovals > 0) {
      attention.push({
        id: 'pending_approvals',
        severity: 'low',
        title: `${pendingApprovals} Approvals pending`,
        action: 'Review',
      });
    }
    return attention;
  }

  /**
   * Resolve which plant(s) the dashboard should aggregate. Mirrors product list
   * scoping: explicit shop_id, tenant shops, or all active plants in the company.
   */
  private async resolveDashboardShopIds(user: RequestUser, shop_id?: string): Promise<string[]> {
    // A store-scoped role works in its own store only, even when tenantShopIds
    // lists the whole company (the same rule the reports apply).
    if (isShopScopedRole(user.role)) {
      if (!user.shopId) throw new ForbiddenException('Store assignment is required');
      if (shop_id) assertShopScope(user, shop_id);
      return [user.shopId];
    }
    if (shop_id) {
      assertShopScope(user, shop_id);
      return [shop_id];
    }
    const tenantShops = shopIdsForUser(user);
    if (tenantShops && tenantShops.length > 0) {
      return tenantShops;
    }
    if (user.companyId) {
      const companyId = requireCompanyId(user);
      const shops = await this.prisma.shop.findMany({
        where: { companyId, isActive: true },
        select: { id: true },
        orderBy: { shopName: 'asc' },
      });
      if (shops.length > 0) {
        return shops.map((s) => s.id);
      }
    }
    if (user.shopId) {
      return [user.shopId];
    }
    throw new ForbiddenException('Organisation scope is required');
  }

  /**
   * Compute total stock value (sum of live on-hand × unit cost) and low-stock
   * counts in one SQL pass. Quantity uses ledger net when movements exist,
   * otherwise stock_summary — same as Products / warehouse inventory.
   */
  private async aggregateStockValueAndLowCount(shopIds: string[]) {
    const stockQty = Prisma.raw(`(${EFFECTIVE_CURRENT_STOCK_SQL})`);
    const rows = await this.prisma.$queryRaw<
      Array<{
        total_value: string | null;
        low_count: string | null;
        critical_count: string | null;
        warning_count: string | null;
        out_count?: string | null;
      }>
    >(Prisma.sql`
      SELECT
        COALESCE(SUM(
          ${stockQty}
          * COALESCE(NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)
        ), 0)::text AS total_value,
        COALESCE(SUM(CASE
          WHEN pp.min_stock_level > 0
           AND ${stockQty} <= pp.min_stock_level
          THEN 1 ELSE 0 END), 0)::text AS low_count,
        COALESCE(SUM(CASE
          WHEN pp.min_stock_level > 0
           AND ${stockQty} <= pp.min_stock_level
           AND (
             ${stockQty} = 0
             OR ${stockQty} < 0.25 * pp.min_stock_level
           )
          THEN 1 ELSE 0 END), 0)::text AS critical_count,
        COALESCE(SUM(CASE
          WHEN pp.min_stock_level > 0
           AND ${stockQty} <= pp.min_stock_level
           AND ${stockQty} > 0
           AND ${stockQty} >= 0.25 * pp.min_stock_level
          THEN 1 ELSE 0 END), 0)::text AS warning_count,
        COALESCE(SUM(CASE WHEN ${stockQty} <= 0 THEN 1 ELSE 0 END), 0)::text AS out_count
      FROM product_plants pp
      JOIN products p ON p.id = pp.product_id AND p.is_active = true
      LEFT JOIN stock_summary s
        ON s.shop_id = pp.shop_id AND s.product_id = pp.product_id
      WHERE pp.is_active = true AND pp.shop_id = ANY(${shopIds}::uuid[])
    `);
    const row = rows[0] ?? { total_value: '0', low_count: '0', critical_count: '0', warning_count: '0' };
    return {
      totalStockValue: Math.round(Number(row.total_value ?? '0') * 100) / 100,
      lowStockCount: Number(row.low_count ?? '0'),
      lowStockCriticalCount: Number(row.critical_count ?? '0'),
      lowStockWarningCount: Number(row.warning_count ?? '0'),
      outOfStockCount: Number(row.out_count ?? '0'),
    };
  }

  /**
   * Sales, returns and purchases for a period, converted to the base currency
   * at each document's own rate (fx_rate_used; base-currency documents have
   * none). Same document filters as the daily sales and store comparison
   * reports, so the dashboard reconciles with them for a single currency.
   */
  private async fetchPeriodTotals(shopIds: string[], from: string, to: string) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        sales_total: string | null;
        sales_count: number | null;
        sales_returns: string | null;
        purchases_total: string | null;
        purchases_count: number | null;
      }>
    >(Prisma.sql`
      WITH sales AS (
        SELECT COUNT(*)::int AS cnt,
          COALESCE(SUM(i.total_value * COALESCE(i.fx_rate_used, 1)), 0) AS total
        FROM invoice_header i
        WHERE i.shop_id = ANY(${shopIds}::uuid[])
          AND i.status NOT IN ('DRAFT', 'VOID') AND NOT i.is_opening
          AND i.invoice_date BETWEEN ${from}::date AND ${to}::date
      ), returns AS (
        SELECT COALESCE(SUM(c.amount * COALESCE(i.fx_rate_used, 1)), 0) AS total
        FROM credit_notes c
        LEFT JOIN invoice_header i ON i.id = c.invoice_id
        WHERE c.shop_id = ANY(${shopIds}::uuid[])
          AND c.status IN ('ISSUED', 'APPLIED')
          AND c.credit_date BETWEEN ${from}::date AND ${to}::date
      ), purchases AS (
        SELECT COUNT(*)::int AS cnt,
          COALESCE(SUM(COALESCE(po.total_value, 0) * COALESCE(po.fx_rate_used, 1)), 0) AS total
        FROM purchase_order_header po
        WHERE po.shop_id = ANY(${shopIds}::uuid[])
          AND po.status = 'CONFIRMED'
          AND po.po_date BETWEEN ${from}::date AND ${to}::date
      )
      SELECT sales.total::text AS sales_total, sales.cnt AS sales_count,
        returns.total::text AS sales_returns,
        purchases.total::text AS purchases_total, purchases.cnt AS purchases_count
      FROM sales, returns, purchases
    `);
    const row = rows?.[0];
    const money = (value: string | null | undefined) => Math.round(Number(value ?? 0) * 100) / 100;
    return {
      salesTotal: money(row?.sales_total),
      salesCount: Number(row?.sales_count ?? 0),
      salesReturns: money(row?.sales_returns),
      purchasesTotal: money(row?.purchases_total),
      purchasesCount: Number(row?.purchases_count ?? 0),
    };
  }

  /** Confirmed POs with any line not fully received, net of posted supplier returns. */
  private async countPendingPurchaseOrders(shopIds: string[]): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ pending: number | null }>>(Prisma.sql`
      WITH open_pos AS (
        SELECT poh.id FROM purchase_order_header poh
        WHERE poh.status = 'CONFIRMED' AND poh.shop_id = ANY(${shopIds}::uuid[])
      ), ordered AS (
        SELECT poi.po_header_id AS po_id, poi.product_id, SUM(poi.order_qty) AS qty
        FROM purchase_order_items poi
        JOIN open_pos o ON o.id = poi.po_header_id
        GROUP BY 1, 2
      ), received AS (
        SELECT grh.purchase_order_id AS po_id, gri.product_id, SUM(gri.quantity) AS qty
        FROM goods_receipt_header grh
        JOIN goods_receipt_items gri ON gri.gr_header_id = grh.id
        JOIN open_pos o ON o.id = grh.purchase_order_id
        WHERE grh.status = 'POSTED'
        GROUP BY 1, 2
      ), returned AS (
        SELECT sr.purchase_order_id AS po_id, sri.product_id, SUM(sri.quantity) AS qty
        FROM supplier_returns sr
        JOIN supplier_return_items sri ON sri.return_id = sr.id
        JOIN open_pos o ON o.id = sr.purchase_order_id
        WHERE sr.status = 'POSTED'
        GROUP BY 1, 2
      ), pending AS (
        SELECT o.po_id
        FROM ordered o
        LEFT JOIN received r ON r.po_id = o.po_id AND r.product_id = o.product_id
        LEFT JOIN returned t ON t.po_id = o.po_id AND t.product_id = o.product_id
        GROUP BY o.po_id
        HAVING NOT bool_and(GREATEST(COALESCE(r.qty, 0) - COALESCE(t.qty, 0), 0) >= o.qty)
      )
      SELECT COUNT(*)::int AS pending FROM pending
    `);
    return Number(rows?.[0]?.pending ?? 0);
  }

  private async fetchTopProducts(shopIds: string[], limit: number) {
    const stockQty = Prisma.raw(`(${EFFECTIVE_CURRENT_STOCK_SQL})`);
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        product_code: string;
        description: string;
        category: string;
        current_stock: string;
        unit_cost: string;
        stock_value: string;
      }>
    >(Prisma.sql`
      SELECT
        p.id,
        p.product_code,
        p.description,
        p.category,
        ${stockQty}::text AS current_stock,
        COALESCE(NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)::text AS unit_cost,
        (
          ${stockQty}
          * COALESCE(NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)
        )::text AS stock_value
      FROM product_plants pp
      JOIN products p ON p.id = pp.product_id AND p.is_active = true
      LEFT JOIN stock_summary s
        ON s.shop_id = pp.shop_id AND s.product_id = pp.product_id
      WHERE pp.is_active = true AND pp.shop_id = ANY(${shopIds}::uuid[])
      ORDER BY (
        ${stockQty}
        * COALESCE(NULLIF(s.avg_cost, 0), NULLIF(p.purchase_price, 0), 0)
      ) DESC
      LIMIT ${limit}
    `);
    return rows.map((r) => ({
      id: r.id,
      productCode: r.product_code,
      description: r.description,
      category: r.category?.trim() ? r.category : 'Uncategorized',
      currentStock: Number(r.current_stock),
      unitCost: Number(r.unit_cost),
      stockValue: Math.round(Number(r.stock_value ?? '0') * 100) / 100,
    }));
  }

  private async fetchLowStockProducts(shopIds: string[], limit: number) {
    const stockQty = Prisma.raw(`(${EFFECTIVE_CURRENT_STOCK_SQL})`);
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        shop_id: string;
        product_code: string;
        description: string;
        category: string;
        current_stock: string;
        min_stock_level: string;
      }>
    >(Prisma.sql`
      SELECT p.id, pp.shop_id, p.product_code, p.description, p.category,
             ${stockQty}::text AS current_stock,
             pp.min_stock_level::text AS min_stock_level
      FROM product_plants pp
      JOIN products p ON p.id = pp.product_id AND p.is_active = true
      LEFT JOIN stock_summary s
        ON s.shop_id = pp.shop_id AND s.product_id = pp.product_id
      WHERE pp.is_active = true
        AND pp.shop_id = ANY(${shopIds}::uuid[])
        AND pp.min_stock_level > 0
        AND ${stockQty} <= pp.min_stock_level
      ORDER BY (CASE WHEN pp.min_stock_level > 0
                      THEN ${stockQty} / pp.min_stock_level
                      ELSE 0 END) ASC
      LIMIT ${limit}
    `);
    return rows.map((r) => ({
      id: r.id,
      shopId: r.shop_id,
      productCode: r.product_code,
      description: r.description,
      category: r.category?.trim() ? r.category : 'Uncategorized',
      currentStock: Number(r.current_stock),
      minStockLevel: Number(r.min_stock_level),
    }));
  }

  /**
   * Single grouped query for the last 6 months of GR/GI POSTED counts.
   */
  private async fetchMonthlyMovement(shopIds: string[], sinceMonthStart: Date) {
    const rows = await this.prisma.$queryRaw<MonthlyRow[]>`
      WITH months AS (
        SELECT generate_series(${sinceMonthStart}::date, now()::date, interval '1 month')::date AS month
      )
      SELECT
        m.month,
        COALESCE((
          SELECT COUNT(*) FROM goods_receipt_header gr
          WHERE gr.status = 'POSTED'
            AND gr.shop_id = ANY(${shopIds}::uuid[])
            AND date_trunc('month', gr.gr_date) = m.month
        ), 0)::bigint AS receipts,
        COALESCE((
          SELECT COUNT(*) FROM goods_issue_header gi
          WHERE gi.status = 'POSTED'
            AND gi.shop_id = ANY(${shopIds}::uuid[])
            AND date_trunc('month', gi.gi_date) = m.month
        ), 0)::bigint AS issues
      FROM months m
      ORDER BY m.month ASC
    `;
    return rows;
  }

  private formatMonthlyMovement(rows: MonthlyRow[], expectedStart: Date) {
    if (rows.length > 0) {
      return rows.map((row) => ({
        month: row.month.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
        receipts: Number(row.receipts),
        issues: Number(row.issues),
      }));
    }
    // Fallback: fill 6 zero months when generate_series isn't available.
    const out: { month: string; receipts: number; issues: number }[] = [];
    const cursor = new Date(expectedStart);
    for (let i = 0; i < 6; i += 1) {
      out.push({
        month: cursor.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
        receipts: 0,
        issues: 0,
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return out;
  }
}
