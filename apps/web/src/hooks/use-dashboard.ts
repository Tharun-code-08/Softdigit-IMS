import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { EMPTY_DASHBOARD, type DashboardViewData } from '@/lib/dashboard-demo-data';
import { apiData } from '@/lib/api-data';

export type { DashboardViewData } from '@/lib/dashboard-demo-data';

/** The sales/purchases period sent to the API, as the user's local calendar dates. */
export type DashboardPeriod = { dateFrom: string; dateTo: string };

export const dashboardKeys = {
  all: ['dashboard'] as const,
  summary: () => [...dashboardKeys.all, 'summary'] as const,
};

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && !Number.isNaN(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return fallback;
}

function normalizeKpiContext(raw: unknown): DashboardViewData['kpiContext'] {
  if (!raw || typeof raw !== 'object') {
    return EMPTY_DASHBOARD.kpiContext;
  }
  const o = raw as Record<string, unknown>;
  return {
    productsAddedThisMonth: toNumber(o.productsAddedThisMonth),
    stockValueAvgPerProduct: toNumber(o.stockValueAvgPerProduct),
    transactionsPriorPeriod: toNumber(o.transactionsPriorPeriod),
    pendingPurchaseOrders: toNumber(o.pendingPurchaseOrders),
    pendingSalesOrders: toNumber(o.pendingSalesOrders),
  };
}

function normalizePeriod(raw: unknown): DashboardViewData['period'] {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    from: typeof o.from === 'string' ? o.from : '',
    to: typeof o.to === 'string' ? o.to : '',
    salesTotal: toNumber(o.salesTotal),
    salesCount: toNumber(o.salesCount),
    salesReturns: toNumber(o.salesReturns),
    purchasesTotal: toNumber(o.purchasesTotal),
    purchasesCount: toNumber(o.purchasesCount),
  };
}

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export function normalizeSummary(raw: unknown): DashboardViewData | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const totalProducts = toNumber(o.totalProducts, NaN);
  if (Number.isNaN(totalProducts)) return null;
  return {
    totalProducts,
    totalStockValue: toNumber(o.totalStockValue),
    lowStockCount: toNumber(o.lowStockCount),
    lowStockCriticalCount: toNumber(o.lowStockCriticalCount),
    lowStockWarningCount: toNumber(o.lowStockWarningCount),
    outOfStockCount: toNumber(o.outOfStockCount),
    baseCurrency: typeof o.baseCurrency === 'string' && /^[A-Z]{3}$/.test(o.baseCurrency) ? o.baseCurrency : EMPTY_DASHBOARD.baseCurrency,
    period: normalizePeriod(o.period),
    recentTransactions: toNumber(o.recentTransactions),
    recentStockMovements: list<DashboardViewData['recentStockMovements'][number]>(o.recentStockMovements).map((row) => ({
      ...row,
      inQty: toNumber(row.inQty),
      outQty: toNumber(row.outQty),
    })),
    recentSales: list<DashboardViewData['recentSales'][number]>(o.recentSales).map((row) => ({
      ...row,
      totalValue: toNumber(row.totalValue),
    })),
    monthlyMovement: list(o.monthlyMovement),
    categoryBreakdown: list(o.categoryBreakdown),
    recentGoodsReceipts: list(o.recentGoodsReceipts),
    recentGoodsIssues: list(o.recentGoodsIssues),
    lowStockProducts: list(o.lowStockProducts),
    topProducts: list<DashboardViewData['topProducts'][number]>(o.topProducts).map((p) => ({
      ...p,
      unitCost: toNumber(
        (p as { unitCost?: unknown; sellingPrice?: unknown }).unitCost ??
          (p as { sellingPrice?: unknown }).sellingPrice,
      ),
    })),
    kpiContext: normalizeKpiContext(o.kpiContext),
  };
}

/**
 * Dashboard summary for a plant (or every plant the user may see) and a
 * sales/purchases period. A response that is not a dashboard summary is an
 * error, never a page of zeros: the page then shows its error state with Retry.
 */
export function useDashboard(shopId?: string, period?: DashboardPeriod) {
  return useQuery({
    queryKey: [...dashboardKeys.summary(), shopId ?? 'default', period?.dateFrom ?? '', period?.dateTo ?? ''],
    queryFn: async () => {
      const params: Record<string, string> = {};
      if (shopId) params.shop_id = shopId;
      if (period) {
        params.date_from = period.dateFrom;
        params.date_to = period.dateTo;
      }
      const res = await api.get('/dashboard/summary', {
        params: Object.keys(params).length ? params : undefined,
      });
      const summary = normalizeSummary(apiData(res));
      if (!summary) throw new Error('The dashboard response was not recognised.');
      return summary;
    },
    staleTime: 15_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: true,
  });
}
