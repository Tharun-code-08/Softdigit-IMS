/**
 * GSTIN check (RET-04): 15 characters, a valid state code, the PAN pattern, an
 * entity number, a fixed `Z`, and the check character computed from the first
 * 14 (base-36, weights alternating 1 and 2, as published by GSTN).
 */
const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_PATTERN = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * Whether a tax id reads as an Indian GSTIN: a two-digit state code followed by a PAN (five letters, four digits, a
 * letter). The last three characters and the check character are not checked, so a GSTIN mistyped there still counts
 * as one, while a foreign tax id that merely starts with two digits (a Singapore UEN, a US EIN) does not.
 */
export function looksLikeGstin(raw: string | null | undefined): boolean {
  return /^\d{2}[A-Z]{5}\d{4}[A-Z]/.test((raw ?? '').replace(/\s+/g, '').toUpperCase());
}

export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARSET.indexOf(first14[i]);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET[(36 - (sum % 36)) % 36];
}

export function isValidGstin(raw: string | null | undefined): boolean {
  const gstin = raw?.trim().toUpperCase() ?? '';
  const match = GSTIN_PATTERN.exec(gstin);
  if (!match) return false;
  const state = Number(match[1]);
  // 01-38 are states and union territories; 97 other territory, 99 centre jurisdiction.
  if (!((state >= 1 && state <= 38) || state === 97 || state === 99)) return false;
  return gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}
