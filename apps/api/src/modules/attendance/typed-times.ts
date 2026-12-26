import { businessDate, instantsIn } from '../../common/utils/business-date';
import { toMinutes } from '../hr-setup/shift-times';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { neverCut, withTyped, type HandResult } from './corrections';
import { pairUp, type Asked, type Day } from './day-result';
import { isCounted } from './punch';
import { isLeaveAllDay, shiftSpan, WINDOW } from './punch-days';

/** What HR may enter for a day, and which instants typed times are. Every refusal is a sentence for HR. No database here. */
const MOST_AFTER_CHECK_IN = 16 * 60 * 60_000;

const ALSO_CHECK_IN = 'Also enter the check-in.';
const NOT_AFTER = 'The check-out must be after the check-in.';
const ALSO_CHECK_OUT = 'The check-in must be before the check-out. Also enter the check-out.';
/** What to enter instead. Only HR can reject a check-in, and without one before the end of the work that one is what is missing. */
const laterCheckIn = (isInMissing: boolean, forHr: boolean) =>
  `There is a check-in after this check-out. ${isInMissing ? 'Enter only the check-in.' : `Enter only the last check-out${forHr ? ', or reject the later check-in' : ''}.`}`;
const STILL_TO_COME = 'This time is still to come. Enter a time that is over.';

export const NOT_AN_OPEN_DAY = 'Choose a day from the first day of last month to today.';

/** Why nothing can be corrected on this day; null when it can. `firstDay` is the first day of last month, `today` that of the company. */
export function whyNoCorrection({ date, kind, state }: Pick<Day, 'date' | 'kind' | 'state'>, { firstDay, today }: { firstDay: string; today: string }): string | null {
  if (date < firstDay || date > today) return NOT_AN_OPEN_DAY;
  if (kind === 'NOT_WORKING') return 'This person does not work here on this day. Check their first and last working day.';
  return state === 'NO_ATTENDANCE' ? 'Attendance has not started on this day. Check the first day of attendance of the shop.' : null;
}

/** Why this result cannot be set by hand; null when it can. */
export function whyNoResult(day: Pick<Day, 'kind' | 'holiday' | 'leave'>, halves: { first?: HandResult | null; second?: HandResult | null }): string | null {
  const sides = ['first', 'second'] as const;
  if (isLeaveAllDay(day.leave) || sides.some((half) => day.leave?.[half] && halves[half])) return 'This is leave. Take the leave back first.';
  if (sides.some((half) => !day.leave?.[half] && !halves[half])) return 'Choose a result for both halves of this day.';
  const free = neverCut(day);
  if (!free || (halves.first === 'PRESENT' && halves.second === 'PRESENT')) return null;
  return `This is a ${free === 'OFF' ? 'day off' : 'holiday'}, which is never cut from pay. Choose "Present" for both halves, or change the day in the roster.`;
}

/** HH:MM, at least one of them. */
export type TypedTimes = { checkIn?: string; checkOut?: string };
export type TypedInstants = { checkIn: Date | null; checkOut: Date | null };

/**
 * The instants to store for typed times, or the sentence that says why not. `day` is the day as it is now. A time that HR
 * typed before stays when only the other one is typed now: the newest correction takes the place of the older one, and the
 * person would lose it.
 */
export function typedInstants(day: Day, typed: TypedTimes, { now, timeZone, forHr }: Pick<Asked, 'now' | 'timeZone' | 'forHr'>): TypedInstants | string {
  const before = day.corrected?.times;
  const checkIn = typed.checkIn === undefined ? toDate(before?.checkIn) : checkInAt(day, typed.checkIn, timeZone);
  if (checkIn && checkIn > now) return STILL_TO_COME;
  const workTo = day.workTo === null ? null : Date.parse(day.workTo);
  // With both typed now the end is that of the typed check-in, and only when it does not fit that of a check-in after the shift.
  const starts = (typed.checkIn === undefined ? [workTo] : [null, workTo]).flatMap((end) => startsOf(day, checkIn, end));
  if (!starts.length) return ALSO_CHECK_IN;

  if (typed.checkOut !== undefined) {
    const ends = starts.flatMap((start) => checkOutAt(start, typed.checkOut!, timeZone) ?? []);
    if (!ends.length) return NOT_AFTER;
    const checkOut = ends.find((end) => end <= now);
    if (!checkOut) return STILL_TO_COME;
    // With one time typed the other end is looked for by the server, so it is clear what the person means.
    if (typed.checkIn === undefined || !cameBackAfter(day, checkIn!, checkOut, workTo)) return { checkIn, checkOut };
    return laterCheckIn(!tapsOf(day).some(({ kind, time }) => kind === 'IN' && time.getTime() < workTo!), forHr);
  }
  const checkOut = toDate(before?.checkOut);
  const fits = checkOut ? starts.some((start) => isAfter(checkOut, start)) : hasWorkFrom(day, checkIn!);
  return fits ? { checkIn, checkOut } : ALSO_CHECK_OUT;
}

