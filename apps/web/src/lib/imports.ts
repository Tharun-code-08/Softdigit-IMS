/**
 * Imports (accounting roadmap slice 9.4), as the API decides them: a supplier outside India has no Indian GSTIN and a
 * country that is not India, and a bill is an import when it is in a foreign currency or from such a supplier, unless
 * the bill says otherwise.
 */

const INDIA = new Set(['india', 'in', 'ind', 'bharat', 'republic of india']);
const GSTIN_STATE = /^\d{2}/;

export function supplierAbroad(supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  if (!supplier || GSTIN_STATE.test((supplier.taxId ?? '').trim())) return false;
  const country = (supplier.country ?? '').trim().toLowerCase().replace(/\./g, '');
  return country !== '' && !INDIA.has(country);
}

/** Whether a bill is an import: as chosen on it (null when not chosen), else by its currency and supplier. */
export function billIsImport(chosen: boolean | null, foreignCurrency: boolean, supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  return chosen ?? (foreignCurrency || supplierAbroad(supplier));
}
