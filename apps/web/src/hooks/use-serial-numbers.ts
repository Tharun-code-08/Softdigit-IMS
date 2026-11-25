import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** B3.7a: serial numbers of serialised products (`/serial-numbers`, serials module). */

export type SerialStatus = 'IN_STOCK' | 'SOLD' | 'RETURNED' | 'SCRAPPED';
export const SERIAL_STATUS_LABEL: Record<SerialStatus, string> = { IN_STOCK: 'In stock', SOLD: 'Sold', RETURNED: 'Returned to supplier', SCRAPPED: 'Scrapped' };
export const SERIAL_EVENT_LABEL: Record<string, string> = { RECEIVED: 'Received', WARRANTY_SET: 'Warranty changed', SOLD: 'Sold', RETURNED: 'Returned', SCRAPPED: 'Scrapped', TRANSFERRED: 'Moved' };

export type SerialNumber = {
  id: string;
  serial: string;
  status: SerialStatus;
  product: { id: string; productCode: string; description: string };
  shop: { id: string; shopName: string };
  storageLocation: { id: string; code: string; name: string } | null;
  receipt: { id: string; grNumber: string; grDate: string; supplierName: string } | null;
  warrantyEnd: string | null;
  /** B3.7b: who it was sold to, and when. */
  customer?: { id: string; customerName: string } | null;
  soldOn?: string | null;
  notes: string | null;
  updatedAt: string;
  events?: { id: string; event: string; status: SerialStatus; documentType: string | null; documentId: string | null; documentNumber: string | null; notes: string | null; createdAt: string }[];
};

/** Serials typed one per line (or separated by commas), blanks dropped. */
export function splitSerials(text: string | undefined | null): string[] {
  return (text ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useSerialNumbers(filters: { q?: string; status?: string; productId?: string; shopId?: string }, enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['serial-numbers', tenant, 'list', filters],
    queryFn: async () =>
      apiData<SerialNumber[]>(
        await api.get('/serial-numbers', {
          params: { q: filters.q || undefined, status: filters.status || undefined, product_id: filters.productId || undefined, shop_id: filters.shopId || undefined },
        }),
      ),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSerialNumber(id: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['serial-numbers', tenant, 'one', id],
    queryFn: async () => apiData<SerialNumber>(await api.get(`/serial-numbers/${id}`)),
    enabled: Boolean(id),
  });
}

export function useUpdateSerialNumber() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: { id: string; warrantyEnd?: string | null; notes?: string }) => apiData<SerialNumber>(await api.patch(`/serial-numbers/${id}`, body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['serial-numbers'] }),
  });
}
