import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { barcodeLookup } from '@/contracts/product';
import { usePagedList } from '@/hooks/use-paged-list';
import { fetchProduct } from '@/hooks/use-products';
import { answerOf } from '@/lib/answer-check';
import { cleanBarcode } from '@/lib/barcode-clean';
import { unwrapData } from '@/lib/envelope';
import { linkOnce, type LinkEnd } from '@/lib/link-once';
import { barcodeKeys, productKeys } from '@/lib/query-keys';
import { queryClient } from '@/lib/query-client';
import { notHere, scanAdds, type NotHere, type ScanAdd, type ScanLookup } from '@/lib/scan-add';
import { findSavedProductByCode, isNetworkError } from '@/lib/saved-products';
import { findCode, productOf, withRow, type CodeFound } from '@/lib/work-copy';
import { workCopy } from '@/lib/work-copy-store';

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

/** The code as it was found in the work copy, in the words of the server's answer. Its stock is left out, as it can be old and the server says none either. */
function foundHere(barcode: string, { product, pack }: Extract<CodeFound, { kind: 'found' }>): BarcodeLookupResult {
  const { stockByShop: _byShop, totalStock: _total, currentStock: _current, plants: _plants, ...found } = productOf(product);
  return { found: true, barcode, duplicate: false, product: found, ...(pack === undefined ? {} : { unit: pack ?? { code: '', factor: 0, isUnknown: true } }) };
}

/** A code that the phone knows as well as the server does: read less than a day ago, and nothing of it was changed on this phone since. Else null. */
async function lookupHere(code: string): Promise<BarcodeLookupResult | null> {
  await workCopy.open();
  const barcode = cleanBarcode(code);
  if (!barcode || !workCopy.isNew('products') || !workCopy.isNew('codes')) return null;
  const found = findCode(barcode, workCopy.all(), { isExact: true });
  return found.kind === 'found' && found.pack !== null ? foundHere(barcode, found) : null;
}

/** What the phone has of a code when the server does not answer: in the work copy, also an older one, and in the lists that were read, where only the codes of the products themselves stand. */
async function lookupWithoutAnswer(code: string, { withCopy }: { withCopy: boolean }): Promise<BarcodeLookupResult | null> {
  const barcode = cleanBarcode(code);
  if (!barcode) return null;
  if (withCopy) {
    await workCopy.open();
    const found = findCode(barcode, workCopy.all(), { isExact: false });
    if (found.kind !== 'nowhere') return found.kind === 'found' ? foundHere(barcode, found) : null;
  }
  const product = findSavedProductByCode(queryClient, barcode);
  return product ? { found: true, barcode, duplicate: false, product } : null;
}

/**
 * Resolve a scanned code to a product. The server normalizes the code, logs
 * the scan, flags duplicate fires (same user + code within its window), and
 * falls back to a productCode match for products without registered barcodes.
 * `withCopy` false: without an answer no barcode of the work copy counts, as the price there can be days old. A product is still
 * found by its own code, among all that the phone has.
 */
export async function lookupBarcode(code: string, shopId?: string, { withCopy = true }: { withCopy?: boolean } = {}): Promise<BarcodeLookupResult> {
  try {
    const res = await api.get('/barcodes/lookup', {
      params: { code, source: 'CAMERA', ...(shopId ? { shopId } : {}) },
    });
    return answerOf(barcodeLookup, res.data) as unknown as BarcodeLookupResult;
  } catch (err) {
    const found = isNetworkError(err) ? await lookupWithoutAnswer(code, { withCopy }) : null;
    if (!found) throw err;
    return found;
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
 *
 * `phoneFirst`, for receipts, issues and counts: what the work copy knows is answered at once, also with a signal, with a
 * name and a purchase price that can be a day old. Without an answer there is one more end, `not-here`. The till leaves it
 * out, as its price must be that of now. `places`: the decimals of a quantity, where they can be more than three.
 */
export async function scanForDocument(code: string, shopId: string | undefined, options: { phoneFirst: true; places?: number }): Promise<ScanAdd<ScannedProduct> | NotHere>;
export async function scanForDocument(code: string, shopId?: string): Promise<ScanAdd<ScannedProduct>>;
export async function scanForDocument(code: string, shopId?: string, { phoneFirst = false, places }: { phoneFirst?: boolean; places?: number } = {}): Promise<ScanAdd<ScannedProduct> | NotHere> {
  const here = phoneFirst ? await lookupHere(code) : null;
  if (here) return scanAdds(here, undefined, places);
  let result: BarcodeLookupResult;
  try {
    result = await lookupBarcode(code, shopId, { withCopy: phoneFirst });
  } catch (error) {
    if (phoneFirst && isNetworkError(error)) return notHere(cleanBarcode(code) ?? code);
    throw error;
  }
  if (result.duplicate || !result.found || !result.product.isActive) return scanAdds(result, undefined, places);
  return scanAdds(result, result.product.isTemplate ?? (await isVariantParent(result.product.id)), places);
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

/** A code that was given on this phone is found here at once. */
async function rememberCode(productId: string, raw: string): Promise<void> {
  const code = cleanBarcode(raw);
  if (code) await workCopy.change('codes', (rows) => withRow(rows, { code, productId }, (row) => row.code));
}

/** Gives a product one more code. The code as the server reads it: that of the look-up. */
export async function linkBarcode(productId: string, code: string): Promise<LinkEnd> {
  const end = await linkOnce(productId, code, {
    link: (id, barcodeValue) => api.post(`/barcodes/products/${id}`, { barcodeValue }),
    codesOf: async (id) => (await fetchProductBarcodes(id)).map(({ barcode }) => barcode),
  });
  if (end.end === 'linked') void rememberCode(productId, code);
  void refreshBarcodes();
  return end;
}
/** Makes a barcode of the code of the product, to print on labels, or one of its pack: that of its unit `uomId`. Asking twice gives the same one. */
export async function barcodeFromCode(productId: string, uomId?: string): Promise<void> {
  try {
    await api.post(`/barcodes/products/${productId}/generate`, uomId ? { uomId } : {});
  } finally {
    void workCopy.markOld('codes');
  }
}
/** The others of the product are not its main one any more. */
export const makeMainBarcode = (id: string) => api.patch(`/barcodes/${id}`, { isPrimary: true });
export async function removeBarcode(id: string): Promise<void> {
  try {
    await api.delete(`/barcodes/${id}`);
  } finally {
    // Also after a lost answer: the phone would go on finding its product by it.
    void workCopy.markOld('codes');
  }
}
/** Writes down that the code is no product, for whoever looks after the codes. */
export const reportWrongCode = (code: string, shopId: string) => api.post('/barcodes/mark-invalid', { code, source: 'CAMERA', ...(shopId ? { shopId } : {}) });
