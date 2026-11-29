/**
 * Report and statement periods on the phone (mobile roadmap 2.2). Dates are plain `YYYY-MM-DD`
 * strings, as the server takes them. The financial year starts in `fyStartMonth` (1–12; India's is
 * April, the default when the workspace's own setting is not readable).
 */
export type PeriodKind = 'this-month' | 'last-month' | 'this-quarter' | 'this-fy' | 'custom';
export type DateRange = { from: string; to: string };

export const DEFAULT_FY_START_MONTH = 4;

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function isDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m);
}

/** Today on this phone as `YYYY-MM-DD`. */
export function todayString(now = new Date()): string {
  return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

/** The financial year that `date` falls in. */
export function fiscalYear(date: string, fyStartMonth = DEFAULT_FY_START_MONTH): DateRange {
  const [y, m] = parts(date);
  const startYear = m >= fyStartMonth ? y : y - 1;
  const endMonth = fyStartMonth === 1 ? 12 : fyStartMonth - 1;
  const endYear = fyStartMonth === 1 ? startYear : startYear + 1;
  return { from: ymd(startYear, fyStartMonth, 1), to: ymd(endYear, endMonth, lastDay(endYear, endMonth)) };
}

/**
 * The range for a period, ending today for the current ones (a report "to date"). Quarters follow
 * the financial year (April–June is the first quarter when the year starts in April).
 */
export function periodRange(kind: Exclude<PeriodKind, 'custom'>, today: string, fyStartMonth = DEFAULT_FY_START_MONTH): DateRange {
  const [y, m] = parts(today);
  switch (kind) {
    case 'this-month':
      return { from: ymd(y, m, 1), to: today };
    case 'last-month': {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      return { from: ymd(ly, lm, 1), to: ymd(ly, lm, lastDay(ly, lm)) };
    }
    case 'this-quarter': {
      const offset = (m - fyStartMonth + 12) % 12;
      const startMonthAbs = m - (offset % 3);
      const qy = startMonthAbs < 1 ? y - 1 : y;
      const qm = startMonthAbs < 1 ? startMonthAbs + 12 : startMonthAbs;
      return { from: ymd(qy, qm, 1), to: today };
    }
    case 'this-fy':
      return { from: fiscalYear(today, fyStartMonth).from, to: today };
  }
}

/** A problem with a picked range, in plain words, or null. */
export function rangeProblem(range: Partial<DateRange>): string | null {
  if (!isDate(range.from) || !isDate(range.to)) return 'Enter both dates as YYYY-MM-DD.';
  if (range.to < range.from) return 'The end date is before the start date.';
  return null;
}

export const PERIOD_LABELS: Record<PeriodKind, string> = {
  'this-month': 'This month',
  'last-month': 'Last month',
  'this-quarter': 'This quarter',
  'this-fy': 'This financial year',
  custom: 'Pick dates',
};