const toDate = (iso: string | null | undefined): Date | null => (iso ? new Date(iso) : null);
const isAfter = (time: Date, checkIn: Date): boolean => time > checkIn && time.getTime() - checkIn.getTime() <= MOST_AFTER_CHECK_IN;

/**
 * After which check-ins the end of the work is looked for: first the one that is still open, then the first of the day, then
 * the last. Not `day.checkIn`: a check-out typed before can hide the check-in of the phone. `workTo`: the end of the work. When
 * somebody came back after it without a check-out before, the last check-in is the first one to look at.
 */
function startsOf(day: Pick<Day, 'punches'>, typed: Date | null, workTo: number | null): Date[] {
  const taps = tapsWith(day, typed, workTo);
  const checkIns = taps.filter(({ kind }) => kind === 'IN');
  const { open, cameBack } = pairUp(taps, workTo);
  return [open ?? (cameBack ? checkIns.at(-1) : null), checkIns[0], checkIns.at(-1)].flatMap((tap) => tap?.time ?? []);
}

const tapsWith = (day: Pick<Day, 'punches'>, typed: Date | null, workTo: number | null) => withTyped(tapsOf(day), typed && { kind: 'IN', time: typed }, null, workTo);

/** Somebody came back after the shift without a check-out before, and later than this check-out: it would hide that check-in. */
function cameBackAfter(day: Pick<Day, 'punches'>, checkIn: Date, checkOut: Date, workTo: number | null): boolean {
  const taps = tapsWith(day, checkIn, workTo);
  return pairUp(taps, workTo).cameBack && taps.some(({ kind, time }) => kind === 'IN' && time >= checkOut);
}

/**
 * On the day itself. With a shift over midnight the one nearer to its start; when both are as near, the one on the day itself.
 * Before a shift that starts soon after midnight somebody can come on the evening before, as early as the phone takes it.
 */
function checkInAt(day: Pick<Day, 'date' | 'shift'>, time: string, timeZone: string): Date {
  const on = (date: Date) => instantsIn(formatDay(date), toMinutes(time), timeZone);
  const date = parseDay(day.date);
  const onDay = on(date);
  const shift = shiftSpan(day, timeZone);
  if (!shift) return onDay[0];
  const isOverMidnight = toMinutes(day.shift!.ends) <= toMinutes(day.shift!.starts);
  const evening = on(new Date(date.getTime() - 24 * 60 * 60_000)).filter((instant) => shift.from - instant.getTime() <= WINDOW);
  const away = (instant: Date) => Math.abs(instant.getTime() - shift.from);
  return [...(isOverMidnight ? [...onDay, ...on(dayAfter(date))] : onDay.slice(0, 1)), ...evening].reduce((nearest, instant) => (away(instant) < away(nearest) ? instant : nearest));
}

/** The first one after the check-in; null when it is too long after it. */
function checkOutAt(checkIn: Date, time: string, timeZone: string): Date | null {
  const date = businessDate(checkIn, timeZone);
  const first = [date, dayAfter(date)].flatMap((day) => instantsIn(formatDay(day), toMinutes(time), timeZone)).find((instant) => instant > checkIn);
  return first && isAfter(first, checkIn) ? first : null;
}

/** What counts of what the phone sent. */
const tapsOf = ({ punches }: Pick<Day, 'punches'>) => punches.filter(isCounted).map(({ kind, time }) => ({ kind, time: new Date(time) }));

/** Whether a typed check-in leaves the check-out of the phone, when there is one. */
function hasWorkFrom(day: Pick<Day, 'punches'>, checkIn: Date): boolean {
  const taps = tapsOf(day);
  return taps.at(-1)?.kind !== 'OUT' || withTyped(taps, { kind: 'IN', time: checkIn }, null).length > 1;
}
