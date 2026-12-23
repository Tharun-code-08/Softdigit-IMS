import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { apiData } from '@/lib/api-data';
import { addIn, draftRow, patchIn, useOptimisticMutation } from '@/lib/optimistic';

export type StorageLocation = {
  id: string;
  shopId: string;
  code: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  shop?: {
    id: string;
    shopNumber?: string;
    shopName?: string;
  } | null;
};

const keys = {
  all: ['storage-locations'] as const,
  list: (tenant?: string | null, shopId?: string) =>
    [...keys.all, 'list', tenant ?? 'anon', shopId ?? 'all'] as const,
};

function currentTenantKey() {
  const user = useAuthStore.getState().user;
  return user?.companyId ?? user?.id ?? 'anon';
}

function extractStorageLocationRows(payload: unknown): StorageLocation[] {
  if (Array.isArray(payload)) return payload as StorageLocation[];
  if (!payload || typeof payload !== 'object') return [];
  const source = payload as { data?: unknown; items?: unknown[] };
  if (Array.isArray(source.items)) return source.items as StorageLocation[];
  if (Array.isArray(source.data)) return source.data as StorageLocation[];
  return [];
}

export function useStorageLocations(shopId?: string) {
  const tenant = currentTenantKey();
  return useQuery({
    queryKey: keys.list(tenant, shopId),
    queryFn: async () => {
      const res = await api.get('/storage-locations', {
        params: shopId ? { shop_id: shopId } : undefined,
      });
      return extractStorageLocationRows(apiData(res));
    },
  });
}

export function useCreateStorageLocation() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (payload: Partial<StorageLocation>) => {
      const res = await api.post('/storage-locations', payload);
      return res.data.data as StorageLocation;
    },
    optimistic: (payload) => {
      const row = draftRow({ shopId: '', code: '', name: '', isActive: true, ...payload });
      return [...addIn(keys.list(currentTenantKey()), row), ...(payload.shopId ? addIn(keys.list(currentTenantKey(), payload.shopId), row) : [])];
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useUpdateStorageLocation() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, ...payload }: Partial<StorageLocation> & { id: string }) => {
      const res = await api.patch(`/storage-locations/${id}`, payload);
      return res.data.data as StorageLocation;
    },
    optimistic: ({ id, ...input }) => patchIn(keys.all, id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useDeleteStorageLocation() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/storage-locations/${id}`);
      return res.data.data;
    },
    optimistic: (id) => patchIn(keys.all, id, { isActive: false }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

