import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, productKeys } from '@/lib/query-keys';

/**
 * Stock counts use the API's stocktake workflow:
 * DRAFT -> COUNTING (after the first saved count) -> PENDING_APPROVAL
 * (submitted) -> APPROVED -> POSTED, or REJECTED by the approver. A rejected
 * count can be submitted again but not recounted.
 */
export type StocktakeStatus = 'DRAFT' | 'COUNTING' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'POSTED' | string;
/** Quantities can still be entered. */
export function isCountable(status: StocktakeStatus): boolean {
  return status === 'DRAFT' || status === 'COUNTING';
}

/** Can be sent (or sent again) for approval. */
export function isSubmittable(status: StocktakeStatus): boolean {
  return isCountable(status) || status === 'REJECTED';
}

export type CountType = 'FULL' | 'CYCLE' | 'CATEGORY' | 'PRODUCT';

export type StocktakeItem = {
  id: string;
  productId: string;
  productCode: string;
  description: string;
  countedQty: number;
  expectedQty: number;
  /** False until someone saves a count for the line. The API stores 0 for uncounted lines. */
  counted: boolean;
  varianceReason?: string | null;
  /** Mobile 3.4: a serial-numbered product names the serials missing (short) or found (over). */
  isSerialised?: boolean;
  serialNumbers?: string[];
};

export type Stocktake = {
  id: string;
  sessionNumber: string;
  status: StocktakeStatus;
  countType: CountType;
  categoryFilter?: string | null;
  shopId: string;
  remarks?: string | null;
  approvalAssigneeId?: string | null;
  assignedCounterIds: string[];
  startedById?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
  submittedAt?: string | null;
  postedAt?: string | null;
  items: StocktakeItem[];
};

export const stockCountKeys = {
  all: ['stock-count'] as const,
  list: () => [...stockCountKeys.all, 'list'] as const,
  approvers: () => [...stockCountKeys.all, 'approvers'] as const,
};

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function toStocktake(r: Record<string, unknown>): Stocktake {
  return {
    id: String(r.id ?? ''),
    sessionNumber: String(r.sessionNumber ?? ''),
    status: String(r.status ?? 'DRAFT'),
    countType: (r.countType as CountType) ?? 'FULL',
    categoryFilter: (r.categoryFilter as string) ?? null,
    shopId: String(r.shopId ?? ''),
    remarks: (r.remarks as string) ?? null,
    approvalAssigneeId: (r.approvalAssigneeId as string) ?? null,
    assignedCounterIds: Array.isArray(r.assignedCounterIds) ? (r.assignedCounterIds as string[]) : [],
    startedById: (r.startedById as string) ?? null,
    rejectionReason: (r.rejectionReason as string) ?? null,
    createdAt: String(r.createdAt ?? ''),
    submittedAt: (r.submittedAt as string) ?? null,
    postedAt: (r.postedAt as string) ?? null,
    items: Array.isArray(r.items)
      ? (r.items as Record<string, unknown>[]).map((item) => {
          const product = (item.product ?? {}) as { productCode?: string; description?: string; isSerialised?: boolean };
          return {
            id: String(item.id ?? ''),
            productId: String(item.productId ?? ''),
            productCode: String(product.productCode ?? ''),
            description: String(product.description ?? ''),
            countedQty: num(item.countedQty),
            expectedQty: num(item.expectedQty),
            counted: item.countedById != null,
            varianceReason: (item.varianceReason as string) ?? null,
            isSerialised: Boolean(product.isSerialised),
            serialNumbers: Array.isArray(item.serialNumbers) ? (item.serialNumbers as string[]) : [],
          };
        })
      : [],
  };
}

/** Counted and uncounted line totals, and how many counted lines differ from the system quantity. */
export function countProgress(items: StocktakeItem[]): { total: number; counted: number; uncounted: number; variances: number } {
  const counted = items.filter((item) => item.counted).length;
  return {
    total: items.length,
    counted,
    uncounted: items.length - counted,
    variances: items.filter((item) => item.counted && item.countedQty !== item.expectedQty).length,
  };
}

