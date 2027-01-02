import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { barcodeLookup } from '@/contracts/product';
import { usePagedList } from '@/hooks/use-paged-list';
import { fetchProduct } from '@/hooks/use-products';
import { answerOf } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { linkOnce, type LinkEnd } from '@/lib/link-once';
import { barcodeKeys, productKeys } from '@/lib/query-keys';
import { queryClient } from '@/lib/query-client';
import { scanAdds, type ScanAdd, type ScanLookup } from '@/lib/scan-add';
import { findSavedProductByCode, isNetworkError } from '@/lib/saved-products';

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
  /** Not from an older server. */
  mrp?: number | string | null;
  expiryTracking?: 'NONE' | 'OPTIONAL' | 'MANDATORY';
  thumbnailUrl?: string | null;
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
    return answerOf(barcodeLookup, res.data) as unknown as BarcodeLookupResult;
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
    const product = await queryClient.fetchQuery({ queryKey: productKeys.detail(productId), queryFn: () => fetchProduct(productId), staleTime: 5 * 60_000 });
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

export type ProductBarcodeRow = {
  id: string;
  barcode: string;
  barcodeType: string;
  isPrimary: boolean;
  supplier?: { id: string; supplierName: string } | null;
  /** It stands on a pack: one of the product's other units. */
  uom?: { id: string; code: string } | null;
};
/** A code in the list of all of them, with its product. */
export type BarcodeRow = ProductBarcodeRow & { product: { id: string; productCode: string; description: string } };

async function fetchProductBarcodes(productId: string): Promise<ProductBarcodeRow[]> {
  const rows = unwrapData<unknown>((await api.get(`/barcodes/products/${productId}`)).data);
  return Array.isArray(rows) ? (rows as ProductBarcodeRow[]) : [];
}

/** All codes of one product, the main one first. */
export function useProductBarcodes(productId: string) {
  return useQuery({ queryKey: barcodeKeys.ofProduct(productId), queryFn: () => fetchProductBarcodes(productId), enabled: !!productId });
}

/** The codes of every product, page by page. */
export function useBarcodeList(search: string | undefined) {
  return usePagedList<BarcodeRow>({
    queryKey: [...barcodeKeys.list({ search }), 'pages'],
    path: '/barcodes',
    params: { search },
    map: (raw) => raw as BarcodeRow,
    rowId: (row) => row.id,
  });
}

/** After the codes of a product have changed. */
export const refreshBarcodes = (): Promise<void> => queryClient.invalidateQueries({ queryKey: barcodeKeys.all });

/** Gives a product one more code. The code as the server reads it: that of the look-up. */
export async function linkBarcode(productId: string, code: string): Promise<LinkEnd> {
  const end = await linkOnce(productId, code, {
    link: (id, barcodeValue) => api.post(`/barcodes/products/${id}`, { barcodeValue }),
    codesOf: async (id) => (await fetchProductBarcodes(id)).map(({ barcode }) => barcode),
  });
  void refreshBarcodes();
  return end;
}
/** Makes a barcode of the code of the product, to print on labels. Asking twice gives the same one. */
export const barcodeFromCode = (productId: string) => api.post(`/barcodes/products/${productId}/generate`, {});
/** The others of the product are not its main one any more. */
export const makeMainBarcode = (id: string) => api.patch(`/barcodes/${id}`, { isPrimary: true });
export const removeBarcode = (id: string) => api.delete(`/barcodes/${id}`);
/** Writes down that the code is no product, for whoever looks after the codes. */
export const reportWrongCode = (code: string, shopId: string) => api.post('/barcodes/mark-invalid', { code, source: 'CAMERA', ...(shopId ? { shopId } : {}) });
