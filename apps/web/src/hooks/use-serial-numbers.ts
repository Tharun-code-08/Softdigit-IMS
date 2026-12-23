import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

/** B3.7a: serial numbers of serialised products (`/serial-numbers`, serials module). */

export type SerialStatus = 'IN_STOCK' | 'SOLD' | 'RETURNED' | 'SCRAPPED' | 'ISSUED';
export const SERIAL_STATUS_LABEL: Record<SerialStatus, string> = { IN_STOCK: 'In stock', SOLD: 'Sold', RETURNED: 'Returned to supplier', SCRAPPED: 'Scrapped', ISSUED: 'Issued for use' };
export const SERIAL_EVENT_LABEL: Record<string, string> = {
  RECEIVED: 'Received',
  WARRANTY_SET: 'Warranty changed',
  SOLD: 'Sold',
  RETURNED_BY_CUSTOMER: 'Returned by the customer',
  RETURNED_TO_SUPPLIER: 'Returned to the supplier',
  SCRAPPED: 'Scrapped',
  ISSUED: 'Issued for use',
  TRANSFERRED: 'Moved to another shop',
  LOST_IN_COUNT: 'Missing in a stocktake',
  FOUND_IN_COUNT: 'Found in a stocktake',
};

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
  return useOptimisticMutation({
    mutationFn: async ({ id, ...body }: { id: string; warrantyEnd?: string | null; notes?: string }) => apiData<SerialNumber>(await api.patch(`/serial-numbers/${id}`, body)),
    optimistic: ({ id, ...input }) => patchIn(['serial-numbers'], id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['serial-numbers'] }),
  });
}


/**
 * B3.7d: the serials a stocktake line of a serialised product asks for, as the API checks them. After the post the
 * shop holds its stock now plus the counted difference (the count itself when nothing moved since the snapshot); when
 * that is fewer than the serials held, at least the difference must be named missing, otherwise up to the difference
 * may be named as found (optional).
 */
export function serialNeed(item: { countedQty: number; expectedQty?: number | null; serialTracked?: number; serialOnHand?: number }) {
  const counted = Number(item.countedQty);
  const expected = Number(item.expectedQty ?? counted);
  const after = Math.max(0, Math.floor(Number(item.serialOnHand ?? expected) + counted - expected));
  const tracked = item.serialTracked ?? 0;
  if (after < tracked) return { kind: 'missing' as const, need: tracked - after, extra: 0, after };
  return { kind: 'found' as const, need: 0, extra: after - tracked, after };
}
