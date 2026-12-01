/** An API code such as PURCHASE_ORDER as text: "Purchase order". */
export function humanizeCode(code: string | null | undefined): string {
  const text = (code ?? '').trim().replace(/_/g, ' ').toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Codes inside a sentence as plain words: "Approved: GOODS_RECEIPT" → "Approved: goods receipt" (older notifications). */
export function plainCodes(text: string | null | undefined): string {
  return (text ?? '').replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (code) => code.replace(/_/g, ' ').toLowerCase());
}

/** Format an INR amount with Indian digit grouping (12,34,567.00). Falls back if Intl is limited. */
export function formatCurrency(value: number | string | null | undefined): string {
  const num = typeof value === 'string' ? Number(value) : (value ?? 0);
  if (!Number.isFinite(num)) return '₹0.00';
  try {
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  } catch {
    return `₹${num.toFixed(2)}`;
  }
}

/**
 * Format an amount in a document's currency. INR (or no currency) uses the
 * rupee sign; anything else is prefixed with its ISO code, e.g. "USD 1,234.50".
 */
export function formatMoney(value: number | string | null | undefined, currency?: string | null): string {
  const code = (currency ?? '').trim().toUpperCase();
  if (!code || code === 'INR') return formatCurrency(value);
  const num = typeof value === 'string' ? Number(value) : (value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  let text: string;
  try {
    text = safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    text = safe.toFixed(2);
  }
  return `${code} ${text}`;
}

/** Format an ISO date string or epoch-ms number into a readable date. */
export function formatDate(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  try {
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return String(value);
  }
}
