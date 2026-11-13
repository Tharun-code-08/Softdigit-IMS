/**
 * The device's local calendar date as YYYY-MM-DD. `toISOString()` gives the
 * UTC date, which is still yesterday in India until 05:30.
 */
export function localDateString(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** True for a real calendar date typed as YYYY-MM-DD (rejects 2026-02-30, 2026-13-01, 1/2/26). */
export function isValidDateString(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}
