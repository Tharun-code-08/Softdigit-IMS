/** A vault secret as a connection names it. */
export const secretRef = (name: string) => `{{secret:${name.trim()}}}`;

/** A time as the integration tables show it; "Never" when there is none. */
export function formatWhen(value: string | null | undefined): string {
  if (!value) return 'Never';
  return new Date(value).toLocaleString();
}
