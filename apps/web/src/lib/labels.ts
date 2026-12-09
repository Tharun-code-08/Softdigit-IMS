/** SNAKE_CASE (or any case) enum value as a sentence-case label: PARTIALLY_PAID → "Partially paid". */
export function humanizeEnum(value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback;
  const words = value.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return keepAcronyms(words.charAt(0).toUpperCase() + words.slice(1));
}

/** Abbreviations that stay in capitals inside a sentence-case label ("Gst summary" → "GST summary"). */
const ACRONYMS = ['GST', 'CGST', 'SGST', 'IGST', 'UTGST', 'TDS', 'TCS', 'HSN', 'SAC', 'GSTIN', 'PAN', 'SKU', 'PO', 'GR', 'GI', 'RFQ', 'POS', 'UOM', 'MRP', 'INR', 'ID', 'KPI', 'CSV', 'PDF', 'API', 'SMS', 'OTP', 'IRN', 'ITC', 'LUT'];
const ACRONYM_PATTERN = new RegExp(String.raw`\b(${ACRONYMS.join('|')})\b`, 'gi');

/** Puts known abbreviations back in capitals in a label that was lower-cased. */
export function keepAcronyms(label: string): string {
  return label.replace(ACRONYM_PATTERN, (match) => match.toUpperCase());
}

/** A label from a map, falling back to humanizeEnum for values the map doesn't know yet. */
export function labelFor(map: Record<string, string>, value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback;
  return map[value] ?? humanizeEnum(value, fallback);
}

export const PROVIDER_LABELS: Record<string, string> = {
  GOOGLE_DRIVE: 'Google Drive',
  LOCAL: 'Local download',
  S3: 'Cloud storage',
  SMTP: 'SMTP',
  SES: 'Amazon SES',
};
