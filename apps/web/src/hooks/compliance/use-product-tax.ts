import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { productKeys } from '@/hooks/use-products';

/** Product tax (Compliance): each product's HSN code, own GST rate and tax preference. */

export type TaxPreference = 'TAXABLE' | 'NON_TAXABLE';
export type GstRateSource = 'LINE' | 'HSN' | 'PRODUCT' | 'NONE';

export type ProductTaxRow = {
  id: string;
  productCode: string;
  description: string;
  category: string;
  hsnCode: string | null;
  /** The product's own rate, in percent. */
  gstRate: number;
  taxPreference: TaxPreference;
  isActive: boolean;
  /** What a document charges: the HSN rate from GST setup when there is one, else the product's own rate. */
  effectiveGstRate: string;
  gstRateSource: GstRateSource;
};

export type ProductTaxList = {
  items: ProductTaxRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
  summary: { missingHsn: number };
};

export type ProductTaxQuery = { search: string; missingHsn: boolean; page: number };

export type ProductTaxChange = { hsnCode?: string | null; gstRate?: number; taxPreference?: TaxPreference };

export const productTaxKeys = { all: ['compliance', 'product-tax'] as const };

export const PRODUCT_TAX_PAGE_SIZE = 25;

export function useProductTax(query: ProductTaxQuery) {
  return useQuery({
    queryKey: [...productTaxKeys.all, query.search, query.missingHsn, query.page],
    queryFn: async () => {
      const params: Record<string, string | number | boolean> = { page: query.page, limit: PRODUCT_TAX_PAGE_SIZE };
      if (query.search.trim()) params.search = query.search.trim();
      if (query.missingHsn) params.missingHsn = true;
      return apiData<ProductTaxList>(await api.get('/accounting/tax/product-tax', { params }));
    },
    placeholderData: keepPreviousData,
  });
}

export function useUpdateProductTax() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, change }: { id: string; change: ProductTaxChange }) =>
      apiData<ProductTaxRow>(await api.patch(`/accounting/tax/product-tax/${id}`, change)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: productTaxKeys.all });
      void queryClient.invalidateQueries({ queryKey: productKeys.all });
    },
  });
}
