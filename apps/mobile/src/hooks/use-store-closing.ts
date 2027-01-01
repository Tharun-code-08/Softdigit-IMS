import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { posKeys, type Shift } from '@/hooks/use-pos';

export type ClosingStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'COMPLETED';

/** A store day. Before it is submitted the takings and expected cash are the server's live figures (A15). */
export type Closing = {
  id: string;
  shopId: string;
  closingDate: string;
  status: ClosingStatus;
  openingCash: string;
  cashSales: string;
  /** Cash handed back for returns that day; already taken off `expectedCash`. */
  cashRefunds?: string;
  expectedCash: string;
  actualCash: string | null;
  variance: string;
  varianceReason: string | null;
  paymentTotals: Record<string, number> | null;
  submittedById: string | null;
  rejectionReason: string | null;
  shifts: Shift[];
};

export type DaySummary = {
  date: string;
  sales: { invoices: number; total: string; tax: string; creditNotes: number; credited: string; net: string };
  takings: { byMethod: Record<string, number>; cash: string; total: string };
  /** Money given back for returns that day, by method. */
  handedBack?: { byMethod: Record<string, number>; cash: string; total: string };
};

export const closingKeys = {
  all: ['store-closings'] as const,
  list: (shopId: string) => [...closingKeys.all, shopId] as const,
  summary: (shopId: string, date: string) => [...closingKeys.all, 'summary', shopId, date] as const,
};

export function useClosings(shopId: string) {
  return useQuery({
    queryKey: closingKeys.list(shopId),
    queryFn: async () => {
      const rows = unwrapData<Closing[]>((await api.get('/store-closings', { params: { shop_id: shopId } })).data);
      return Array.isArray(rows) ? rows : [];
    },
    enabled: !!shopId,
    retry: false,
  });
}

/** The day's sales and money taken (needs report:view). */
export function useDaySummary(shopId: string, date: string, enabled: boolean) {
  return useQuery({
    queryKey: closingKeys.summary(shopId, date),
    queryFn: async () => unwrapData<DaySummary>((await api.get('/pos/day-summary', { params: { shopId, date } })).data),
    enabled: enabled && !!shopId,
    retry: false,
  });
}

type Action =
  | { kind: 'start'; shopId: string; openingCash?: number }
  | { kind: 'submit'; id: string; actualCash: number; varianceReason?: string }
  | { kind: 'approve'; id: string }
  | { kind: 'reject'; id: string; reason: string }
  | { kind: 'complete'; id: string };

/** Every step of a store day; approve and complete ask for a step-up on the phone (the client retries with it). */
export function useClosingAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (action: Action) => {
      switch (action.kind) {
        case 'start':
          return (await api.post('/store-closings', { shopId: action.shopId, ...(action.openingCash !== undefined ? { openingCash: action.openingCash } : {}) })).data;
        case 'submit':
          return (await api.post(`/store-closings/${action.id}/submit`, { actualCash: action.actualCash, ...(action.varianceReason ? { varianceReason: action.varianceReason } : {}) })).data;
        case 'approve':
          return (await api.post(`/store-closings/${action.id}/approve`)).data;
        case 'reject':
          return (await api.post(`/store-closings/${action.id}/reject`, { reason: action.reason })).data;
        case 'complete':
          return (await api.post(`/store-closings/${action.id}/complete`)).data;
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: closingKeys.all });
      void queryClient.invalidateQueries({ queryKey: posKeys.all });
    },
  });
}
