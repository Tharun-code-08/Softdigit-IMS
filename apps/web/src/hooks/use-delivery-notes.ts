import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** B3.5b: delivery notes (`/delivery-notes`, dispatch module): goods delivered against a confirmed sales order. */

export type DeliveryNoteStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';
export type DeliveryNoteLine = {
  id: string;
  salesOrderItemId: string;
  productId: string;
  quantity: string | number;
  uom: string;
  product?: { id: string; productCode: string; description: string; uom: string };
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

function useNoteMutation<V>(fn: (vars: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: V) => apiData<DeliveryNote>((await fn(vars)) as never),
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
  useNoteMutation(({ id, items, notes }: { id: string; items: { salesOrderItemId: string; quantity: number }[]; notes?: string }) => api.patch(`/delivery-notes/${id}`, { items, notes }));
export const usePostDeliveryNote = () => useNoteMutation((id: string) => api.post(`/delivery-notes/${id}/post`));
export const useCancelDeliveryNote = () => useNoteMutation((id: string) => api.post(`/delivery-notes/${id}/cancel`));
