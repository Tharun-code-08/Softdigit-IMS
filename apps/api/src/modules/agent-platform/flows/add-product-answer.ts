import type { AddProductPrefill, OfferContext } from './add-product-form.service';

/** The product the form described, with every value checked against what the form offered. */
export type AddProductAnswer = {
  name: string;
  category: string;
  brand?: string;
  unit: string;
  sellingPrice: number;
  purchasePrice: number;
  gstRate: number;
  hsnCode?: string;
  warehouseId: string;
  /** Only when the person chose one (the server picks a warehouse's only location itself). */
  storageLocationId?: string;
  openingStock: number;
};

export type AnswerCheck = { ok: true; value: AddProductAnswer } | { ok: false; problems: string[]; prefill: AddProductPrefill };

const MAX_AMOUNT = 1_000_000_000;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** A non-negative amount from text such as "450", "1,250.50" or "₹ 380": null when it is not one. */
export function amount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT ? Math.round(v * 10_000) / 10_000 : null;
  const cleaned = text(v).replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n <= MAX_AMOUNT ? n : null;
}

/**
 * Checks what the form sent. Dropdown values must be ones the form offered (when it recorded what it offered): a made-up
 * category, unit, GST rate or warehouse is refused, however it got there. The database is asked again afterwards for what
 * only it knows (the warehouse is the person's to use; the location belongs to it).
 *
 * On a problem, `prefill` carries back every value that was fine so the form can be opened again with the answers kept.
 */
export function checkAddProductAnswer(raw: Record<string, unknown>, offered: OfferContext | null): AnswerCheck {
  const problems: string[] = [];
  const prefill: AddProductPrefill = {};

  const name = text(raw.name);
  if (name.length < 2) problems.push('Product name is required (at least 2 letters).');
  else if (name.length > 200) problems.push('Product name is too long (200 letters at most).');
  else prefill.name = name;

  const category = offered ? offered.categories.find((c) => c.toLowerCase() === text(raw.category).toLowerCase()) : text(raw.category) || undefined;
  if (!category) problems.push('Choose a category from the list.');
  else prefill.category = category;

  const brand = text(raw.brand);
  if (brand.length > 120) problems.push('Brand is too long (120 letters at most).');
  else if (brand) prefill.brand = brand;

  const unit = offered ? offered.units.find((u) => u.toUpperCase() === text(raw.unit).toUpperCase()) : text(raw.unit).toUpperCase() || undefined;
  if (!unit) problems.push('Choose a unit from the list.');
  else prefill.unit = unit;

  const sellingPrice = amount(raw.selling_price);
  if (sellingPrice === null) problems.push('Selling price must be a number, 0 or more.');
  else prefill.sellingPrice = sellingPrice;

  const purchasePrice = amount(raw.purchase_price);
  if (purchasePrice === null) problems.push('Purchase price must be a number, 0 or more.');
  else prefill.purchasePrice = purchasePrice;

  const gstText = text(raw.gst_rate);
  const gstRate = gstText === '' ? null : Number(gstText);
  if (gstRate === null || !Number.isFinite(gstRate) || (offered && !offered.gst.includes(String(gstRate)))) problems.push('Choose a GST rate from the list.');
  else prefill.gstRate = gstRate;

  const hsn = text(raw.hsn_code);
  if (hsn && !/^\d{4,8}$/.test(hsn)) problems.push('HSN code must be 4 to 8 digits.');
  else if (hsn) prefill.hsnCode = hsn;

  const warehouseId = text(raw.warehouse);
  if (!warehouseId || (offered && !offered.warehouses.includes(warehouseId))) problems.push('Choose a warehouse from the list.');
  else prefill.warehouseId = warehouseId;

  const storageText = text(raw.storage_location);
  // "none" is the placeholder shown when a warehouse has no location: it is no choice.
  const storageLocationId = storageText && storageText !== 'none' ? storageText : undefined;
  if (storageLocationId && offered && !offered.locations.includes(storageLocationId)) problems.push('Choose a storage location from the list.');

  const openingText = text(raw.opening_stock);
  const openingStock = openingText === '' ? 0 : amount(openingText);
  if (openingStock === null) problems.push('Opening stock must be a number, 0 or more.');
  else prefill.openingStock = openingStock;

  if (problems.length > 0 || sellingPrice === null || purchasePrice === null || openingStock === null || !category || !unit || gstRate === null) {
    return { ok: false, problems, prefill };
  }
  return {
    ok: true,
    value: { name, category, ...(brand ? { brand } : {}), unit, sellingPrice, purchasePrice, gstRate, ...(hsn ? { hsnCode: hsn } : {}), warehouseId, ...(storageLocationId ? { storageLocationId } : {}), openingStock },
  };
}
