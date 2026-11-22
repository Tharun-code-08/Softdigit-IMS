import { ValidateBy, type ValidationOptions } from 'class-validator';
import { normalizeSpaces } from '../../common/utils/normalize';

/**
 * Canonical unit-of-measure spelling: trimmed, single-spaced, lower case. The
 * product form offers lower-case codes (pcs, kg, l, ...) while older records and
 * imports carry upper-case ones (PCS, KG); storing one spelling keeps the form's
 * select and the stored value in step. GST unit codes are looked up
 * case-insensitively (uqcFor), so the case change never alters a filing.
 */
export function normalizeUom(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return normalizeSpaces(value).toLowerCase();
}

/** Trimmed string, or undefined when blank. Other values pass through for the validators. */
export function trimToUndefined(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

const EXPIRY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(T.+)?$/;

/**
 * The calendar day of an expiry date given as `YYYY-MM-DD` or as a full ISO
 * timestamp (`2027-12-31T00:00:00.000Z`), as `YYYY-MM-DD`. The day written in
 * the value is the one kept, so a timestamp with an offset does not shift it.
 * Null when the value is not a real calendar date.
 */
export function expiryDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = EXPIRY_PATTERN.exec(value.trim());
  if (!match) return null;
  const [, y, m, d, time] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  if (time && Number.isNaN(new Date(value.trim()).getTime())) return null;
  return `${y}-${m}-${d}`;
}

/** Expiry date as `YYYY-MM-DD` or a full ISO timestamp naming a real calendar day. */
export function IsExpiryDate(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isExpiryDate',
      validator: {
        validate: (value: unknown) => expiryDay(value) !== null,
        defaultMessage: () => '$property must be a date in YYYY-MM-DD format',
      },
    },
    options,
  );
}
