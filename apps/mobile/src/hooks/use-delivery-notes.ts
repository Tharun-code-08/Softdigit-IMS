import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { productKeys, soKeys } from '@/lib/query-keys';

export type DeliveryNoteStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

export type DeliveryNote = {
  id: string;
  dnNumber: string;
  dnDate: string;
  status: DeliveryNoteStatus;
  shopId: string;
  customerId: string;
  notes: string | null;
  customer: { id: string; customerName: string } | null;
  salesOrder: { id: string; soNumber: string; status: string } | null;
  invoices?: { id: string; invoiceNumber: string; status: string }[];
  items?: { id: string; quantity: string | number; uom: string; product: { id: string; productCode: string; description: string; isSerialised: boolean } }[];
  _count?: { items: number };
};

export type PickList = {
  locations: { location: { id: string; code: string; name: string } | null; lines: { productId: string; productCode: string; description: string; uom: string; quantity: string | number }[] }[];
};

export const dnKeys = {
  all: ['delivery-notes'] as const,
  list: (status?: string) => [...dnKeys.all, 'list', status ?? 'all'] as const,
  detail: (id: string) => [...dnKeys.all, 'detail', id] as const,
  pick: (id: string) => [...dnKeys.all, 'pick', id] as const,
};

export function useDeliveryNotes(status?: DeliveryNoteStatus) {
  return useQuery({
    queryKey: dnKeys.list(status),
    queryFn: async () => {
      const rows = unwrapData<DeliveryNote[]>((await api.get('/delivery-notes', { params: status ? { status } : {} })).data);
      return Array.isArray(rows) ? rows : [];
    },
  });
}

export function useDeliveryNote(id: string) {
  return useQuery({
    queryKey: dnKeys.detail(id),
    queryFn: async () => unwrapData<DeliveryNote>((await api.get(`/delivery-notes/${id}`)).data),
    enabled: !!id,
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

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: dnKeys.all });
    void qc.invalidateQueries({ queryKey: soKeys.all });
    void qc.invalidateQueries({ queryKey: productKeys.all });
  };
}

/** Saves a draft note from a confirmed order; the key makes a retry return the note it already made. */
export function useCreateDeliveryNote() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ key, salesOrderId, items }: { key: string; salesOrderId: string; items: { salesOrderItemId: string; quantity: number; serialNumbers?: string[] }[] }) =>
      unwrapData<DeliveryNote>((await api.post('/delivery-notes', { salesOrderId, items }, { headers: { 'x-idempotency-key': key } })).data),
    onSuccess: invalidate,
  });
}

/** Posts (the goods leave stock; safe to repeat) or cancels a draft. */
export function useDeliveryNoteAction() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'post' | 'cancel' }) => unwrapData<DeliveryNote>((await api.post(`/delivery-notes/${id}/${action}`)).data),
    onSettled: invalidate,
  });
}
