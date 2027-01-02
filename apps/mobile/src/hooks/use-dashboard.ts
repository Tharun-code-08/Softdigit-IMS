import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { dashboard, type DashboardAnswer } from '@/contracts/start';
import { useInFront } from '@/hooks/use-in-front';
import { useShopScope } from '@/hooks/use-shop-scope';
import { answerOf } from '@/lib/answer-check';
import { figuresRefused } from '@/lib/home-figures';
import { hasPermission } from '@/lib/permissions';
import { dashboardKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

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

const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

function normalizeSummary(raw: unknown): DashboardSummary {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const o = raw as DashboardAnswer;
  const waiting: Partial<NonNullable<DashboardAnswer['kpiContext']>> = o.kpiContext ?? {};
  return {
    totalProducts: count(o.totalProducts),
    lowStockCount: count(o.lowStockCount),
    recentTransactions: count(o.recentTransactions),
    totalWarehouses: count(waiting.totalWarehouses),
    pendingPO: count(waiting.pendingPurchaseOrders),
    pendingGR: count(waiting.pendingGoodsReceipts),
    pendingRFQ: count(waiting.pendingRFQ),
    pendingQuotations: count(waiting.pendingQuotations),
    pendingSO: count(waiting.pendingSalesOrders),
    transactionsPriorPeriod: count(waiting.transactionsPriorPeriod),
    monthlyMovement: Array.isArray(o.monthlyMovement)
      ? o.monthlyMovement.map((m) => ({
          month: String(m.month ?? ''),
          receipts: Number(m.receipts ?? 0) || 0,
          issues: Number(m.issues ?? 0) || 0,
        }))
      : [],
    categoryBreakdown: Array.isArray(o.categoryBreakdown)
      ? o.categoryBreakdown.map((c) => ({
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
      return normalizeSummary(answerOf(dashboard, res.data));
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