export function useStocktakes(shopId?: string) {
  return useQuery({
    queryKey: [...stockCountKeys.list(), shopId ?? 'all'],
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/stocktakes', { params: shopId ? { shop_id: shopId } : {} })).data);
      return Array.isArray(rows) ? rows.map((row) => toStocktake(row as Record<string, unknown>)) : [];
    },
    staleTime: 10_000,
  });
}

/** One stocktake, taken from the list (the API has no single-stocktake endpoint). */
export function useStocktake(id: string) {
  const list = useStocktakes();
  return { ...list, data: list.data?.find((s) => s.id === id) };
}

export type CreateStocktakePayload = {
  countType: CountType;
  categoryFilter?: string;
  approvalAssigneeId: string;
  remarks?: string;
};

function useStocktakeMutation<TArgs>(run: (args: TArgs) => Promise<unknown>, touchesStock = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: stockCountKeys.list() });
      if (touchesStock) {
        void qc.invalidateQueries({ queryKey: productKeys.all });
        void qc.invalidateQueries({ queryKey: dashboardKeys.all });
      }
    },
  });
}

export function useCreateStocktake() {
  return useStocktakeMutation(async (payload: CreateStocktakePayload & { counterId: string }) => {
    const { counterId, ...rest } = payload;
    const res = await api.post('/stocktakes', { ...rest, assignedCounterIds: [counterId] });
    return toStocktake(unwrapData<Record<string, unknown>>(res.data));
  }) as ReturnType<typeof useMutation<Stocktake, unknown, CreateStocktakePayload & { counterId: string }>>;
}

export function useCountItem() {
  return useStocktakeMutation(
    async ({ stocktakeId, itemId, countedQty }: { stocktakeId: string; itemId: string; countedQty: number }) =>
      api.patch(`/stocktakes/${stocktakeId}/items/${itemId}`, { countedQty }),
  );
}

/** Mobile 3.4: the serials missing or found on a counted line (one per unit of the difference). */
export function useCountSerials() {
  return useStocktakeMutation(
    async ({ stocktakeId, itemId, serialNumbers }: { stocktakeId: string; itemId: string; serialNumbers: string[] }) =>
      api.patch(`/stocktakes/${stocktakeId}/items/${itemId}`, { serialNumbers }),
  );
}

export function useSubmitStocktake() {
  return useStocktakeMutation(async (id: string) => api.post(`/stocktakes/${id}/submit`));
}

export function useApproveStocktake() {
  return useStocktakeMutation(async (id: string) => api.post(`/stocktakes/${id}/approve`));
}

export function useRejectStocktake() {
  return useStocktakeMutation(async ({ id, reason }: { id: string; reason: string }) =>
    api.post(`/stocktakes/${id}/reject`, { reason }),
  );
}

export function usePostStocktake() {
  return useStocktakeMutation(async (id: string) => api.post(`/stocktakes/${id}/post`), true);
}

export type Approver = { id: string; name: string; email: string };

const rowsOf = (payload: unknown): Record<string, unknown>[] =>
  (Array.isArray(payload) ? payload : ((payload as { items?: unknown[] })?.items ?? [])) as Record<string, unknown>[];

/**
 * Active users who can approve a count: approving needs shop:write on the API,
 * so a read-only user picked here would leave the count waiting for good.
 * Needs the user-management permission (users and roles lists).
 */
export function useApprovers(enabled: boolean) {
  return useQuery({
    queryKey: stockCountKeys.approvers(),
    enabled,
    queryFn: async () => {
      const [usersRes, rolesRes] = await Promise.all([api.get('/users'), api.get('/users/roles/list')]);
      const canApprove = new Set(
        rowsOf(unwrapData<unknown>(rolesRes.data))
          .filter((r) => Array.isArray(r.permissions) && (r.permissions as unknown[]).includes('shop:write'))
          .map((r) => String(r.id)),
      );
      return rowsOf(unwrapData<unknown>(usersRes.data))
        .filter((u) => u.isActive !== false && !u.deletedAt && canApprove.has(String(u.roleId)))
        .map((u): Approver => ({ id: String(u.id), name: String(u.name ?? ''), email: String(u.email ?? '') }));
    },
  });
}
