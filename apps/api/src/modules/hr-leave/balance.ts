import type { HrLeaveKind, HrLeaveLineKind } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';
import { dayBefore } from '../payroll/pay-lines';
import { creditsOf, isFor, type LeavePerson, type LineFacts } from './credits';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { leaveYearOf, leaveYears, type LeaveYear } from './leave-year';

/**
 * How many days of leave somebody has. No database here. The balance is the sum of the lines of a leave year, of the credits
 * that are due and not written yet, and of what came over from the year before.
 *
 * An entry is a line, or such a credit: then it has no id and no time.
 */
export type Entry = Omit<LineFacts, 'id' | 'enteredAt'> & { id: string | null; enteredAt: Date | null };
/** What a balance looks at. */
export type Days = Pick<Entry, 'day' | 'days'> & Partial<Pick<Entry, 'kind' | 'reason' | 'enteredAt'>>;

export type Balance = {
  typeId: string;
  name: string;
  shortName: string;
  kind: HrLeaveKind;
  /** The smallest balance until the end of the leave year, so leave that lies ahead is taken off. Null: days of this kind are not counted. */
  left: number | null;
  creditedThisYear: number;
  takenThisYear: number;
  /** Everything after the day, also in the next leave year. */
  comingLeave: number;
  /** Counted from the first day of the leave year on, confirmed or not. Null in the first leave year. */
  fromLastYear: number | null;
  halfDays: boolean;
  /** Whether the person can ask for it. */
  ask: boolean;
};

/** Added in whole hundredths: 0.83 and 0.84 are 1.67. */
export const sumOf = (days: readonly number[]): number => days.reduce((sum, one) => sum + Math.round(one * 100), 0) / 100;

/** At most two decimals, as a line holds them. */
export const isInHundredths = (days: number): boolean => Math.round(days * 100) / 100 === days;

const isIn = ({ day }: Pick<Days, 'day'>, from: Date, to: Date) => day >= from && day <= to;

const NOT_WRITTEN = { id: null, key: null, reason: null, giveBy: null, enteredById: null, enteredAt: null, requestId: null };

/** The lines of a type, and the credits until a day that are due and not written yet. */
export function entriesOf(person: LeavePerson, type: TypeFacts, start: LeaveStart, until: Date): Entry[] {
  const lines = person.lines.filter(({ typeId }) => typeId === type.id);
  const written = new Set(lines.map(({ key }) => key));
  const due = creditsOf(person, type, start, until).filter(({ key }) => !written.has(key));
  return [...lines, ...due.map((credit) => ({ ...NOT_WRITTEN, ...credit, typeId: type.id, kind: 'CREDIT' as const }))];
}

/**
 * The lines that HR's yes to a year end wrote. A balance never adds them up: what comes over is worked out from the days
 * themselves, so a day of the old year that changes later still counts. They say only how much HR let come over.
 */
export const isOfYearEnd = ({ kind }: Pick<Days, 'kind'>): boolean => kind === 'CARRIED_OVER' || kind === 'LAPSED';

/** What HR has confirmed about the end of a leave year. Both are 0 while nobody has. */
export function confirmedAt(entries: readonly Days[], { to }: Pick<LeaveYear, 'to'>): { carried: number; lapsed: number } {
  const taken = (kind: HrLeaveLineKind) => 0 - sumOf(entries.filter((entry) => entry.kind === kind && entry.day.getTime() === to.getTime()).map(({ days }) => days));
  return { carried: taken('CARRIED_OVER'), lapsed: taken('LAPSED') };
}

/**
 * The most that goes into the next leave year. Where HR let some lapse, or let more come over than the rules do, it is what HR
 * confirmed. That also holds after a later yes for which there were fewer days: only a number that HR typed, whose lines have a
 * reason, takes the place of the one before.
 */
export function carryLimit(entries: readonly Days[], type: TypeFacts, year: LeaveYear): number {
  const byRules = versionOn(type.versions, year.to)?.carryOver ?? Infinity;
  const lines = entries.filter((entry) => isOfYearEnd(entry) && entry.day.getTime() === year.to.getTime());
  // The lines of one yes were entered at one moment. Those that are only tried out come last.
  const timeOf = ({ enteredAt }: Days) => enteredAt?.getTime() ?? Infinity;
  const yeses = [...new Set(lines.map(timeOf))].sort((a, b) => (a < b ? -1 : 1));
  return yeses.reduce((limit, time) => {
    const { carried, lapsed } = confirmedAt(lines.filter((line) => timeOf(line) <= time), year);
    const isTyped = lines.some((line) => timeOf(line) === time && line.reason);
    return lapsed > 0 ? carried : Math.max(isTyped ? byRules : limit, carried);
  }, byRules);
}

