import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { editIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B3.5b: delivery notes (`/delivery-notes`, dispatch module): goods delivered against a confirmed sales order. */

export type DeliveryNoteStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
export type DeliveryNoteLine = {
  id: string;
  salesOrderItemId: string;
  productId: string;
  quantity: string | number;
  uom: string;
  product?: { id: string; productCode: string; description: string; uom: string; isSerialised?: boolean };
  /** B3.7b: the serials this line delivers (serialised products). */
  serialNumbers?: string[];
  salesOrderItem?: { id: string; quantity: string | number; shippedQty: string | number };
};
export type DeliveryNote = {
  id: string;
  dnNumber: string;
  dnDate: string;
  status: DeliveryNoteStatus;
  notes: string | null;
  shopId: string;
  salesOrderId: string;
  shop: { id: string; shopNumber: string; shopName: string };
  customer: { id: string; customerName: string };
  salesOrder: { id: string; soNumber: string; status: string };
  items?: DeliveryNoteLine[];
  _count?: { items: number };
  /** B3.5c: its invoices. */
  invoices?: { id: string; invoiceNumber: string; status: string }[];
  /** B3.5d: its e-way bills. */
  ewayBills?: { id: string; ewayBillNumber: string; status: string }[];
};

/** B3.5d: a pick list: the notes' lines grouped by storage location. */
export type PickList = {
  shop: { id: string; shopName: string };
  notes: { id: string; dnNumber: string; status: DeliveryNoteStatus; customerName: string }[];
  locations: { location: { id: string; code: string; name: string } | null; lines: { productId: string; productCode: string; description: string; uom: string; quantity: string | number; notes: string[] }[] }[];
};

export const DELIVERY_NOTE_STATUS_LABEL: Record<DeliveryNoteStatus, string> = { DRAFT: 'Draft', POSTED: 'Delivered', CANCELLED: 'Cancelled' };

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useDeliveryNotes(filters: { status?: string; salesOrderId?: string } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['delivery-notes', tenant, filters],
    queryFn: async () => apiData<DeliveryNote[]>(await api.get('/delivery-notes', { params: { status: filters.status || undefined, sales_order_id: filters.salesOrderId || undefined } })) ?? [],
  });
}

export function useDeliveryNote(id: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['delivery-notes', tenant, 'one', id],
    queryFn: async () => apiData<DeliveryNote>(await api.get(`/delivery-notes/${id}`)),
    enabled: !!id,
  });
}

function useNoteMutation<V>(fn: (vars: V) => Promise<unknown>, optimistic?: (vars: V) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (vars: V) => apiData<DeliveryNote>((await fn(vars)) as never), optimistic,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['delivery-notes'] });
      // Posting ships the order and moves stock.
      void qc.invalidateQueries({ queryKey: ['sales-orders'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

/** A draft for what is still to ship on the order (quantities can then be lowered for a partial delivery). */
export const useCreateDeliveryNote = () => useNoteMutation((salesOrderId: string) => api.post('/delivery-notes', { salesOrderId }));
export const useUpdateDeliveryNote = () =>
  useNoteMutation(({ id, items, notes }: { id: string; items: { salesOrderItemId: string; quantity: number; serialNumbers?: string[] }[]; notes?: string }) => api.patch(`/delivery-notes/${id}`, { items, notes }));
export const usePostDeliveryNote = () => useNoteMutation((id: string) => api.post(`/delivery-notes/${id}/post`));
export const useCancelDeliveryNote = () => useNoteMutation((id: string) => api.post(`/delivery-notes/${id}/cancel`));

export function usePickList(ids: string[]) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['delivery-notes', tenant, 'pick-list', ids],
    queryFn: async () => apiData<PickList>(await api.get('/delivery-notes/pick-list', { params: { ids: ids.join(',') } })),
    enabled: ids.length > 0,
  });
}

/** B3.5d: a draft e-way bill (delivery challan) for a note. */
export function useMakeDeliveryEwayBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (deliveryNoteId: string) => apiData<{ id: string; ewayBillNumber: string }>(await api.post('/eway-bills/from-delivery-note', { deliveryNoteId })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['delivery-notes'] });
      void qc.invalidateQueries({ queryKey: ['eway-bills'] });
    },
  });
}

/** B3.5d: the company's reservation expiry, in days (0: never). */
export function useReservationExpiry(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['company-settings', tenant, 'RESERVATION_EXPIRY_DAYS'],
    queryFn: async () => {
      try {
        const row = apiData<{ value: string }>(await api.get('/company-settings/RESERVATION_EXPIRY_DAYS'));
        return Number(row?.value) || 0;
      } catch {
        return 0;
      }
    },
    enabled,
  });
}

export function useSetReservationExpiry() {
  const tenant = useTenant();
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (days: number) => api.put('/company-settings/RESERVATION_EXPIRY_DAYS', { value: String(days) }),
    optimistic: (days) => editIn<number>(['company-settings', tenant, 'RESERVATION_EXPIRY_DAYS'], () => days),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['company-settings'] }),
  });
}
