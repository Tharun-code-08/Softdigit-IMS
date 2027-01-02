import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { dashboard, type DashboardAnswer } from '@/contracts/start';
import { useInFront } from '@/hooks/use-in-front';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useShopScope } from '@/hooks/use-shop-scope';
import { answerOf } from '@/lib/answer-check';
import { isClosedToAll } from '@/lib/apps/resolve';
import { isOf, summaryQuery, toPeriod, type Period } from '@/lib/home/blocks';
import { figuresRefused } from '@/lib/home-figures';
import { companyToday } from '@/lib/kit/clock';
import { hasPermission } from '@/lib/permissions';
import { dashboardKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

export type DashboardSummary = {
  /** What was sold and ordered on the day that it was read for. Null from an older server, and in what an older version of the app has kept. */
  period: Period | null;
  /** That of its amounts. Null: that of the company. */
  currency: string | null;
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
  period: null,
  currency: null,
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
    period: toPeriod(o.period),
    currency: o.baseCurrency ?? null,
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

const FRESH_MS = 60_000;

/**
 * Whether this person gets these figures at all. The server asks for this right, and closes them when the company has switched them off. Why else the settings call them closed
 * does not count: their page on the website is for the owner and admins.
 */
export function useSeesDashboard(): boolean {
  const maySee = useAuthStore((s) => hasPermission(s.user, 'report:view'));
  const module = useMobileConfig({ passive: true }).data?.modules?.dashboard;
  return maySee && !(module && isClosedToAll(module));
}
/** For a page that is made of them. */
export const FIGURES_OFF = 'These figures are switched off in your company.';

/**
 * The figures of the shop that somebody works in, or of every shop they may see. Who is bound to shops gets one shop at a time from the server, also
 * while their lists show all of them: `shopName` names it.
 *
 * The day is not in the key: what was read yesterday still says what is low in the morning without a signal. So whoever shows the sales of today asks
 * `isOfToday` first.
 */
export function useDashboard() {
  const isAsked = useSeesDashboard();
  const { shops, figuresShopId: shopId } = useShopScope();
  const day = companyToday();
  const queryKey = dashboardKeys.summary(shopId || undefined);
  const kept = useQueryClient().getQueryData<DashboardSummary>(queryKey)?.period;
  const query = useQuery({
    enabled: isAsked,
    queryKey,
    queryFn: async () => normalizeSummary(answerOf(dashboard, (await api.get('/dashboard/summary', { params: summaryQuery(shopId, { from: day, to: day }) })).data)),
    // That of another day is old, however late it was read.
    staleTime: kept && !isOf(kept, day) ? 0 : FRESH_MS,
    subscribed: useInFront(queryKey),
  });

  // The app was open over midnight.
  const { refetch } = query;
  const readFor = useRef(day);
  useEffect(() => {
    if (readFor.current === day) return;
    readFor.current = day;
    if (isAsked) void refetch();
  }, [day, isAsked, refetch]);

  // Data restored from the offline cache may come from an older app version
  // without newer fields; fill them with defaults so screens can rely on them.
  const data = useMemo(() => (query.data ? { ...EMPTY, ...query.data } : undefined), [query.data]);

  return {
    ...query,
    data,
    /** The sales and purchases in it are those of today. */
    isOfToday: isOf(data?.period, day),
    /** Why this person gets none, in the server's words. Figures from before are not theirs to see any more then. */
    refused: figuresRefused(query.error),
    /** The one shop they are about, or nothing when they are about all of them. */
    shopName: shops.find(({ id }) => id === shopId)?.shopName,
    onRefresh: () => query.refetch(),
    lastUpdated: query.dataUpdatedAt,
  };
}
