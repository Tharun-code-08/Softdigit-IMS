import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, draftRow, useOptimisticMutation } from '@/lib/optimistic';

/** B3.1: units of measure (`/uoms`) and a product's other units (`/products/:id/units`). */

export type Uom = { id: string; code: string; name: string; wholeNumber: boolean; isActive: boolean };
export type ProductUnit = { uomId: string; factor: string | number; isPurchaseDefault: boolean; isSalesDefault: boolean; uom: Uom };
/** A unit the product converts to with no setup (kg <-> g, l <-> ml), with the stock units one holds. */
export type BuiltInUnit = { code: string; name: string; factor: number };
export type ProductUnits = { productId: string; stockUnit: string; units: ProductUnit[]; builtIn?: BuiltInUnit[] };
export type ProductUnitInput = { uomId: string; factor: number; isPurchaseDefault: boolean; isSalesDefault: boolean };

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useUoms() {
  const tenant = useTenant();
  return useQuery({ queryKey: ['uoms', tenant], queryFn: async () => apiData<Uom[]>(await api.get('/uoms')), staleTime: 5 * 60_000 });
}

export function useProductUnits(productId: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['product-units', tenant, productId],
    queryFn: async () => apiData<ProductUnits>(await api.get(`/products/${productId}/units`)),
    enabled: !!productId,
    staleTime: 60_000,
  });
}

export function useCreateUom() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (input: { code: string; name: string; wholeNumber: boolean }) => apiData<Uom>(await api.post('/uoms', input)),
    optimistic: (input) => addIn(['uoms'], draftRow({ isActive: true, ...input })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['uoms'] }),
  });
}

export function useAddStandardUoms() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => apiData<{ added: number; units: Uom[] }>(await api.post('/uoms/standard')),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['uoms'] }),
  });
}

export function useSaveProductUnits() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, units }: { productId: string; units: ProductUnitInput[] }) => apiData<ProductUnits>(await api.put(`/products/${productId}/units`, { units })),
    onSuccess: (_data, { productId }) => qc.invalidateQueries({ queryKey: ['product-units'], predicate: (q) => q.queryKey.includes(productId) }),
  });
}

/** "1 BOX = 12 PCS". */
export function unitLine(code: string, factor: string | number, stockUnit: string) {
  return `1 ${code} = ${Number(factor).toLocaleString('en-IN', { maximumFractionDigits: 6 })} ${stockUnit}`;
}
