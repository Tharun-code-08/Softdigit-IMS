import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { issueList, issueOne, type IssueAnswer } from '@/contracts/goods';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import { QUERY_STALE_TIME } from '@/lib/constants';
import type { IssuePatch } from '@/lib/documents/issue-edit';
import { num } from '@/lib/fetch-page';
import { alertKeys, dashboardKeys, giKeys, productKeys, reportKeys } from '@/lib/query-keys';

export type GoodsIssueItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  serialNumbers: string[];
  product?: { productCode: string; description: string; isSerialised?: boolean } | null;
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
  const r = raw as IssueAnswer;
  return {
    id: String(r.id ?? ''),
    giNumber: String(r.giNumber ?? ''),
    giDate: String(r.giDate ?? ''),
    shopId: String(r.shopId ?? ''),
    issueReason: String(r.issueType ?? ''),
    otherReason: textOrNull(r.otherReason),
    remarks: textOrNull(r.remarks),
    status: String(r.status ?? 'DRAFT'),
    postedAt: textOrNull(r.postedAt),
    createdAt: String(r.createdAt ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
    shop: r.shop ?? undefined,
    items: Array.isArray(r.items)
      ? r.items.map((item) => ({
          id: String(item.id ?? ''),
          productId: String(item.productId ?? ''),
          quantity: num(item.quantity),
          uom: String(item.uom ?? ''),
          serialNumbers: Array.isArray(item.serialNumbers) ? item.serialNumbers.map(String) : [],
          product: item.product ?? null,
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
    contract: issueList,
    rowId: (issue) => issue.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One issue as it is now. */
export async function readGoodsIssue(id: string): Promise<GoodsIssue> {
  const raw = answerOf(issueOne, (await api.get(`/goods-issues/${id}`)).data);
  return { ...toIssue(raw), customFields: raw.customFields ?? null };
}

/** `isAnew`: read from the server when the page opens, whatever the phone has of it: for a form that changes it. */
export function useGoodsIssue(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  return useQuery({ queryKey: giKeys.detail(id), queryFn: () => readGoodsIssue(id), enabled: !!id, subscribed: useInFront(giKeys.detail(id)) || isAnew, ...(isAnew ? { refetchOnMount: 'always' as const } : {}) });
}

/** Posts a draft, for hooks/use-step. New ones are saved by the queue (hooks/use-queue-form). */
export const postGoodsIssue = (id: string, headers: Record<string, string>) => api.post(`/goods-issues/${id}/post`, undefined, { headers });

/** Changes a draft. The server compares no version, so the form reads it first. */
export const patchGoodsIssue = (id: string, body: IssuePatch & { customFields?: Record<string, unknown> }) => api.patch(`/goods-issues/${id}`, body);
export const deleteGoodsIssue = (id: string, headers: Record<string, string>) => api.delete(`/goods-issues/${id}`, { headers });

/** After an issue was made, changed, posted or deleted: the lists, the stock and the figures of Home. The page of the issue reads itself. */
export function useRefreshGoodsIssues(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [giKeys.lists(), productKeys.all, dashboardKeys.all, alertKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
