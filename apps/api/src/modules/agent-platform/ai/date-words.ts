/**
 * The dates behind the words people use for a day or a period ("kal", "is mahine", "pichle hafte", "last quarter"),
 * worked out from today's date, so the model never has to ask what they mean or guess the arithmetic. Dates are plain
 * YYYY-MM-DD calendar dates (today comes from the business timezone), and a week runs Monday to Sunday.
 */

const DAY = 86_400_000;
const parse = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1));
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0));
const range = (from: Date, to: Date) => `${iso(from)} to ${iso(to)}`;

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The dates of the weeks, months and quarters next to today. */
function periodsAround(today: string) {
  const t = parse(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const thisMonday = addDays(t, -((t.getUTCDay() + 6) % 7)); // Monday = 0
  const q = Math.floor(m / 3);
  // A month or a quarter before the first of the year is one of the year before: Date.UTC counts back by itself.
  return {
    today,
    'this week': range(thisMonday, t),
    'last week': range(addDays(thisMonday, -7), addDays(thisMonday, -1)),
    'this month': range(monthStart(y, m), t),
    'last month': range(monthStart(y, m - 1), monthEnd(y, m - 1)),
    'this quarter': range(monthStart(y, q * 3), t),
    'last quarter': range(monthStart(y, q * 3 - 3), monthEnd(y, q * 3 - 1)),
  };
}

/**
 * The dates of a period by its name ("last month", "november": the latest one that has started), or null for one that could mean
 * two things ("last year", "kal").
 */
export function periodDates(period: string, today: string): string | null {
  const around = periodsAround(today);
  const month = MONTHS.indexOf(period);
  if (month < 0) return new Map<string, string>(Object.entries(around)).get(period) ?? null;
  const t = parse(today);
  const y = t.getUTCFullYear();
  if (month === t.getUTCMonth()) return around['this month'];
  const year = month < t.getUTCMonth() ? y : y - 1;
  return range(monthStart(year, month), monthEnd(year, month));
}

export function dateWords(today: string): string {
  const t = parse(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const around = periodsAround(today);
  // The financial year runs April to March.
  const fy = m >= 3 ? y : y - 1;
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return [
    `Date words (today is ${today}, a ${names[t.getUTCDay()]}): use these dates as they are and never ask the person what they mean.`,
    `aaj / today / indru = ${today}.`,
    `kal / yesterday = ${iso(addDays(t, -1))} when it is about something that happened (bika, hua, aaya, kal ka sale); kal about something still to come means tomorrow = ${iso(addDays(t, 1))}. parso = ${iso(addDays(t, -2))} (or ${iso(addDays(t, 2))} for what is to come).`,
    `is hafte / this week = ${around['this week']}. pichle hafte / last week = ${around['last week']}. pichle 7 din / last 7 days = ${range(addDays(t, -6), t)}.`,
    `is mahine / this month = ${around['this month']}. pichle mahine / last month = ${around['last month']}.`,
    `this quarter = ${around['this quarter']}. last quarter = ${around['last quarter']}.`,
    `this financial year (April to March) = ${range(monthStart(fy, 3), t)}. last financial year = ${range(monthStart(fy - 1, 3), monthEnd(fy, 2))}. this calendar year = ${range(monthStart(y, 0), t)}.`,
    `A month named without a year is its latest one that has started (november = ${m >= 10 ? `${y}-11-01 to ${y}-11-30` : `${y - 1}-11-01 to ${y - 1}-11-30`}).`,
  ].join('\n');
}
