import { documentPath } from '@/lib/apps/document-links';
import { keepPreviousData, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, countBy, draftRow, edit, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/**
 * Pending Approvals feed backed by the `/approvals` API.
 *
 * Drives the Approvals page and the sidebar pending-count badge: high-value
 * or policy-gated documents (goods receipts, purchase orders, etc.) that a
 * manager must approve or reject before they post.
 */

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type ApprovalRequest = {
  id: string;
  companyId: string;
  requestedBy: string;
  assignedTo: string;
  approvalType: string;
  referenceId: string;
  status: ApprovalStatus;
  documentNumber?: string | null;
  amount?: number | null;
  description?: string | null;
  rejectionReason?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  requiredAt?: string | null;
  createdAt: string;
  updatedAt: string;
  requester?: { id: string; name: string } | null;
  approver?: { id: string; name: string } | null;
};

export type ApprovalBox = 'mine' | 'sent' | 'all';

export type ApprovalFilters = { box?: ApprovalBox; status?: ApprovalStatus; approvalType?: string; search?: string; requiredFrom?: string; page?: number; limit?: number };

export type ApprovalFeed = {
  data: ApprovalRequest[];
  total: number;
  pendingCount: number;
  page: number;
  limit: number;
  hasMore: boolean;
};

export type ApprovalComment = {
  id: string;
  approvalId: string;
  userId: string;
  comment: string;
  createdAt: string;
};

export type ApprovalStats = { pending: number; approved: number; rejected: number };

const keys = {
  all: ['approvals'] as const,
  list: (filters: ApprovalFilters) => [...keys.all, 'list', filters] as const,
  stats: (box: ApprovalBox) => [...keys.all, 'stats', box] as const,
  assignees: (id: string) => [...keys.all, 'assignees', id] as const,
  pendingCount: () => [...keys.all, 'pending-count'] as const,
  comments: (id: string) => [...keys.all, 'comments', id] as const,
  detail: (id: string) => [...keys.all, 'detail', id] as const,
};

function unwrap<T>(payload: unknown): T {
  const env = payload as { data?: T };
  return (env?.data ?? payload) as T;
}

export function useApprovals(params: ApprovalFilters = {}) {
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;
  // Empty filters are left out: the server reads each one it is given.
  const filters = Object.fromEntries(Object.entries({ ...params, page, limit }).filter(([, value]) => value !== undefined && value !== '')) as ApprovalFilters;
  return useQuery({
    queryKey: keys.list(filters),
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<ApprovalFeed> => {
      const res = await api.get('/approvals', { params: filters });
      const body = apiData(res) as ApprovalFeed;
      return {
        data: Array.isArray(body?.data) ? body.data : [],
        total: body?.total ?? 0,
        pendingCount: body?.pendingCount ?? 0,
        page: body?.page ?? page,
        limit: body?.limit ?? limit,
        hasMore: body?.hasMore ?? false,
      };
    },
  });
}

export function useApprovalStats(box: ApprovalBox = 'mine') {
  return useQuery({
    queryKey: keys.stats(box),
    queryFn: async (): Promise<ApprovalStats> => {
      const res = await api.get('/approvals/stats/summary', { params: { box } });
      const body = unwrap<ApprovalStats>(res.data);
      return { pending: body?.pending ?? 0, approved: body?.approved ?? 0, rejected: body?.rejected ?? 0 };
    },
  });
}

export function usePendingApprovalCount(enabled = true) {
  return useQuery({
    queryKey: keys.pendingCount(),
    enabled,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<number> => {
      const res = await api.get('/approvals/count/pending');
      const body = unwrap<{ count: number }>(res.data);
      return body?.count ?? 0;
    },
  });
}

/** One approval request (GET /approvals/:id), for links that open a single approval. */
export function useApproval(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<ApprovalRequest> => unwrap<ApprovalRequest>((await api.get(`/approvals/${id}`)).data),
  });
}

