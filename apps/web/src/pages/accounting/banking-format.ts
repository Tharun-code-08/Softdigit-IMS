/** Formatting shared by the banking pages. */

export const money = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A date the API sends as midnight UTC (a calendar date), shown as 05 Nov 2026. */
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

/** An account number with all but its last four digits hidden. */
export const masked = (n: string) => (n.length > 4 ? `•••• ${n.slice(-4)}` : n);
