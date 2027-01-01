import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';
import { patchIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type SalesOrderItem = {
  id: string;
  productId: string;
  quantity: string | number;
  shippedQty?: string | number;
  uom: string;
  /** What the line sold: the product's own name, or (a till's service line) the text typed at the counter. */
  description?: string | null;
  unitPrice: string | number;
  /** B3.1c: as entered, when not in the stock unit (quantity, uom and unitPrice are then the stock unit's). */
  entryUom?: string | null;
  entryFactor?: string | number | null;
  entryQuantity?: string | number | null;
  entryRate?: string | number | null;
  discountAmount?: string | number;
  cgstRate?: string | number;
  sgstRate?: string | number;
  igstRate?: string | number;
  taxRate?: string | number;
  /** GST plus cess. */
  taxAmount?: string | number;
  cessRate?: string | number;
  cessPerUnit?: string | number;
  cessAmount?: string | number;
  lineValue: string | number;
  product?: { id: string; productCode?: string; description?: string; isSerialised?: boolean };
  /** B3.7b: the serials this line shipped. */
  serialNumbers?: string[];
};

/** B3.5a: stock held for a line (dispatch module): `quantity` is still held, `reservedQuantity` what was reserved. */
export type SalesOrderReservation = { salesOrderItemId: string; quantity: string | number; reservedQuantity: string | number; status: 'OPEN' | 'RELEASED'; releaseReason: string | null };

export type SalesOrder = {
  /** MRP pricing: the line prices include GST (fixed when the order was made). */
  pricesIncludeTax?: boolean;
  customFields?: Record<string, unknown> | null;
  stockReservations?: SalesOrderReservation[];
  /** B3.5b: its delivery notes (dispatch module). */
  deliveryNotes?: { id: string; dnNumber: string; dnDate: string; status: 'DRAFT' | 'POSTED' | 'CANCELLED' }[];
  id: string;
  soNumber: string;
  orderDate: string;
  expectedDate?: string | null;
  customerId: string;
  shopId: string;
  status: string;
  remarks?: string | null;
  totalValue?: string | number | null;
  subtotalBeforeTax?: string | number | null;
  totalCgst?: string | number | null;
  totalSgst?: string | number | null;
  totalIgst?: string | number | null;
  totalCess?: string | number | null;
  taxAmount?: string | number | null;
  gstSupplyType?: 'INTRA_STATE' | 'INTER_STATE';
  /** Place of supply: the GST state code the goods go to. */
  placeOfSupply?: string | null;
  customer?: {
    id: string;
    customerCode?: string;
    customerName: string;
    taxId?: string | null;
    street?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  shop?: { id: string; shopName: string; shopNumber: string };
  items?: SalesOrderItem[];
  salesQuotation?: { id: string; quoteNumber: string } | null;
  /** Apps plan S14: invoices raised from this order. */
  invoices?: { id: string; invoiceNumber: string; invoiceDate: string; status: string; kind?: string; totalValue: string | number }[];
};

export type CreateSalesOrderPayload = {
  shopId?: string;
  orderDate?: string;
  expectedDate?: string;
  customerId: string;
  remarks?: string;
  items: Array<{
    productId: string;
    quantity: number;
    uom?: string;
    unitPrice: number;
    cgstRate?: number;
    sgstRate?: number;
    igstRate?: number;
    taxRate?: number;
    cessRate?: number;
    cessPerUnit?: number;
    discountAmount?: number;
  }>;
  gstSupplyType?: 'INTRA_STATE' | 'INTER_STATE';
  placeOfSupply?: string;
};

export type UpdateSalesOrderPayload = Partial<CreateSalesOrderPayload>;

const keys = {
  all: ['sales-orders'] as const,
  list: () => [...keys.all, 'list'] as const,
  detail: (id: string) => [...keys.all, 'detail', id] as const,
};

export function useSalesOrders(filters?: { customerId?: string; status?: string; customFieldFilter?: string }, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...keys.list(), filters?.customerId ?? 'all', filters?.status ?? 'all', filters?.customFieldFilter ?? ''],
    queryFn: async () => {
      // The page filters and searches client-side, so load every page.
      return fetchAllCursorPages<SalesOrder>('/sales-orders', {
        take: 100,
        customer_id: filters?.customerId,
        status: filters?.status,
        cf: filters?.customFieldFilter,
      });
    },
  });
}

export function useSalesOrder(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/sales-orders/${id}`);
      return res.data.data as SalesOrder;
    },
    enabled: enabled && !!id,
  });
}

export function useCreateSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateSalesOrderPayload) => {
      const res = await api.post('/sales-orders', payload);
      return res.data.data as SalesOrder;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useUpdateSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateSalesOrderPayload & { id: string }) => {
      const res = await api.patch(`/sales-orders/${id}`, payload);
      return res.data.data as SalesOrder;
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(variables.id) });
    },
  });
}

export function useDeleteSalesOrder() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/sales-orders/${id}`);
      return id;
    },
    optimistic: (id) => removeIn(keys.list(), id),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useConfirmSalesOrder() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-orders/${id}/confirm`);
      return res.data.data;
    },
    optimistic: (id) => patchIn(keys.all, id, { status: 'CONFIRMED' }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(id) });
    },
  });
}

export function useFulfillSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    /** B3.7b: `lines` gives a serialised line's serials. */
    mutationFn: async (arg: string | { id: string; lines?: { itemId: string; serialNumbers: string[] }[] }) => {
      const { id, lines } = typeof arg === 'string' ? { id: arg, lines: undefined } : arg;
      const res = await api.post(`/sales-orders/${id}/fulfill`, lines ? { lines } : {});
      return res.data.data;
    },
    onSuccess: (_data, arg) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(typeof arg === 'string' ? arg : arg.id) });
      qc.invalidateQueries({ queryKey: ['serial-numbers'] });
    },
  });
}

/** B3.5a: cancel a confirmed order nothing has shipped on or been invoiced against (releases its reserved stock). */
export function useCancelSalesOrder() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => (await api.post(`/sales-orders/${id}/cancel`)).data.data,
    optimistic: (id) => patchIn(keys.all, id, { status: 'CANCELLED' }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(id) });
    },
  });
}

/** B3.5a: close a part-shipped order short (releases the stock still reserved). */
export function useCloseSalesOrder() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => (await api.post(`/sales-orders/${id}/close`)).data.data,
    optimistic: (id) => patchIn(keys.all, id, { status: 'CLOSED' }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: keys.detail(id) });
    },
  });
}
