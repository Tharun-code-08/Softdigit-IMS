/**
 * A foreign-currency document's amounts carry its currency in lists (accounting 6.1b, 6.1c). Only a document with a
 * rate is foreign to the books: older invoices may say USD (the column's old default) while their amounts are in the
 * base currency.
 */
export function foreignPrefix(doc: { currency?: string | null; fxRateUsed?: string | number | null }): string {
  return doc.fxRateUsed != null && doc.currency ? `${doc.currency} ` : '';
}
