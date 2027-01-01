import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useInFront } from '@/hooks/use-in-front';
import { useShopScope } from '@/hooks/use-shop-scope';
import { figuresRefused } from '@/lib/home-figures';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';

export type DashboardSummary = {
  totalProducts: number;
  lowStockCount: number;
  recentTransactions: number;
  totalWarehouses: number;
  pendingPO: number;
  pendingGR: number;
  pendingRFQ: number;
  pendingQuotations: number;
  pendingSO: number;
  /** Transactions in the prior period, for the activity trend. */
  transactionsPriorPeriod: number;
  /** Last six months, oldest first. */
  monthlyMovement: Array<{ month: string; receipts: number; issues: number }>;
  /** Product count per category. */
  categoryBreakdown: Array<{ category: string; count: number }>;
  recentGoodsReceipts: Array<{ id: string; grNumber: string; grDate: string; supplier?: string; totalValue?: number; status: string }>;
  lowStockProducts: Array<{
    id: string;
    productCode: string;
    description: string;
    currentStock?: number;
    minStockLevel?: number;
  }>;
  recentGoodsIssues: Array<{
    id: string;
    giNumber: string;
    giDate: string;
    status: string;
    issueReason?: string;
    shop?: { shopName?: string };
  }>;
};

const EMPTY: DashboardSummary = {
  totalProducts: 0,
  lowStockCount: 0,
  recentTransactions: 0,
  totalWarehouses: 0,
  pendingPO: 0,
  pendingGR: 0,
  pendingRFQ: 0,
  pendingQuotations: 0,
  pendingSO: 0,
  transactionsPriorPeriod: 0,
  monthlyMovement: [],
  categoryBreakdown: [],
  recentGoodsReceipts: [],
  lowStockProducts: [],
  recentGoodsIssues: [],
};

export const dashboardKeys = {
  all: ['dashboard'] as const,
  summary: (shopId?: string) => [...dashboardKeys.all, 'summary', shopId ?? 'all'] as const,
};

function normalizeSummary(raw: unknown): DashboardSummary {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const o = raw as Record<string, unknown>;
  const kpiContext = (typeof o.kpiContext === 'object' && o.kpiContext !== null)
    ? (o.kpiContext as Record<string, unknown>)
    : {};
  return {
    totalProducts: typeof o.totalProducts === 'number' ? o.totalProducts : 0,
    lowStockCount: typeof o.lowStockCount === 'number' ? o.lowStockCount : 0,
    recentTransactions: typeof o.recentTransactions === 'number' ? o.recentTransactions : 0,
    totalWarehouses: typeof kpiContext.totalWarehouses === 'number' ? kpiContext.totalWarehouses : 0,
    pendingPO: typeof kpiContext.pendingPurchaseOrders === 'number' ? kpiContext.pendingPurchaseOrders : 0,
    pendingGR: typeof kpiContext.pendingGoodsReceipts === 'number' ? kpiContext.pendingGoodsReceipts : 0,
    pendingRFQ: typeof kpiContext.pendingRFQ === 'number' ? kpiContext.pendingRFQ : 0,
    pendingQuotations: typeof kpiContext.pendingQuotations === 'number' ? kpiContext.pendingQuotations : 0,
    pendingSO: typeof kpiContext.pendingSalesOrders === 'number' ? kpiContext.pendingSalesOrders : 0,
    transactionsPriorPeriod:
      typeof kpiContext.transactionsPriorPeriod === 'number' ? kpiContext.transactionsPriorPeriod : 0,
    monthlyMovement: Array.isArray(o.monthlyMovement)
      ? (o.monthlyMovement as Record<string, unknown>[]).map((m) => ({
          month: String(m.month ?? ''),
          receipts: Number(m.receipts ?? 0) || 0,
          issues: Number(m.issues ?? 0) || 0,
        }))
      : [],
    categoryBreakdown: Array.isArray(o.categoryBreakdown)
      ? (o.categoryBreakdown as Record<string, unknown>[]).map((c) => ({
          category: String(c.category ?? 'Uncategorised') || 'Uncategorised',
          count: Number(c.count ?? 0) || 0,
        }))
      : [],
    recentGoodsReceipts: Array.isArray(o.recentGoodsReceipts)
      ? (o.recentGoodsReceipts as DashboardSummary['recentGoodsReceipts'])
      : [],
    lowStockProducts: Array.isArray(o.lowStockProducts)
      ? (o.lowStockProducts as DashboardSummary['lowStockProducts'])
      : [],
    recentGoodsIssues: Array.isArray(o.recentGoodsIssues)
      ? (o.recentGoodsIssues as DashboardSummary['recentGoodsIssues'])
      : [],
  };
}

/**
 * The figures of the shop that somebody works in, or of every shop they may see. Who is bound to shops gets one shop at a time from the server, also
 * while their lists show all of them: `shopName` names it.
 */
export function useDashboard() {
  // /dashboard/summary requires report:view; don't call it for other roles.
  const canView = useAuthStore((s) => hasPermission(s.user, 'report:view'));
  const { shops, figuresShopId: shopId } = useShopScope();
  const queryKey = dashboardKeys.summary(shopId || undefined);
  const query = useQuery({
    enabled: canView,
    queryKey,
    queryFn: async () => {
      const res = await api.get('/dashboard/summary', { params: shopId ? { shop_id: shopId } : undefined });
      return normalizeSummary(unwrapData(res.data));
    },
    staleTime: 60_000,
    subscribed: useInFront(queryKey),
  });

  // Data restored from the offline cache may come from an older app version
  // without newer fields; fill them with defaults so screens can rely on them.
  const data = useMemo(() => (query.data ? { ...EMPTY, ...query.data } : undefined), [query.data]);

  return {
    ...query,
    data,
    /** Why this person gets none, in the server's words. Figures from before are not theirs to see any more then. */
    refused: figuresRefused(query.error),
    /** The one shop they are about, or nothing when they are about all of them. */
    shopName: shops.find(({ id }) => id === shopId)?.shopName,
    onRefresh: () => query.refetch(),
    lastUpdated: query.dataUpdatedAt,
  };
}
