/**
 * Normalises a phone number to E.164 ("+919876543210"). Bare 10-digit Indian mobile
 * numbers (and 0- or 91-prefixed forms) get +91; numbers that start with "+" keep their
 * country code. Null when the input cannot be a phone number.
 */
export function toE164(raw: string, defaultCountryCode = '91'): string | null {
  const text = String(raw ?? '').trim();
  const digits = text.replace(/\D/g, '');
  let e164: string;
  if (text.startsWith('+')) e164 = `+${digits}`;
  else if (digits.length === 10) e164 = `+${defaultCountryCode}${digits}`;
  else if (digits.length === 11 && digits.startsWith('0')) e164 = `+${defaultCountryCode}${digits.slice(1)}`;
  else if (digits.length === 12 && digits.startsWith(defaultCountryCode)) e164 = `+${digits}`;
  else return null;
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) return null;
  // Indian mobile numbers start with 6-9.
  if (e164.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(e164)) return null;
  return e164;
}

/** "+91••••••3210": enough for the person to recognise their number. */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 3)}${'•'.repeat(Math.max(0, e164.length - 7))}${e164.slice(-4)}`;
}