/** What comes over into a leave year: up to the limit of the day before it, and all of what is below zero. */
export function fromLastYear(entries: readonly Days[], type: TypeFacts, start: LeaveStart, year: LeaveYear): number | null {
  if (year.from <= start.from) return null;
  const lastDay = dayBefore(year.from);
  return Math.min(balanceOn(entries, type, start, lastDay), carryLimit(entries, type, leaveYearOf(lastDay, start.yearStart)));
}

/** At the end of a day. It goes back year by year to the first one. */
export function balanceOn(entries: readonly Days[], type: TypeFacts, start: LeaveStart, day: Date): number {
  const year = leaveYearOf(day, start.yearStart);
  return sumOf([fromLastYear(entries, type, start, year) ?? 0, ...entries.filter((entry) => !isOfYearEnd(entry) && isIn(entry, year.from, day)).map(({ days }) => days)]);
}

/** The smallest balance on any of these days. It changes with an entry, and with a new leave year. */
export function lowestFrom(entries: readonly Days[], type: TypeFacts, start: LeaveStart, day: Date, until: Date): number {
  const newYears = leaveYears(day, until, start.yearStart).slice(1).map(({ from }) => from);
  const changes = entries.filter((entry) => isIn(entry, day, until)).map((entry) => entry.day);
  return Math.min(...[day, ...newYears, ...changes].map((one) => balanceOn(entries, type, start, one)));
}

/** The day whose numbers are shown: today, the first day of leave before that, and the last day of somebody who has left. */
export function asOfDay({ exitDate }: Pick<LeavePerson, 'exitDate'>, start: LeaveStart, today: Date): Date {
  const day = today < start.from ? start.from : today;
  return exitDate && exitDate < day ? exitDate : day;
}

export function balanceOf(person: LeavePerson, type: TypeFacts, start: LeaveStart, asOf: Date): Balance {
  const { id: typeId, name, shortName, kind } = type;
  const rules = versionOn(type.versions, asOf);
  const about = { typeId, name, shortName, kind, halfDays: !!rules?.halfDays, ask: !type.archived && isFor(person, type, asOf) && !rules?.onlyHr };
  if (!hasBalance(kind)) return { ...about, left: null, creditedThisYear: 0, takenThisYear: 0, comingLeave: 0, fromLastYear: null };

  const year = leaveYearOf(asOf, start.yearStart);
  const entries = entriesOf(person, type, start, year.to);
  const untilNow = entries.filter((entry) => isIn(entry, year.from, asOf));
  const given = (some: Entry[]) => sumOf(some.filter((entry) => ['OPENING', 'CREDIT', 'ADJUSTED'].includes(entry.kind)).map(({ days }) => days));
  const taken = (some: Entry[]) => sumOf(some.filter((entry) => ['TAKEN', 'RETURNED', 'PAID_OUT'].includes(entry.kind)).map(({ days }) => -days));
  return {
    ...about,
    left: lowestFrom(entries, type, start, asOf, year.to),
    creditedThisYear: given(untilNow),
    takenThisYear: taken(untilNow),
    comingLeave: taken(entries.filter(({ day }) => day > asOf)),
    fromLastYear: fromLastYear(entries, type, start, year),
  };
}

/** The types in use that are for the person on the day, and any other with days, or with a line of this leave year. */
export function balancesOf(person: LeavePerson, types: readonly TypeFacts[], start: LeaveStart, asOf: Date): Balance[] {
  const year = leaveYearOf(asOf, start.yearStart);
  return types.flatMap((type) => {
    const balance = balanceOf(person, type, start, asOf);
    const isTheirs = (!type.archived && isFor(person, type, asOf)) || person.lines.some((line) => line.typeId === type.id && isIn(line, year.from, year.to));
    return isTheirs || balance.left || balance.fromLastYear ? [balance] : [];
  });
}

/** On one day in this order, and then as they were entered. What ends a year comes after everything else of its last day. */
const FIRST: HrLeaveLineKind[] = ['CARRIED_OVER', 'OPENING', 'CREDIT'];
const placeOf = (entry: Entry, { to }: LeaveYear) => (isOfYearEnd(entry) && entry.day.getTime() === to.getTime() ? FIRST.length + 1 : FIRST.includes(entry.kind) ? FIRST.indexOf(entry.kind) : FIRST.length);
const inOrder = (year: LeaveYear) => (a: Entry, b: Entry) => a.day.getTime() - b.day.getTime() || placeOf(a, year) - placeOf(b, year) || (a.enteredAt?.getTime() ?? 0) - (b.enteredAt?.getTime() ?? 0);

