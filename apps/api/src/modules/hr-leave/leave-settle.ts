import { parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { entriesOf, type Days } from './balance';
import type { LeavePerson } from './credits';
import { halfKey, type LeaveHalf } from './leave-halves';
import { payable } from './leave-paid';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';

/**
 * What changes when some leave of a person counts from now on as it is asked for: the only place that decides what is
 * written. No database here.
 */
export type StoredHalf = LeaveHalf & { requestId: string; typeId: string; paid: boolean };
/** A line of the ledger, one for each leave, day and kind. */
export type NewLine = { requestId: string; typeId: string; date: string; kind: 'TAKEN' | 'RETURNED'; days: number };
export type Settled = {
  gone: StoredHalf[];
  added: StoredHalf[];
  /** They were unpaid. */
  nowPaid: StoredHalf[];
  lines: NewLine[];
};

export type LeaveNow = {
  /** Of the leave that is counted now, and every unpaid half of the person. */
  stored: readonly StoredHalf[];
  /** By leave: the halves it has from now on. */
  counted: ReadonlyMap<string, { typeId: string; halves: readonly LeaveHalf[] }>;
  /** Unpaid halves before this day stay as they are. */
  payFrom: string;
};

const inTime = <Half extends LeaveHalf>(halves: readonly Half[]): Half[] => [...halves].sort((a, b) => (halfKey(a) < halfKey(b) ? -1 : 1));

export function settle(person: LeavePerson, types: ReadonlyMap<string, TypeFacts>, start: LeaveStart, { stored, counted, payFrom }: LeaveNow): Settled {
  const stays = new Set([...counted].flatMap(([requestId, { halves }]) => halves.map((half) => `${requestId} ${halfKey(half)}`)));
  const keyOf = (half: StoredHalf) => `${half.requestId} ${halfKey(half)}`;
  const known = new Set(stored.map(keyOf));
  const gone = stored.filter((half) => counted.has(half.requestId) && !stays.has(keyOf(half)));
  const isNew = [...counted].flatMap(([requestId, { typeId, halves }]) => halves.map((half): StoredHalf => ({ ...half, requestId, typeId, paid: false }))).filter((half) => !known.has(keyOf(half)));
  const waiting = stored.filter((half) => !half.paid && half.date >= payFrom && !gone.includes(half));

  const settled: Settled = { gone: inTime(gone), added: [], nowPaid: [], lines: [] };
  for (const typeId of new Set([...gone, ...isNew, ...waiting].map((half) => half.typeId))) {
    const type = types.get(typeId)!;
    const mine = (halves: StoredHalf[]) => inTime(halves.filter((half) => half.typeId === typeId));
    const [added, unpaid] = [mine(isNew), mine(waiting)];
    const until = [...added, ...unpaid].reduce((last, { date }) => (parseDay(date) > last ? parseDay(date) : last), lastLine(person, typeId, start));
    const entries: Days[] = [...entriesOf(person, type, start, until), ...mine(gone).filter(({ paid }) => paid).map(({ date }) => ({ day: parseDay(date), days: 0.5 }))];
    const pay = (halves: StoredHalf[]) => {
      const can = payable(entries, type, start, halves);
      entries.push(...halves.filter((_, place) => can[place]).map(({ date }) => ({ day: parseDay(date), days: -0.5 })));
      return can;
    };
    const paidNow = pay(added);
    settled.added.push(...added.map((half, place) => ({ ...half, paid: paidNow[place] })));
    const canBePaid = pay(unpaid);
    settled.nowPaid.push(...unpaid.filter((_, place) => canBePaid[place]).map((half) => ({ ...half, paid: true })));
  }
  const counts = ({ typeId, paid }: StoredHalf) => paid && hasBalance(types.get(typeId)!.kind);
  settled.lines = [...linesOf(settled.gone.filter(counts), 'RETURNED', 0.5), ...linesOf([...settled.added, ...settled.nowPaid].filter(counts), 'TAKEN', -0.5)];
  return settled;
}

const lastLine = ({ lines }: LeavePerson, typeId: string, { from }: LeaveStart): Date => lines.reduce((last, line) => (line.typeId === typeId && line.day > last ? line.day : last), from);

function linesOf(halves: StoredHalf[], kind: NewLine['kind'], half: number): NewLine[] {
  return [...groupBy(halves, ({ requestId, date }) => `${requestId} ${date}`).values()].map((day) => {
    const [{ requestId, typeId, date }] = day;
    return { requestId, typeId, date, kind, days: day.length * half };
  });
}
