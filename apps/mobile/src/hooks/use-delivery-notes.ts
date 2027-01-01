import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { deliveryRequest, type KeptDelivery } from '@/lib/delivery-lines';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, MONEY_FIGURES, productKeys, reportKeys, soKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

export type DeliveryNoteStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

export type DeliveryNote = {
  id: string;
  dnNumber: string;
  dnDate: string;
  status: DeliveryNoteStatus;
  shopId: string;
  customerId: string;
  notes: string | null;
  shop?: { id: string; shopName: string } | null;
  customer: { id: string; customerName: string } | null;
  salesOrder: { id: string; soNumber: string; status: string } | null;
  /** From here on only on the delivery itself, not in a list. */
  invoices?: { id: string; invoiceNumber: string; status: string }[];
  ewayBills?: { id: string; ewayBillNumber: string; status: string }[];
  items?: { id: string; quantity: string | number; uom: string; serialNumbers?: string[]; product: { id: string; productCode: string; description: string; isSerialised: boolean } }[];
  _count?: { items: number };
};

export type PickList = {
  locations: { location: { id: string; code: string; name: string } | null; lines: { productId: string; productCode: string; description: string; uom: string; quantity: string | number }[] }[];
};

export const dnKeys = {
  all: ['delivery-notes'] as const,
  lists: () => [...dnKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...dnKeys.lists(), filters] as const,
  detail: (id: string) => [...dnKeys.all, 'detail', id] as const,
  pick: (id: string) => [...dnKeys.all, 'pick', id] as const,
};

/** The list of deliveries. An older server sends its newest ones all at once, and knows no search there. */
export function useDeliveryNoteList({ shopId, status, search }: { shopId?: string; status?: DeliveryNoteStatus; search?: string }) {
  const paged = useServerCan('document-search');
  const params = { shop_id: shopId, status };
  return usePagedList<DeliveryNote>({
    queryKey: [...dnKeys.list({ ...params, ...(paged ? { search } : {}) }), 'pages'],
    path: '/delivery-notes',
    params,
    pagedParams: { search },
    paged,
    sizeParam: 'take',
    map: (raw) => raw as DeliveryNote,
    rowId: (note) => note.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One delivery as it is now. */
export const readDeliveryNote = async (id: string): Promise<DeliveryNote> => unwrapData<DeliveryNote>((await api.get(`/delivery-notes/${id}`)).data);

export function useDeliveryNote(id: string) {
  return useQuery({
    queryKey: dnKeys.detail(id),
    queryFn: () => readDeliveryNote(id),
    enabled: !!id,
    subscribed: useInFront(dnKeys.detail(id)),
  });
}

/** Where to pick a note's goods, by storage location (B3.5d). */
export function usePickList(id: string, enabled: boolean) {
  return useQuery({
    queryKey: dnKeys.pick(id),
    queryFn: async () => unwrapData<PickList>((await api.get('/delivery-notes/pick-list', { params: { ids: id } })).data),
    enabled: enabled && !!id,
    retry: false,
  });
}

/** Saves a draft note from a confirmed order; the key makes a retry return the note it already made. */
export const postDeliveryNote = async (body: KeptDelivery, key: string): Promise<DeliveryNote> =>
  unwrapData<DeliveryNote>((await api.post('/delivery-notes', deliveryRequest(body), { headers: idempotencyHeaders(key) })).data);

type Headers = Record<string, string>;
/** The steps on a delivery, for hooks/use-step. The goods leave stock. Once is enough: the server answers a second time with the same note. */
export const shipDeliveryNote = (id: string, headers: Headers) => api.post(`/delivery-notes/${id}/post`, undefined, { headers });
/** A draft only. */
export const cancelDeliveryNote = (id: string, headers: Headers) => api.post(`/delivery-notes/${id}/cancel`, undefined, { headers });

/** After a delivery was made or has changed: the lists, its order, the stock with its reports, the figures of Home, and the books, which take the cost of what was sold. The page of the delivery reads itself. */
export function useRefreshDeliveryNotes(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [dnKeys.lists(), soKeys.all, productKeys.all, dashboardKeys.all, reportKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
