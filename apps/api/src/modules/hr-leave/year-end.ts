import { dayAfter } from '../payroll/pay-lines';
import { balanceOn, confirmedAt, entriesOf, fromLastYear, lowestFrom, smallestThatFits, sumOf, type Days } from './balance';
import type { LeavePerson } from './credits';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { leaveYearOf, type LeaveYear } from './leave-year';

/** What becomes of the days that are left when a leave year ends. No database here. */
export type Ending = {
  typeId: string;
  /** On the last day of the year. Below 0 when more was taken than there was. */
  left: number;
  /** Goes into the next year: what HR confirmed, and by the rules while nobody has. */
  carriedOver: number;
  /** The rest. */
  lapses: number;
  /** What the ledger says so far. */
  before: { carriedOver: number; lapses: number };
};

const nextYear = ({ to }: LeaveYear, { yearStart }: LeaveStart) => leaveYearOf(dayAfter(to), yearStart);

/** Until the end of the next leave year, or of a later one with a line. */
function entriesAround(person: LeavePerson, type: TypeFacts, start: LeaveStart, year: LeaveYear) {
  const next = nextYear(year, start);
  const last = person.lines.reduce((latest, { typeId, day }) => (typeId === type.id && day > latest ? day : latest), next.to);
  return { next, last, entries: entriesOf(person, type, start, last) };
}

/** Whose days this is about: whoever left by the last day of the year gets theirs with the final pay. */
export const staysOn = ({ exitDate }: Pick<LeavePerson, 'exitDate'>, { to }: LeaveYear): boolean => !exitDate || exitDate > to;

/** Null: there is nothing to say about this type. */
export function endingOf(person: LeavePerson, type: TypeFacts, start: LeaveStart, year: LeaveYear): Ending | null {
  if (!hasBalance(type.kind)) return null;
  const { next, entries } = entriesAround(person, type, start, year);
  const left = balanceOn(entries, type, start, year.to);
  const { carried, lapsed } = confirmedAt(entries, year);
  if (!left && !carried && !lapsed) return null;
  const carriedOver = fromLastYear(entries, type, start, next) ?? 0;
  return { typeId: type.id, left, carriedOver, lapses: sumOf([left, -carriedOver]), before: { carriedOver: carried, lapses: lapsed } };
}

export const endingsOf = (person: LeavePerson, types: readonly TypeFacts[], start: LeaveStart, year: LeaveYear): Ending[] =>
  staysOn(person, year) ? types.flatMap((type) => endingOf(person, type, start, year) ?? []) : [];

/** The ledger does not say yet what becomes of these days. */
export const isOpen = ({ carriedOver, lapses, before }: Ending): boolean => carriedOver !== before.carriedOver || lapses !== before.lapses;

/** The lines that a year end writes with another number than the ledger has so far. */
export function endingLines({ left, before }: Ending, carriedOver: number, year: LeaveYear): { kind: 'CARRIED_OVER' | 'LAPSED'; day: Date; days: number; part: 'OUT' | 'LAPSED' | 'IN' }[] {
  const [over, gone] = [sumOf([carriedOver, -before.carriedOver]), sumOf([left, -carriedOver, -before.lapses])];
  return [
    { kind: 'CARRIED_OVER' as const, day: year.to, days: 0 - over, part: 'OUT' as const },
    { kind: 'LAPSED' as const, day: year.to, days: 0 - gone, part: 'LAPSED' as const },
    { kind: 'CARRIED_OVER' as const, day: dayAfter(year.to), days: over, part: 'IN' as const },
  ].filter(({ days }) => days !== 0);
}

/**
 * The fewest days that HR can let come over: no balance of a later day falls below zero, and nobody loses what the law lets them
 * save up (`byLaw`). A day off that is owed never lapses. All of it can come over, whatever the limit is.
 */
export function leastCarried(person: LeavePerson, type: TypeFacts, start: LeaveStart, year: LeaveYear, ending: Ending, byLaw: number): number {
  const { left, carriedOver } = ending;
  if (left <= 0 || type.kind === 'DAY_OFF_OWED') return carriedOver;
  const { next, last, entries } = entriesAround(person, type, start, year);
  const fits = (days: number) => {
    const lines: Days[] = endingLines(ending, days, year);
    return lowestFrom([...entries, ...lines], type, start, next.from, last) >= 0;
  };
  return Math.min(carriedOver, Math.max(smallestThatFits(carriedOver, fits), Math.min(left, byLaw)));
}
