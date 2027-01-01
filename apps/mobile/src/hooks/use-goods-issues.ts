import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { num } from '@/lib/fetch-page';
import { alertKeys, dashboardKeys, giKeys, productKeys, reportKeys } from '@/lib/query-keys';

export type GoodsIssueItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  product?: { productCode: string; description: string } | null;
};

export type GoodsIssue = {
  id: string;
  giNumber: string;
  giDate: string;
  shopId: string;
  /** "Usage", "Damage", …, and why, where that has to be said. */
  issueReason: string;
  otherReason: string | null;
  remarks: string | null;
  status: string;
  postedAt: string | null;
  createdAt: string;
  updatedAt: string;
  shop?: { id: string; shopName: string };
  /** Only on an issue that was read by itself. */
  items: GoodsIssueItem[];
  customFields?: Record<string, unknown> | null;
  /** Only in a list. */
  itemCount?: number;
};

const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

function toIssue(raw: unknown): GoodsIssue {
  const r = raw as Record<string, unknown>;
  return {
    id: String(r.id ?? ''),
    giNumber: String(r.giNumber ?? ''),
    giDate: String(r.giDate ?? ''),
    shopId: String(r.shopId ?? ''),
    issueReason: String(r.issueType ?? r.issueReason ?? ''),
    otherReason: textOrNull(r.otherReason),
    remarks: textOrNull(r.remarks),
    status: String(r.status ?? 'DRAFT'),
    postedAt: textOrNull(r.postedAt),
    createdAt: String(r.createdAt ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
    shop: (r.shop as GoodsIssue['shop']) ?? undefined,
    items: Array.isArray(r.items)
      ? (r.items as Record<string, unknown>[]).map((item) => ({
          id: String(item.id ?? ''),
          productId: String(item.productId ?? ''),
          quantity: num(item.quantity),
          uom: String(item.uom ?? ''),
          product: (item.product as GoodsIssueItem['product']) ?? null,
        }))
      : [],
    itemCount: r.itemCount != null ? num(r.itemCount) : undefined,
  };
}

/** The list of issues, page by page. `search` only for a server that knows it (`document-search`): an older one leaves it out. */
export function useGoodsIssueList({ shopId, status, search }: { shopId?: string; status?: string; search?: string }) {
  const params = { shop_id: shopId, status, search };
  return usePagedList<GoodsIssue>({
    queryKey: [...giKeys.list(params), 'pages'],
    path: '/goods-issues',
    params,
    sizeParam: 'take',
    map: toIssue,
    rowId: (issue) => issue.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One issue as it is now. */
export async function readGoodsIssue(id: string): Promise<GoodsIssue> {
  const raw = unwrapData<Record<string, unknown>>((await api.get(`/goods-issues/${id}`)).data);
  return { ...toIssue(raw), customFields: (raw.customFields as GoodsIssue['customFields']) ?? null };
}

export function useGoodsIssue(id: string) {
  return useQuery({ queryKey: giKeys.detail(id), queryFn: () => readGoodsIssue(id), enabled: !!id, subscribed: useInFront(giKeys.detail(id)) });
}

/** Posts a draft, for hooks/use-step. New ones are saved by the queue (hooks/use-queue-form). */
export const postGoodsIssue = (id: string, headers: Record<string, string>) => api.post(`/goods-issues/${id}/post`, undefined, { headers });

/** After an issue was made or posted: the lists, the stock and the figures of Home. The page of the issue reads itself. */
export function useRefreshGoodsIssues(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [giKeys.lists(), productKeys.all, dashboardKeys.all, alertKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
