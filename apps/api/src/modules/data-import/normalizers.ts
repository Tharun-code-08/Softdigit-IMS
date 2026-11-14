/**
 * Cell normalisation: turns spreadsheet text into typed values, or explains why
 * it cannot. Pure functions, so every rule is unit-tested on its own.
 */
export type Normalized<T> = { ok: true; value: T } | { ok: false; code: string; message: string; suggestion?: string };

const ok = <T>(value: T): Normalized<T> => ({ ok: true, value });
const fail = (code: string, message: string, suggestion?: string): Normalized<never> => ({ ok: false, code, message, suggestion });

/** Text that a spreadsheet would run as a formula when the data is exported again. */
export function isFormulaLike(value: string): boolean {
  return /^[=+@\t\r]/.test(value) || /^-[^\d.\s]/.test(value);
}

/** Trims, collapses whitespace and strips control characters. */
export function cleanText(raw: string | undefined | null): string {
  return (raw ?? '')
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeText(raw: string, maxLength = 255): Normalized<string> {
  const value = cleanText(raw);
  if (isFormulaLike(value)) {
    return fail('FORMULA_INJECTION', 'The value starts with a character spreadsheets treat as a formula', 'Remove the leading =, +, - or @');
  }
  if (value.length > maxLength) return fail('VALUE_TOO_LONG', `The value is longer than ${maxLength} characters`, `Shorten it to ${maxLength} characters`);
  return ok(value);
}

/** Codes are upper-cased-insensitive identifiers: letters, digits and - _ / . space. */
export function normalizeCode(raw: string, maxLength = 50): Normalized<string> {
  const text = normalizeText(raw, maxLength);
  if (!text.ok) return text;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._\-/&()]*$/u.test(text.value)) {
    return fail('INVALID_CODE', 'Codes may only contain letters, digits, spaces and . _ - / & ( )', 'Remove other symbols from the code');
  }
  return text;
}

/**
 * Numbers as people write them: thousands separators, currency symbols,
 * accounting negatives "(12.50)". Rejects anything else, including Excel errors.
 */
export function normalizeDecimal(raw: string, opts: { scale?: number; min?: number; max?: number; allowNegative?: boolean } = {}): Normalized<number> {
  const scale = opts.scale ?? 2;
  const value = cleanText(raw);
  if (value.startsWith('#')) return fail('INVALID_NUMBER', `"${value}" is a spreadsheet error, not a number`, 'Fix the formula in the source sheet');
  let text = value.replace(/[₹$€£¥]|\b(?:INR|USD|EUR|GBP|Rs\.?)\b/gi, '').replace(/\s/g, '');
  let negative = false;
  const paren = /^\((.*)\)$/.exec(text);
  if (paren) {
    negative = true;
    text = paren[1];
  }
  // 1,234.56 style. A comma followed by exactly 1-2 digits at the end is a decimal comma (1.234,56).
  if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(text) || /^-?\d+,\d{1,2}$/.test(text)) {
    text = text.replace(/\./g, '').replace(',', '.');
  } else {
    text = text.replace(/,/g, '');
  }
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return fail('INVALID_NUMBER', `"${value}" is not a number`, 'Enter a plain number such as 1250.50');
  let number = Number(text);
  if (!Number.isFinite(number)) return fail('INVALID_NUMBER', `"${value}" is not a number`);
  if (negative) number = -number;
  if (number < 0 && !opts.allowNegative) return fail('NEGATIVE_VALUE', 'The value cannot be negative', 'Enter zero or a positive number');
  const factor = 10 ** scale;
  const rounded = Math.round(number * factor) / factor;
  if (Math.abs(rounded - number) > 1e-9 * Math.max(1, Math.abs(number))) {
    return fail('TOO_MANY_DECIMALS', `The value has more than ${scale} decimal places`, `Round it to ${scale} decimal places`);
  }
  if (opts.min !== undefined && rounded < opts.min) return fail('VALUE_OUT_OF_RANGE', `The value must be at least ${opts.min}`);
  if (opts.max !== undefined && rounded > opts.max) return fail('VALUE_OUT_OF_RANGE', `The value must be at most ${opts.max}`);
  return ok(rounded);
}

/** Dates as ISO (yyyy-mm-dd), day-first d/m/yyyy or d-m-yyyy, or an Excel serial number. */
export function normalizeDate(raw: string): Normalized<string> {
  const value = cleanText(raw);
  let y: number;
  let m: number;
  let d: number;
  let match: RegExpExecArray | null;
  if ((match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(value))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value))) {
    // Day first, as written in India and most of the world.
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if (/^\d{4,5}(\.\d+)?$/.test(value)) {
    // Excel serial date (1900 system): day 25569 is 1970-01-01.
    const serial = Math.floor(Number(value));
    if (serial < 1 || serial > 2958465) return fail('INVALID_DATE', `"${value}" is not a date`);
    const date = new Date(Math.round((serial - 25569) * 86400 * 1000));
    [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  } else {
    return fail('INVALID_DATE', `"${value}" is not a date`, 'Use yyyy-mm-dd, for example 2026-03-31');
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d || y < 1900 || y > 2999) {
    return fail('INVALID_DATE', `"${value}" is not a real calendar date`, 'Use yyyy-mm-dd, for example 2026-03-31');
  }
  return ok(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
}

const EMAIL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normalizeEmail(raw: string): Normalized<string> {
  const value = cleanText(raw).toLowerCase();
  if (value.length > 254 || !EMAIL_PATTERN.test(value) || value.includes('..')) {
    return fail('INVALID_EMAIL', `"${cleanText(raw)}" is not a valid email address`, 'Use the form name@example.com');
  }
  return ok(value);
}

/** Phone numbers: 7-15 digits (E.164), optional leading +, common separators removed. */
export function normalizePhone(raw: string): Normalized<string> {
  const value = cleanText(raw);
  if (!/^\+?[\d\s().-]+$/.test(value)) return fail('INVALID_PHONE', `"${value}" is not a phone number`, 'Use digits only, optionally starting with +');
  const plus = value.startsWith('+');
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return fail('INVALID_PHONE', `"${value}" has ${digits.length} digits; a phone number has 7 to 15`, 'Include the full number with area or country code');
  }
  return ok(plus ? `+${digits}` : digits);
}

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1', 'active', 'taxable']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', 'inactive', 'non taxable', 'exempt']);

export function normalizeBoolean(raw: string): Normalized<boolean> {
  const value = cleanText(raw).toLowerCase();
  if (TRUE_WORDS.has(value)) return ok(true);
  if (FALSE_WORDS.has(value)) return ok(false);
  return fail('INVALID_BOOLEAN', `"${cleanText(raw)}" is not yes or no`, 'Use Yes or No');
}

export function normalizeEnum(raw: string, values: readonly string[]): Normalized<string> {
  const value = cleanText(raw).toLowerCase().replace(/[_-]+/g, ' ');
  const match = values.find((v) => v.toLowerCase() === value);
  if (!match) return fail('INVALID_VALUE', `"${cleanText(raw)}" is not one of: ${values.join(', ')}`, `Use one of: ${values.join(', ')}`);
  return ok(match);
}

export function normalizeCurrency(raw: string): Normalized<string> {
  const value = cleanText(raw).toUpperCase();
  if (!/^[A-Z]{3}$/.test(value)) return fail('INVALID_CURRENCY', `"${cleanText(raw)}" is not a three-letter currency code`, 'Use an ISO code such as INR');
  return ok(value);
}

/** Today's date (yyyy-mm-dd) in a time zone, for "not in the future" checks. */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
