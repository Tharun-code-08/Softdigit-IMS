import { clockOf } from '@/lib/kit/clock';
import { addDays, formatDate as writtenDay } from '@/lib/kit/dates';
import { exactRupees } from '@/lib/kit/rupees';

/** An API code such as PURCHASE_ORDER as text: "Purchase order". */
export function humanizeCode(code: string | null | undefined): string {
  const text = (code ?? '').trim().replace(/_/g, ' ').toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Codes inside a sentence as plain words: "Approved: GOODS_RECEIPT" → "Approved: goods receipt" (older notifications). */
export function plainCodes(text: string | null | undefined): string {
  return (text ?? '').replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, (code) => code.replace(/_/g, ' ').toLowerCase());
}

/** An amount in rupees as a bill has it, always with its paise: "₹12,34,567.00". The digits are written in lib/kit/rupees. */
export const formatCurrency = exactRupees;

/**
 * Format an amount in a document's currency. INR (or no currency) uses the
 * rupee sign; anything else is prefixed with its ISO code, e.g. "USD 1,234.50".
 */
export function formatMoney(value: number | string | null | undefined, currency?: string | null): string {
  const code = (currency ?? '').trim().toUpperCase();
  if (!code || code === 'INR') return formatCurrency(value);
  const num = typeof value === 'string' ? Number(value) : (value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return `${code} ${safe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const NO_DATE = '—';
const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;

/**
 * A moment, such as when something was created, posted or reversed, as the day it was in the company: "2 Jan 2027". With its
 * time it is `stampText` (lib/kit/clock).
 */
export function instantText(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return NO_DATE;
  const moment = new Date(value);
  return Number.isNaN(moment.getTime()) ? String(value) : writtenDay(clockOf(moment).date);
}

/**
 * The day on a document, such as that of a bill or when it is due: "2 Jan 2027". It is the same day everywhere, so no clock is
 * asked. The server sends it as 2027-01-02 or as 2027-01-02T00:00:00.000Z, which looks like a moment: the field says which of the two
 * it is, and a moment goes to `instantText`. So does a number, as no day is sent as one.
 */
export function dayText(value: string | number | null | undefined): string {
  if (typeof value === 'number') return instantText(value);
  if (!value) return NO_DATE;
  const day = value.slice(0, 10);
  return isDay(day) ? writtenDay(day) : value;
}
/** The name under which the pages know `dayText`. */
export const formatDate = dayText;