/**
 * Every line of a leave year with the balance of its type after it, oldest first. What nobody has written yet has no id: what
 * comes over from the year before as far as HR has not confirmed it, and the credits until `asOf`.
 */
export function yearLines(person: LeavePerson, types: readonly TypeFacts[], start: LeaveStart, year: LeaveYear, asOf: Date): (Entry & { after: number })[] {
  const entries = types.flatMap((type) => {
    const own = entriesOf(person, type, start, asOf);
    const confirmed = own.filter(({ kind, day }) => kind === 'CARRIED_OVER' && day.getTime() === year.from.getTime()).map(({ days }) => -days);
    const days = sumOf([fromLastYear(own, type, start, year) ?? 0, ...confirmed]);
    const first: Entry[] = days ? [{ ...NOT_WRITTEN, typeId: type.id, day: year.from, days, kind: 'CARRIED_OVER' }] : [];
    return [...first, ...own.filter((entry) => isIn(entry, year.from, year.to))];
  });
  const balances = new Map<string, number>();
  return entries.sort(inOrder(year)).map((entry) => {
    const after = sumOf([balances.get(entry.typeId) ?? 0, entry.days]);
    balances.set(entry.typeId, after);
    return { ...entry, after };
  });
}

const OPENING = 'OPENING';
/** The opening balance has this key, and each correction of it the same with an id. */
export const isOpening = ({ key }: Pick<Entry, 'key'>) => key === OPENING || !!key?.startsWith(`${OPENING}:`);

/** What was entered as the opening balance; null: nothing yet. */
export function openingOf(lines: readonly LineFacts[], typeId: string): number | null {
  const own = lines.filter((line) => line.typeId === typeId && isOpening(line));
  return own.length ? sumOf(own.map(({ days }) => days)) : null;
}

/** Until when a day off must be given for work on a weekly day off: the last day of the second month after it. */
export const giveByOf = (day: Date): Date => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 3, 0));

/** How many of the days off that are owed should have been given by now. The oldest are given first, and those of the opening balance are never late. */
export function lateDays(entries: readonly Entry[], left: number, today: Date): number {
  const inTime = entries.filter((entry) => isOpening(entry) || (entry.kind === 'ADJUSTED' && entry.days > 0 && !(entry.giveBy && entry.giveBy < today)));
  return Math.max(0, sumOf([left, ...inTime.map(({ days }) => -days)]));
}

/** The smallest number from 0 to `most`, in hundredths, that fits. Where one fits, every larger one does. `most` itself always counts as possible. */
export function smallestThatFits(most: number, fits: (days: number) => boolean): number {
  let [low, high] = [0, Math.round(most * 100)];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle / 100)) high = middle;
    else low = middle + 1;
  }
  return high / 100;
}

/**
 * Whether no balance falls below zero from a day on with a change by hand. After the last line none can any more: a credit
 * adds to it, and a limit leaves at least 0.
 */
function staysAboveZero(person: LeavePerson, type: TypeFacts, start: LeaveStart, day: Date): (change: Days) => boolean {
  const lastDay = person.lines.reduce((last, line) => (line.day > last ? line.day : last), day);
  const entries = entriesOf(person, type, start, lastDay);
  return (change) => lowestFrom([...entries, change], type, start, day, lastDay) >= 0;
}

/** Whether no balance falls below zero with this number as the opening balance. */
export function openingFits(person: LeavePerson, type: TypeFacts, start: LeaveStart): (days: number) => boolean {
  const now = openingOf(person.lines, type.id) ?? 0;
  const fits = staysAboveZero(person, type, start, start.from);
  return (days) => fits({ day: start.from, days: days - now });
}

/** The lowest that the opening balance can become, so that no balance falls below zero. It tries many numbers, so ask it only for a sentence. */
export const smallestOpening = (person: LeavePerson, type: TypeFacts, start: LeaveStart): number =>
  smallestThatFits(openingOf(person.lines, type.id) ?? 0, openingFits(person, type, start));

/** No line holds more. */
const MOST_IN_A_LINE = 365;
/** The most that can be taken away on a day, so that no balance falls below zero then or later. */
export function mostToTake(person: LeavePerson, type: TypeFacts, start: LeaveStart, day: Date): number {
  const fits = staysAboveZero(person, type, start, day);
  return sumOf([MOST_IN_A_LINE, -smallestThatFits(MOST_IN_A_LINE, (stays) => fits({ day, days: stays - MOST_IN_A_LINE }))]);
}
