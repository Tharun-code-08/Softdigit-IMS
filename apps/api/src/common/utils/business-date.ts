/**
 * Business dates: the calendar date a tenant is living in, not the UTC date.
 *
 * Document dates (`@db.Date` columns), numbering buckets and accounting
 * periods must follow the tenant's own calendar. Taking the UTC date of
 * `new Date()` puts a sale made at 02:00 IST on 1 April into 31 March, which
 * is the wrong month, the wrong numbering bucket and the wrong fiscal year.
 */

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
/** India's financial year runs April to March. */
export const DEFAULT_FISCAL_YEAR_START_MONTH = 4;

export type CalendarDate = { year: number; month: number; day: number };

export type FiscalYear = {
  /** Calendar year the fiscal year starts in (2026 for 2026-27). */
  startYear: number;
  /** Calendar year it ends in; equal to startYear when it starts in January. */
  endYear: number;
  /** First day, as a UTC-midnight date. */
  start: Date;
  /** Last day, as a UTC-midnight date. */
  end: Date;
  /** "2026-27", or "2026" for a January-December year. */
  label: string;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

/** True when `timeZone` is an IANA zone this runtime knows. */
export function isValidTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  // Asking whether a zone is known is slow, and one that has a formatter is.
  const known = formatters.get(timeZone);
  if (known) return known;
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** The calendar date of `instant` in `timeZone` (an unknown zone falls back to the default). */
export function calendarDateIn(instant: Date, timeZone: string = DEFAULT_TIME_ZONE): CalendarDate {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const pick = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

/** A calendar date as the UTC-midnight `Date` that Prisma writes to a `@db.Date` column. */
export function toDateOnly(date: CalendarDate): Date {
  return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

/** Today's (or `instant`'s) business date for a tenant, ready for a `@db.Date` column. */
export function businessDate(instant: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): Date {
  return toDateOnly(calendarDateIn(instant, timeZone));
}

/** The fiscal year a calendar date falls in, for a year starting in `startMonth` (1-12). */
export function fiscalYearOf(date: CalendarDate, startMonth: number = DEFAULT_FISCAL_YEAR_START_MONTH): FiscalYear {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new RangeError(`Fiscal year start month must be 1-12, got ${startMonth}`);
  }
  const startYear = date.month >= startMonth ? date.year : date.year - 1;
  const endYear = startMonth === 1 ? startYear : startYear + 1;
  const start = new Date(Date.UTC(startYear, startMonth - 1, 1));
  // The day before the next fiscal year starts.
  const end = new Date(Date.UTC(startYear + 1, startMonth - 1, 0));
  const label = startMonth === 1 ? String(startYear) : `${startYear}-${String(endYear % 100).padStart(2, '0')}`;
  return { startYear, endYear, start, end, label };
}

const clocks = new Map<string, Intl.DateTimeFormat>();

function clockOf(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** How far the clocks of a time zone are ahead of UTC at an instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(clockOf(timeZone).formatToParts(new Date(instant)).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant;
}

/** What the clocks show, as if it were a time in UTC. */
const shownTime = (day: string, minutes: number) => Date.parse(`${day}T00:00:00.000Z`) + minutes * 60_000;

/** Asking the clocks is slow, and the days of a whole company ask for the same few times again and again. */
const foundInstants = new Map<string, number>();
const MOST_FOUND = 20_000;

/**
 * The instant at which the clocks of a time zone show `minutes` after midnight on a calendar day (YYYY-MM-DD). Not midnight
 * plus the minutes: on the day of a clock change that can be an hour off. A time that the clocks skip is as much later.
 */
export function instantIn(day: string, minutes: number, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const asked = `${timeZone} ${day} ${minutes}`;
  const found = foundInstants.get(asked) ?? findInstant(day, minutes, timeZone);
  if (foundInstants.size >= MOST_FOUND) foundInstants.clear();
  foundInstants.set(asked, found);
  return new Date(found);
}

function findInstant(day: string, minutes: number, timeZone: string): number {
  const utc = shownTime(day, minutes);
  // Twice: the first guess can lie on the other side of a clock change.
  const first = utc - offsetAt(utc, timeZone);
  const second = utc - offsetAt(first, timeZone);
  const isShown = second + offsetAt(second, timeZone) === utc;
  return isShown ? second : Math.max(first, second);
}

/** Every such instant, the earliest first: two for a time that the clocks show twice because they are set back. */
export function instantsIn(day: string, minutes: number, timeZone: string = DEFAULT_TIME_ZONE): Date[] {
  const utc = shownTime(day, minutes);
  // As the clocks stand the day before and the day after.
  const shown = [-1, 1].map((side) => utc - offsetAt(utc + side * 24 * 3600_000, timeZone)).filter((instant) => instant + offsetAt(instant, timeZone) === utc);
  return shown.length ? [...new Set(shown)].sort((a, b) => a - b).map((instant) => new Date(instant)) : [instantIn(day, minutes, timeZone)];
}

/** The instant a calendar day (YYYY-MM-DD) begins in a time zone. */
export const startOfDayIn = (day: string, timeZone: string = DEFAULT_TIME_ZONE): Date => instantIn(day, 0, timeZone);
