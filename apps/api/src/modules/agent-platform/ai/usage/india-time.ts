/**
 * AI limits (a person's allowance, a company's quota) follow India time. Asia/Kolkata is UTC+05:30 all year (no daylight
 * saving), so a fixed offset is exact; it is hard-coded on purpose, not taken from the server's or the user's time zone.
 */
export const ALLOWANCE_TZ = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60_000;

/** Midnight at the start of the India calendar day containing `now`, as an instant. */
export function allowanceDayStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS);
}

/** Midnight on the 1st of the month containing `now`, India time, as an instant. */
export function allowanceMonthStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);
}

/** Midnight on the 1st of the next month, India time: when the allowance starts again. */
export function allowanceNextMonthStart(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() + 1, 1) - IST_OFFSET_MS);
}
