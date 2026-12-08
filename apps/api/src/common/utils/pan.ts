/** PAN: five letters, four digits, a letter. */
export function isValidPan(raw: string | null | undefined): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test((raw ?? '').trim().toUpperCase());
}
