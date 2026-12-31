/**
 * Adding a product on the phone: what is typed, checked in plain words, and the request the server takes
 * (POST /products). The server checks again (unique code, HSN, GST rate, plan limits).
 */
import { GST_RATES } from '@/lib/gst';

export type ProductForm = {
  name: string;
  code: string;
  unit: string;
  category: string;
  sellingPrice: string;
  purchasePrice: string;
  /** Empty: none is sent, and the server suggests one from the name and category. */
  gstRate: string;
  hsnCode: string;
  openingStock: string;
  minStock: string;
  /** Needed (server rule) when there is opening stock. */
  batchNumber: string;
  /** YYYY-MM-DD; needed (server rule) when there is opening stock. */
  expiryDate: string;
};

export const emptyProduct: ProductForm = { name: '', code: '', unit: 'pcs', category: '', sellingPrice: '', purchasePrice: '', gstRate: '', hsnCode: '', openingStock: '0', minStock: '', batchNumber: 'OPENING', expiryDate: '' };

export const UNITS = ['pcs', 'kg', 'g', 'ltr', 'ml', 'm', 'box', 'pack', 'dozen'] as const;

/** A code from the name: "Blue gel pen 0.5" → "BLUE-GEL-PEN-05" (letters, digits and dashes, at most 30). */
export function suggestCode(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 -]/g, '')
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .join('-')
    .slice(0, 30)
    .replace(/-+$/, '');
}

const amount = (value: string): number | null => {
  const text = value.trim().replace(/,/g, '');
  if (!text) return null;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : Number.NaN;
};
const quantity = (value: string): number | null => {
  const text = value.trim();
  if (!text) return null;
  return /^\d+(\.\d{1,3})?$/.test(text) ? Number(text) : Number.NaN;
};

export type ProductBody = {
  productCode: string;
  description: string;
  uom: string;
  category: string;
  sellingPrice: number;
  purchasePrice: number;
  gstRate?: number;
  hsnCode?: string;
  plants: { shopId: string; openingStock: number; minStockLevel?: number; batchNumber?: string; expiryDate?: string }[];
};

export function productBody(form: ProductForm, shopId: string, rates: readonly string[] = GST_RATES): { body: ProductBody; problem: null } | { body: null; problem: string } {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2) return { body: null, problem: 'Enter the product name.' };
  const code = (form.code.trim() || suggestCode(name)).toUpperCase();
  if (!/^[A-Z0-9_-]{1,40}$/.test(code)) return { body: null, problem: 'The code uses letters, digits, dashes or underscores (up to 40).' };
  const unit = form.unit.trim();
  if (!unit) return { body: null, problem: 'Choose the unit.' };
  const category = form.category.trim();
  if (!category) return { body: null, problem: 'Enter a category (for example Stationery).' };
  const selling = amount(form.sellingPrice);
  if (selling === null || !Number.isFinite(selling)) return { body: null, problem: 'Enter the selling price (at most 2 decimals).' };
  const purchase = amount(form.purchasePrice);
  if (purchase !== null && !Number.isFinite(purchase)) return { body: null, problem: 'Enter the purchase price as a number.' };
  if (form.gstRate && !rates.includes(form.gstRate)) return { body: null, problem: 'Choose the GST rate.' };
  const hsn = form.hsnCode.trim();
  if (hsn && !/^\d{4}(\d{2}){0,2}$/.test(hsn)) return { body: null, problem: 'The HSN code is 4, 6 or 8 digits.' };
  if (!shopId) return { body: null, problem: 'Choose the shop.' };
  const opening = quantity(form.openingStock) ?? 0;
  if (!Number.isFinite(opening)) return { body: null, problem: 'Enter the opening stock as a number (at most 3 decimals).' };
  const min = quantity(form.minStock);
  if (min !== null && !Number.isFinite(min)) return { body: null, problem: 'Enter the low-stock level as a number.' };
  // The opening stock's batch and expiry are optional (most goods never expire); what is given is checked.
  const batch = form.batchNumber.trim();
  const expiry = form.expiryDate.trim();
  if (opening > 0) {
    if (batch.length > 60) return { body: null, problem: 'The batch number is at most 60 characters.' };
    if (expiry && (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || Number.isNaN(Date.parse(expiry)))) return { body: null, problem: 'Enter the expiry date as YYYY-MM-DD, or leave it empty.' };
  }
  return {
    body: {
      productCode: code,
      description: name,
      uom: unit,
      category,
      sellingPrice: selling,
      purchasePrice: purchase ?? 0,
      ...(form.gstRate ? { gstRate: Number(form.gstRate) } : {}),
      ...(hsn ? { hsnCode: hsn } : {}),
      plants: [{ shopId, openingStock: opening, ...(min !== null ? { minStockLevel: min } : {}), ...(opening > 0 && batch ? { batchNumber: batch } : {}), ...(opening > 0 && expiry ? { expiryDate: expiry } : {}) }],
    },
    problem: null,
  };
}
