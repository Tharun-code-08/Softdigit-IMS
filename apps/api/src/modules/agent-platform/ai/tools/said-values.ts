import { businessToday } from './business-date';
import { ToolRefusal } from './tool-refusal';

/** Figures and dates as people write them and models pass them on: "10 pcs", "1,000", "₹8.50", "28.12.26", "yesterday". */

/** A number from a number or its text; null when there is none. A minus sign is kept, so a rule about it can still say no. */
export function saidNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.length > 60) return null;
  const m = /^\s*(?:₹|rs\.?|inr)?\s*(-?\d[\d,]*(?:\.\d+)?|-?\.\d+)\s*(?:\/-)?\s*(?:[\p{L}\p{M}./]+)?\s*$/iu.exec(value);
  return m ? Number(m[1]!.replace(/,/g, '')) : null;
}

/** The unit written behind a quantity ("10 pcs"), when the unit was not given on its own. */
export function saidUnit(quantity: unknown, unit: unknown): string | null {
  if (typeof unit === 'string' && unit.trim()) return unit.trim().slice(0, 20);
  const m = typeof quantity === 'string' && quantity.length <= 60 ? /\d\s*([\p{L}\p{M}]{1,20})\.?\s*$/u.exec(quantity) : null;
  return m ? m[1]! : null;
}

/** A price and what it is for: "₹45/kg" is 45 for a kg, "₹50 per 100 g" is 0.5 for a g; `per` is null when it does not say. */
export function saidRate(value: unknown): { rate: number | null; per: string | null } {
  if (typeof value === 'string' && value.length <= 60) {
    const m = /^\s*(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:\/-)?\s*(?:\/|per\b)\s*(\d[\d,]*(?:\.\d+)?)?\s*([\p{L}\p{M}]{1,15})\.?\s*$/iu.exec(value);
    if (m) return { rate: Number(m[1]!.replace(/,/g, '')) / (m[2] ? Number(m[2].replace(/,/g, '')) || 1 : 1), per: m[3]! };
  }
  return { rate: saidNumber(value), per: null };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number): string | null => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
};
const year = (raw: string) => (raw.length === 2 ? 2000 + Number(raw) : Number(raw));

/** YYYY-MM-DD from a date as written (day first, as in India), "today" or "yesterday"; null when it is not one. */
export function saidDate(value: unknown, today = businessToday()): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const text = value.trim().toLowerCase();
  if (/^(?:today|aaj|innaikku|indru)$/.test(text)) return today;
  if (/^(?:yesterday|nethu|netru)$/.test(text)) return new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:t.*)?$/.exec(text);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[./ -](\d{1,2})[./ -](\d{4}|\d{2})$/.exec(text);
  if (m) return iso(year(m[3]!), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})(?:st|nd|rd|th)?[ .-]*([a-z]{3})[a-z]*\.?[ ,.-]*(\d{4}|\d{2})?$/.exec(text);
  if (m && MONTHS.includes(m[2]!)) return iso(m[3] ? year(m[3]) : Number(today.slice(0, 4)), MONTHS.indexOf(m[2]!) + 1, Number(m[1]));
  return null;
}

/** An expiry as printed on a pack: a date, or a month ("12/2028", "Dec 2028"), which means its last day. */
export function saidExpiry(value: unknown): string | null {
  const day = saidDate(value);
  if (day) return day;
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  const m = /^(\d{1,2})[./-](\d{4}|\d{2})$/.exec(text) ?? /^([a-z]{3})[a-z]*[ .'-]*(\d{4}|\d{2})$/.exec(text) ?? null;
  const back = m ? null : /^(\d{4})-(\d{1,2})$/.exec(text);
  const month = back ? Number(back[2]) : m ? (/\d/.test(m[1]!) ? Number(m[1]) : MONTHS.indexOf(m[1]!) + 1) : 0;
  if (month < 1 || month > 12) return null;
  return new Date(Date.UTC(back ? Number(back[1]) : year(m![2]!), month, 0)).toISOString().slice(0, 10);
}

/** The document's date: today when none was given; refused in words when it is not a date or lies ahead. */
export function documentDate(value: unknown, what: string): string {
  const today = businessToday();
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return today;
  const date = saidDate(value, today);
  if (!date) throw new ToolRefusal(`${what} "${String(value).slice(0, 40)}" is not a date. Write it as YYYY-MM-DD.`);
  if (date > today) throw new ToolRefusal(`${what} ${date} is in the future: it must be today or earlier.`);
  return date;
}
