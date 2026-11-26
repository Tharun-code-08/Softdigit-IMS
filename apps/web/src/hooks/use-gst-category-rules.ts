import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { GstCategoryRules } from '@/lib/gst-category';
import { dashboardKeys } from '@/hooks/use-dashboard';
import { productKeys } from '@/hooks/use-products';

export const gstCategoryKeys = {
  rules: ['gst-category', 'rules'] as const,
  preview: ['gst-category', 'preview'] as const,
};

/** The GST-by-category rule tables (fetched once; they only change with a release). */
export function useGstCategoryRules(enabled = true) {
  return useQuery({
    queryKey: gstCategoryKeys.rules,
    queryFn: async () => apiData<GstCategoryRules>(await api.get('/products/gst-category-rules')),
    enabled,
    staleTime: Infinity,
    retry: 1,
  });
}

export type GstCategoryChange = {
  id: string;
  productCode: string;
  description: string;
  category: string;
  from: number;
  to: number;
  label: string;
};

export type GstCategoryApplyResult = {
  dryRun: boolean;
  total: number;
  changed: number;
  unchanged: number;
  changes: GstCategoryChange[];
};

export async function applyGstCategoryRules(dryRun: boolean): Promise<GstCategoryApplyResult> {
  return apiData<GstCategoryApplyResult>(await api.post('/products/gst-rates/apply-category-rules', { dryRun }));
}

/** Preview (dry run) of what "GST by category" would change. */
export function useGstCategoryPreview(enabled: boolean) {
  return useQuery({
    queryKey: gstCategoryKeys.preview,
    queryFn: () => applyGstCategoryRules(true),
    enabled,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Overwrite every product's GST % with the category rate. */
export function useApplyGstCategoryRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => applyGstCategoryRules(false),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: productKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}
