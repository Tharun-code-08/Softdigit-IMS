/** Dates travel as `YYYY-MM-DD`, months as `YYYY-MM`. They are calendar days, so no time zone is involved. */
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parse = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

export const monthName = (month: number) => MONTHS[month - 1];
export const MONTH_OPTIONS = MONTHS.map((label, index) => ({ value: String(index + 1).padStart(2, '0'), label }));

/** 23 Dec 2026 */
export function formatDate(iso: string) {
  const date = parse(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()].slice(0, 3)} ${date.getUTCFullYear()}`;
}
/** Wed 23 Dec 2026 */
export const formatDay = (iso: string) => `${DAYS[parse(iso).getUTCDay()].slice(0, 3)} ${formatDate(iso)}`;
/** Wed 23 Dec */
export const formatDayShort = (iso: string) => formatDay(iso).slice(0, -5);
/** Wednesday, 23 December 2026 */
export function formatLongDay(iso: string) {
  const date = parse(iso);
  return `${DAYS[date.getUTCDay()]}, ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
/** December 2026 */
export const formatMonth = (month: string) => `${monthName(Number(month.slice(5, 7)))} ${month.slice(0, 4)}`;

/** 28 January 2027 */
export const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${formatMonth(iso)}`;

/** Sunday 13 December 2026, inside a sentence. */
export const longDayText = (iso: string) => formatLongDay(iso).replace(',', '');
/** "September to November 2026", from the first and the last month. */
export function monthsText(from: string, to: string): string {
  if (from.slice(0, 7) === to.slice(0, 7)) return formatMonth(from);
  return `${from.slice(0, 4) === to.slice(0, 4) ? monthName(Number(from.slice(5, 7))) : formatMonth(from)} to ${formatMonth(to)}`;
}

export function addDays(iso: string, days: number) {
  const date = parse(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}
export function addMonths(month: string, months: number) {
  const date = parse(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return toIso(date).slice(0, 7);
}
export const daysInMonth = (month: string) => Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
export const weekdayOf = (iso: string) => parse(iso).getUTCDay();
export const mondayOf = (iso: string) => addDays(iso, -((weekdayOf(iso) + 6) % 7));

export function eachDay(from: string, to: string) {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}
/** 24 to 26 Dec, or 31 Dec for one day. */
export function formatRange(from: string, to: string) {
  const end = formatDate(to).slice(0, -5);
  if (from === to) return end;
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))} to ${end}` : `${formatDate(from).slice(0, -5)} to ${end}`;
}
/** 21 to 27 Dec 2026 */
export const formatWeek = (monday: string) => `${formatRange(monday, addDays(monday, 6))} ${addDays(monday, 6).slice(0, 4)}`;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (value: string) => TIME.test(value);
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
/** 1 h 30 min */
export function formatLength(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ') || '0 min';
}
/** ₹2,54,400, with paise only when there are any. */
export const formatRupees = (amount: number) =>
  `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