export function useApprovalComments(id: string | null) {
  return useQuery({
    queryKey: keys.comments(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<ApprovalComment[]> => {
      const res = await api.get(`/approvals/${id}/comments`);
      const body = unwrap<ApprovalComment[]>(res.data);
      return Array.isArray(body) ? body : [];
    },
  });
}

/** Changes one request wherever it is cached: the lists and its own page. */
const patchApproval = (id: string, change: (row: ApprovalRequest) => ApprovalRequest) =>
  edit<ApprovalFeed | ApprovalRequest>((data) => {
    if (!data || typeof data !== 'object') return data;
    if ('data' in data) return data.data.some((row) => row.id === id) ? { ...data, data: data.data.map((row) => (row.id === id ? change(row) : row)) } : data;
    return data.id === id ? change(data) : data;
  });

/** A decision shows at once: on the request, and in the counts of what is still waiting. */
function decided(qc: QueryClient, id: string, status: 'APPROVED' | 'REJECTED', changes: Partial<ApprovalRequest>): OptimisticPatch[] {
  const lists = { queryKey: [...keys.all, 'list'] };
  const waiting =
    qc.getQueriesData<ApprovalFeed>(lists).some(([, feed]) => feed?.data.some((row) => row.id === id && row.status === 'PENDING')) ||
    qc.getQueryData<ApprovalRequest>(keys.detail(id))?.status === 'PENDING';
  const patches: OptimisticPatch[] = [{ key: keys.all, update: patchApproval(id, (row) => ({ ...row, ...changes, status })) }];
  if (waiting) patches.push({ key: keys.pendingCount(), update: countBy((count) => count - 1) });
  return patches;
}

export function useApproveApproval() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, comment, lineReasons }: { id: string; comment?: string; lineReasons?: { itemId: string; reason: string }[] }) => {
      await api.post(`/approvals/${id}/approve`, { comment, ...(lineReasons ? { lineReasons } : {}) });
    },
    optimistic: ({ id }) => decided(qc, id, 'APPROVED', { approvedAt: new Date().toISOString() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useRejectApproval() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, rejectionReason, comment }: { id: string; rejectionReason: string; comment?: string }) => {
      await api.post(`/approvals/${id}/reject`, { rejectionReason, comment });
    },
    optimistic: ({ id, rejectionReason }) => decided(qc, id, 'REJECTED', { rejectedAt: new Date().toISOString(), rejectionReason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

/** People a pending request could be given to. */
export function useApprovalAssignees(id: string | null) {
  return useQuery({
    queryKey: keys.assignees(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () => unwrap<{ id: string; name: string }[]>((await api.get(`/approvals/${id}/assignees`)).data),
  });
}

export function useReassignApproval() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, assignedTo, reason }: { id: string; assignedTo: string; reason?: string }) => {
      await api.post(`/approvals/${id}/reassign`, { assignedTo, reason });
    },
    optimistic: ({ id, assignedTo }) => {
      const approver = qc.getQueryData<{ id: string; name: string }[]>(keys.assignees(id))?.find((person) => person.id === assignedTo);
      return approver ? [{ key: keys.all, update: patchApproval(id, (row) => ({ ...row, assignedTo, approver })) }] : [];
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useAddApprovalComment() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, comment }: { id: string; comment: string }) => {
      await api.post(`/approvals/${id}/comments`, { comment });
    },
    optimistic: ({ id, comment }) =>
      addIn(keys.comments(id), draftRow({ approvalId: id, userId: useAuthStore.getState().user?.id ?? '', comment, createdAt: new Date().toISOString() })),
    onSuccess: (_data, vars) => qc.invalidateQueries({ queryKey: keys.comments(vars.id) }),
  });
}

/** Map an approval type to the document detail route, for "View document" deep links. */
export function approvalDeepLink(a: ApprovalRequest): string | null {
  const t = (a.approvalType || '').toUpperCase();
  // Apps plan S12: a type with a document page opens it through the shared map.
  const page = documentPath(t, a.referenceId);
  if (page) return page;
  if (t.includes('GOODS_RECEIPT')) return `/goods-receipts?record=${encodeURIComponent(a.referenceId)}`;
  if (t.includes('GOODS_ISSUE')) return `/goods-issues?record=${encodeURIComponent(a.referenceId)}`;
  if (t.includes('PURCHASE_ORDER')) return `/purchase-orders?record=${encodeURIComponent(a.referenceId)}`;
  if (t.includes('SALES_ORDER')) return `/sales/${a.referenceId}`;
  if (t.includes('RFQ')) return `/rfqs/${a.referenceId}`;
  if (t.includes('CONTRACT')) return `/contracts`;
  if (t.includes('JOURNAL_ENTRY')) return `/accounting/journals/${a.referenceId}`;
  if (t.includes('PAYMENT_ENTRY')) return `/accounting/payment-entries/${a.referenceId}`;
  if (t.includes('INVOICE')) return `/invoices`;
  return null;
}
