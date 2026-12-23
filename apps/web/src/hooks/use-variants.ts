import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, addRow, draftRow, useOptimisticMutation, withinRow } from '@/lib/optimistic';

/** B3.2: attributes products vary by (`/product-attributes`), and a product's variants (`/products/:id/variants`). */

export type AttributeValue = { id: string; value: string; code: string };
export type ProductAttribute = { id: string; name: string; values: AttributeValue[] };
export type VariantValue = { attribute: { id: string; name: string }; value: { id: string; value: string; code: string; sortOrder?: number } };
/** `stock` (B3.2b): in the shop asked for, else across the person's shops. */
export type VariantRow = { id: string; productCode: string; description: string; isActive: boolean; sellingPrice: string | number; purchasePrice?: string | number; stock?: number; variantValues: VariantValue[] };
export type ProductVariants = {
  productId: string;
  isTemplate: boolean;
  template: { id: string; productCode: string; description: string } | null;
  values: VariantValue[];
  variants: VariantRow[];
  created?: number;
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useAttributes() {
  const tenant = useTenant();
  return useQuery({ queryKey: ['product-attributes', tenant], queryFn: async () => apiData<ProductAttribute[]>(await api.get('/product-attributes')), staleTime: 60_000 });
}

/** `shopId` (B3.2b): each variant's stock in that shop. */
export function useProductVariants(productId: string | null | undefined, shopId?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['product-variants', tenant, productId, shopId ?? null],
    queryFn: async () => apiData<ProductVariants>(await api.get(`/products/${productId}/variants${shopId ? `?shop_id=${encodeURIComponent(shopId)}` : ''}`)),
    enabled: !!productId,
  });
}

export function useCreateAttribute() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (input: { name: string; values: { value: string }[] }) => apiData<ProductAttribute>(await api.post('/product-attributes', input)),
    optimistic: ({ name, values }) => addIn(['product-attributes'], draftRow({ name, values: values.map(({ value }) => draftRow({ value, code: '' })) })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['product-attributes'] }),
  });
}

export function useAddAttributeValues() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, values }: { id: string; values: { value: string }[] }) => apiData<ProductAttribute>(await api.post(`/product-attributes/${id}/values`, { values })),
    optimistic: ({ id, values }) =>
      values.map(({ value }) => ({ key: ['product-attributes'], update: withinRow(id, 'values', addRow(draftRow({ value, code: '' }))) })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['product-attributes'] }),
  });
}

export function useGenerateVariants() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, attributes }: { productId: string; attributes: { attributeId: string; valueIds: string[] }[] }) =>
      apiData<ProductVariants>(await api.post(`/products/${productId}/variants/generate`, { attributes })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['product-variants'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

/** "Size S, Colour Red". */
export const variantLabel = (values: VariantValue[]) => values.map((v) => `${v.attribute.name} ${v.value.value}`).join(', ');
