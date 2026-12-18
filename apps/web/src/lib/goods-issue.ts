export const ISSUE_TYPES = [
  'Usage',
  'Sales Order',
  'Production',
  'Maintenance',
  'Transfer',
  'Damage',
  'Others',
] as const;

/**
 * The standard Usage reason: what was issued, and the date and time it was
 * entered. Auto-filled so the clerk doesn't have to type it.
 */
export function buildUsageReason(at: Date = new Date()): string {
  const date = at.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  return `Usage of the stock on ${date} and ${time}`;
}

export type IssueType = (typeof ISSUE_TYPES)[number];

export function formatGiDate(value?: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Display label for issue reason / type column */
export function issueTypeLabel(reason: string): string {
  const trimmed = reason?.trim() ?? '';
  if (!trimmed) return '—';
  if (trimmed === 'Retail sales') return 'Sales Order';
  if (trimmed === 'OTHERS' || trimmed === 'Others') return 'Others';
  return trimmed;
}

/** Parse SO or other reference stored in remarks */
export function parseGiReference(remarks?: string | null): string {
  if (!remarks) return '—';
  const ref = remarks.match(/Reference:\s*(\S+)/i);
  if (ref?.[1]) return ref[1];
  const so = remarks.match(/\b(SO-\d+)\b/i);
  if (so?.[1]) return so[1];
  return '—';
}

export function buildGiRemarks(reference: string | undefined, notes: string): string {
  const parts: string[] = [];
  if (reference?.trim()) parts.push(`Reference: ${reference.trim()}`);
  if (notes.trim()) parts.push(notes.trim());
  return parts.join('\n');
}

/**
 * Batch numbers typed on the lines, as one remarks line ("Batch: SKU-1 B-17; SKU-2 B-9").
 * Goods issue lines have no batch column yet, so the remarks keep what was entered
 * instead of dropping it.
 */
export function buildBatchRemark(lines: Array<{ productId: string; productLabel: string; batch: string }>): string {
  const entries = lines
    .filter((line) => line.productId && line.batch.trim())
    .map((line) => `${line.productLabel.split(' — ')[0]?.trim() || line.productId} ${line.batch.trim()}`);
  return entries.length ? `Batch: ${entries.join('; ')}` : '';
}
