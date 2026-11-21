/**
 * Imports (accounting roadmap slice 9.4), as the API decides them: a supplier outside India has no Indian GSTIN and a
 * country that is not India, and a bill is an import when it is in a foreign currency or from such a supplier, unless
 * the bill says otherwise.
 */

const INDIA = new Set(['india', 'in', 'ind', 'bharat', 'republic of india']);
/** An Indian GSTIN as the API reads one: a state code and a PAN. A foreign tax id starting with digits (a UEN, an EIN) is not one. */
const GSTIN_START = /^\d{2}[A-Z]{5}\d{4}[A-Z]/;

export function supplierAbroad(supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  if (!supplier || GSTIN_START.test((supplier.taxId ?? '').replace(/\s+/g, '').toUpperCase())) return false;
  const country = (supplier.country ?? '').trim().toLowerCase().replace(/\./g, '');
  return country !== '' && !INDIA.has(country);
}

/** Whether a bill is an import: as chosen on it (null when not chosen), else by its currency and supplier. */
export function billIsImport(chosen: boolean | null, foreignCurrency: boolean, supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  return chosen ?? (foreignCurrency || supplierAbroad(supplier));
}
