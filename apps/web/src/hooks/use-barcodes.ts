import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { editIn, patchIn, patchRow, removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type ScanAction =
  | 'LOOKUP'
  | 'GOODS_RECEIPT'
  | 'GOODS_ISSUE'
  | 'STOCK_COUNT'
  | 'SALES_ORDER'
  | 'PURCHASE_ORDER'
  | 'STOCK_TRANSFER';

export type BarcodeProduct = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number | string;
  sellingPrice: number | string;
  gstRate: number | string;
  isActive: boolean;
  barcodes: Array<{
    id: string;
    barcodeValue: string;
    barcodeType: string;
    isPrimary: boolean;
  }>;
};

export type ScanSource = 'WEB' | 'MOBILE' | 'USB_SCANNER' | 'CAMERA' | 'API';

export type BarcodeLookupResult =
  /** `unit` (B3.1d): the barcode is on one of the product's units (a box of 12); null for one stock unit. */
  | { found: true; barcode: string; duplicate: boolean; matchedType: string | null; unit?: { code: string; factor: number } | null; product: BarcodeProduct }
  | { found: false; barcode: string; duplicate: boolean; policy?: 'AUTO_CREATE' | 'ASK' | 'REJECT' };

export const barcodesKeys = {
  all: ['barcodes'] as const,
  list: (params: Record<string, any>) => [...barcodesKeys.all, 'list', params] as const,
};

export const companySettingsKeys = {
  all: ['company-settings'] as const,
  list: () => [...companySettingsKeys.all, 'list'] as const,
};

export async function lookupBarcode(
  code: string,
  action: ScanAction = 'LOOKUP',
  shopId?: string,
  source: ScanSource = 'WEB',
): Promise<BarcodeLookupResult> {
  // The API wraps its answer ({ success, data }); unwrapped, a scan found nothing (always "not registered").
  const res = await api.get('/barcodes/lookup', {
    params: { code, action, source, ...(shopId ? { shopId } : {}) },
  });
  return apiData<BarcodeLookupResult>(res);
}

export function useAttachBarcode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { productId: string; barcodeValue: string; barcodeType?: string; supplierId?: string; uomId?: string }) => {
      const { data } = await api.post(`/barcodes/products/${input.productId}`, {
        barcodeValue: input.barcodeValue,
        barcodeType: input.barcodeType,
        supplierId: input.supplierId,
        uomId: input.uomId,
      });
      return data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: barcodesKeys.all });
    },
  });
}

export function useBarcodeList(params: {
  search?: string;
  barcodeType?: string;
  supplierId?: string;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: barcodesKeys.list(params),
    queryFn: async () => {
      const { data } = await api.get('/barcodes', { params });
      const payload = (data as Record<string, unknown>);
      const resolved = Array.isArray(payload) ? { items: payload, total: payload.length, page: 1, limit: payload.length }
        : payload && typeof payload === 'object' && 'data' in payload
          ? payload.data as Record<string, unknown>
          : payload;
      const result = resolved as {
        items?: Array<{
          id: string;
          barcode: string;
          barcodeType: string;
          isPrimary: boolean;
          createdAt: string;
          product: { id: string; productCode: string; description: string };
          supplier?: { id: string; supplierName: string };
        }>;
        total?: number;
        page?: number;
        limit?: number;
      };
      return {
        items: Array.isArray(result?.items) ? result.items : [],
        total: result?.total ?? 0,
        page: result?.page ?? 1,
        limit: result?.limit ?? params.limit ?? 25,
      };
    },
  });
}

export function useUpdateBarcode() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: { barcodeType?: string; isPrimary?: boolean; supplierId?: string | null } }) => {
      const { data } = await api.patch(`/barcodes/${id}`, payload);
      return data;
    },
    optimistic: ({ id, payload }) => [
      { key: barcodesKeys.all, update: patchRow(id, { ...payload, isPrimary: undefined }) },
      ...(payload.isPrimary ? editIn<ProductBarcodeRow[]>([...barcodesKeys.all, 'product'], (rows) => (rows.some((r) => r.id === id) ? rows.map((r) => ({ ...r, isPrimary: r.id === id })) : rows)) : []),
    ],
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: barcodesKeys.all });
    },
  });
}

export function useDeleteBarcode() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const { data } = await api.delete(`/barcodes/${id}`);
      return data;
    },
    optimistic: (id) => removeIn(barcodesKeys.all, id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: barcodesKeys.all });
    },
  });
}

export function useCompanySettings() {
  return useQuery({
    queryKey: companySettingsKeys.list(),
    queryFn: async () => {
      const { data } = await api.get('/company-settings');
      const payload = data as Record<string, unknown>;
      const rows = Array.isArray(payload) ? payload
        : Array.isArray((payload as Record<string, unknown>)?.data) ? (payload as Record<string, unknown>).data
        : [];
      return rows as Array<{ key: string; value: string }>;
    },
  });
}

export function useUpdateCompanySetting() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      const { data } = await api.put(`/company-settings/${key}`, { value });
      return data;
    },
    optimistic: ({ key, value }) => patchIn(companySettingsKeys.list(), (row) => row.key === key, { value }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: companySettingsKeys.all });
    },
  });
}

export function useMarkInvalid() {
  return useMutation({
    mutationFn: async ({ code, shopId }: { code: string; shopId?: string }) => {
      const { data } = await api.post('/barcodes/mark-invalid', {
        code,
        source: 'WEB',
        ...(shopId ? { shopId } : {}),
      });
      return data;
    },
  });
}

/** B3.1d: a product's barcode; `uomId`/`uom` when it is on one of its units (a box). */
export type ProductBarcodeRow = { id: string; barcode: string; barcodeType: string; isPrimary: boolean; uomId: string | null; uom?: { id: string; code: string } | null };

export function useProductBarcodes(productId: string | null | undefined) {
  return useQuery({
    queryKey: [...barcodesKeys.all, 'product', productId],
    queryFn: async () => apiData<ProductBarcodeRow[]>(await api.get(`/barcodes/products/${productId}`)),
    enabled: !!productId,
  });
}

/** B3.1d: the product code and the unit (SKU-1-BOX) as an internal barcode on that unit. */
export function useGenerateUnitBarcode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, uomId }: { productId: string; uomId: string }) => apiData<ProductBarcodeRow>(await api.post(`/barcodes/products/${productId}/generate`, { uomId })),
    onSuccess: () => qc.invalidateQueries({ queryKey: barcodesKeys.all }),
  });
}
