import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { productKeys } from '@/lib/query-keys';
import { queryClient } from '@/lib/query-client';
import { fetchProduct, productKeys as productCacheKeys } from '@/hooks/use-products';
import { scanAdds, type ScanAdd, type ScanLookup } from '@/lib/scan-add';
import { findSavedProductByCode, isNetworkError } from '@/lib/saved-products';
import { idempotencyHeaders } from '@/lib/save-once';

/** Product shape returned by GET /barcodes/lookup (LOOKUP_PRODUCT_SELECT on the API). */
export type ScannedProduct = {
  id: string;
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  isActive: boolean;
  isSerialised?: boolean;
  isTemplate?: boolean;
  gstRate?: number | string;
};

export type BarcodeLookupResult = ScanLookup<ScannedProduct>;

/**
 * Resolve a scanned code to a product. The server normalizes the code, logs
 * the scan, flags duplicate fires (same user + code within its window), and
 * falls back to a productCode match for products without registered barcodes.
 */
export async function lookupBarcode(code: string, shopId?: string): Promise<BarcodeLookupResult> {
  try {
    const res = await api.get('/barcodes/lookup', {
      params: { code, source: 'CAMERA', ...(shopId ? { shopId } : {}) },
    });
    const data = unwrapData<Record<string, unknown>>(res.data) as unknown as BarcodeLookupResult;
    return data;
  } catch (err) {
    // Offline: match the code against product codes saved on the device, as
    // the server does for products without a registered barcode. Registered
    // barcodes are not stored locally, so those still need the server.
    if (isNetworkError(err)) {
      const product = findSavedProductByCode(queryClient, code);
      if (product) return { found: true, barcode: code, duplicate: false, product };
    }
    throw err;
  }
}

/** Whether the product only groups sizes or colours: the scan answer does not say, its page does. */
async function isVariantParent(productId: string): Promise<boolean> {
  try {
    const product = await queryClient.fetchQuery({ queryKey: productCacheKeys.detail(productId), queryFn: () => fetchProduct(productId), staleTime: 5 * 60_000 });
    return !!product.isTemplate;
  } catch {
    // No signal: let the scan through, the server checks the document.
    return false;
  }
}

/**
 * Looks a scanned code up and says what it adds to a document (lib/scan-add). Use this on every screen
 * that scans onto lines: pack barcodes add their pieces; variant parents and switched-off products
 * are refused.
 */
export async function scanForDocument(code: string, shopId?: string): Promise<ScanAdd<ScannedProduct>> {
  const result = await lookupBarcode(code, shopId);
  if (result.duplicate || !result.found || !result.product.isActive) return scanAdds(result);
  return scanAdds(result, result.product.isTemplate ?? (await isVariantParent(result.product.id)));
}

/** Attach an additional barcode to an existing product (multi-barcode support). */
export function useLinkBarcode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ productId, barcode, supplierId }: { productId: string; barcode: string; supplierId?: string }) => {
      const res = await api.post(`/barcodes/products/${productId}`, {
        barcodeValue: barcode,
        supplierId,
      });
      return unwrapData(res.data);
    },
    onSuccess: (_data, { productId }) => {
      qc.invalidateQueries({ queryKey: productKeys.detail(productId) });
      qc.invalidateQueries({ queryKey: ['barcodes'] });
    },
  });
}

export type QuickCreateProductPayload = {
  productCode: string;
  description: string;
  uom: string;
  category: string;
  purchasePrice: number;
  sellingPrice: number;
  shopId: string;
  /** Left out, the server suggests it from the name and category. */
  gstRate?: number;
};

/** Minimal product creation for the scan-intake flow (no opening stock). */
export function useQuickCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: QuickCreateProductPayload }) => {
      const { shopId, ...product } = body;
      const res = await api.post(
        '/products',
        { ...product, isActive: true, plants: [{ shopId, openingStock: 0, minStockLevel: 0 }] },
        { headers: idempotencyHeaders(key) },
      );
      return unwrapData(res.data) as ScannedProduct;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: productKeys.all });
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
    queryKey: ['barcodes', 'list', params],
    queryFn: async () => {
      const res = await api.get('/barcodes', { params });
      return unwrapData(res.data) as {
        items: Array<{
          id: string;
          barcode: string;
          barcodeType: string;
          isPrimary: boolean;
          createdAt: string;
          product: { id: string; productCode: string; description: string };
          supplier?: { id: string; supplierName: string };
        }>;
        total: number;
        page: number;
        limit: number;
      };
    },
  });
}

export type ProductBarcodeRow = {
  id: string;
  barcode: string;
  barcodeType: string;
  isPrimary: boolean;
  supplier?: { id: string; supplierName: string } | null;
};

/** All barcodes registered to one product (primary first). */
export function useProductBarcodes(productId: string) {
  return useQuery({
    queryKey: ['barcodes', 'product', productId],
    queryFn: async () => {
      const res = await api.get(`/barcodes/products/${productId}`);
      const rows = unwrapData(res.data);
      return (Array.isArray(rows) ? rows : []) as ProductBarcodeRow[];
    },
    enabled: !!productId,
  });
}

export function useDeleteBarcode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/barcodes/${id}`);
      return unwrapData(res.data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['barcodes'] });
    },
  });
}

export function useMarkInvalid() {
  return useMutation({
    mutationFn: async ({ code, shopId }: { code: string; shopId?: string }) => {
      const res = await api.post('/barcodes/mark-invalid', {
        code,
        source: 'CAMERA',
        ...(shopId ? { shopId } : {}),
      });
      return unwrapData(res.data);
    },
  });
}
