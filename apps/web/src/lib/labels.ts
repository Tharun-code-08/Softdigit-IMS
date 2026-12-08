/** SNAKE_CASE (or any case) enum value as a sentence-case label: PARTIALLY_PAID → "Partially paid". */
export function humanizeEnum(value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback;
  const words = value.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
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
