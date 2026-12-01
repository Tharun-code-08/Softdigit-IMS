/**
 * A drawer count against the cash the server expects (mobile 3.1): positive when over, negative when short, null
 * until a valid count is typed. Shown before saving; the server works out and keeps the real difference.
 */
export function cashDifference(expected: string | number, counted: string): number | null {
  const text = counted.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return (Math.round(Number(text) * 100) - Math.round(Number(expected) * 100)) / 100;
}
