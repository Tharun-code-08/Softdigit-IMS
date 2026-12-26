import type { HrLeaveLineKind } from '@prisma/client';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { entriesOf, sumOf, type Days } from './balance';
import type { LeavePerson } from './credits';
import { byHalf, halfKey, type LeaveHalf } from './leave-halves';
import { payable } from './leave-paid';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { leaveYearOf } from './leave-year';

/** What becomes of the days of leave of one person when some of it changes. No database here: this alone decides what is written. */
/** `isClosed`: its day stands in the copy of a closed month, also of this person alone, so what is unpaid stays unpaid. */
export type StoredHalf = LeaveHalf & { requestId: string; typeId: string; paid: boolean; isClosed?: boolean };
export type NewLine = { requestId: string; typeId: string; date: string; kind: Extract<HrLeaveLineKind, 'TAKEN' | 'RETURNED'>; days: number };

export type Changing = {
  /** Of the requests that are counted now, and every unpaid half of the person. */
  stored: readonly StoredHalf[];
  /** By the request: the halves it has from now on. */
  counted: ReadonlyMap<string, { typeId: string; halves: readonly LeaveHalf[] }>;
  /** The first day on which an unpaid half can still become paid. */
  payFrom: string;
};
export type Settled = { gone: StoredHalf[]; added: StoredHalf[]; /** They were unpaid. */ nowPaid: StoredHalf[]; lines: NewLine[] };

/**
 * First the days come back that count no longer, then the new ones are taken, and then what is left pays for halves that were
 * unpaid so far, the earliest first. A paid half never becomes unpaid by itself.
 */
export function settle(person: LeavePerson, types: ReadonlyMap<string, TypeFacts>, start: LeaveStart, { stored, counted, payFrom }: Changing): Settled {
  const isOf = (requestId: string, half: LeaveHalf) => counted.get(requestId)?.halves.some((one) => halfKey(one) === halfKey(half));
  const gone = stored.filter((half) => counted.has(half.requestId) && !isOf(half.requestId, half));
  const known = new Set(stored.map((half) => `${half.requestId} ${halfKey(half)}`));
  const fresh = [...counted].flatMap(([requestId, { typeId, halves }]) => halves.filter((half) => !known.has(`${requestId} ${halfKey(half)}`)).map((half) => ({ ...half, requestId, typeId })));
  const unpaid = stored.filter((half) => !half.paid && !half.isClosed && !gone.includes(half) && half.date >= payFrom);

  const [added, nowPaid]: StoredHalf[][] = [[], []];
  for (const typeId of new Set([...fresh, ...unpaid].map((half) => half.typeId))) {
    const type = types.get(typeId)!;
    const ofType = <T extends StoredHalf | Omit<StoredHalf, 'paid'>>(halves: readonly T[]) => halves.filter((half) => half.typeId === typeId).sort(byHalf);
    const [new_, open] = [ofType(fresh), ofType(unpaid)];
    const entries = [...entriesUntil(person, type, start, [...new_, ...open]), ...ofType(gone).filter(({ paid }) => paid).map(({ date }) => ({ day: parseDay(date), days: 0.5 }))];
    const isPaid = payable(entries, type, start, new_);
    added.push(...new_.map((half, index) => ({ ...half, paid: isPaid[index] })));
    const taken = new_.filter((_, index) => isPaid[index]).map(({ date }) => ({ day: parseDay(date), days: -0.5 }));
    const canBePaid = payable([...entries, ...taken], type, start, open);
    nowPaid.push(...open.filter((_, index) => canBePaid[index]).map((half) => ({ ...half, paid: true })));
  }
  const withBalance = (halves: StoredHalf[]) => halves.filter(({ paid, typeId }) => paid && hasBalance(types.get(typeId)!.kind));
  return { gone, added, nowPaid, lines: [...linesOf(withBalance(gone), 'RETURNED', 0.5), ...linesOf(withBalance([...added, ...nowPaid]), 'TAKEN', -0.5)] };
}

/** The lines of a type, with every credit that is due until the end of the leave year of the last line or half. */
export function entriesUntil(person: LeavePerson, type: TypeFacts, start: LeaveStart, halves: readonly LeaveHalf[]): Days[] {
  const days = [...halves.map(({ date }) => date), ...person.lines.filter(({ typeId }) => typeId === type.id).map(({ day }) => formatDay(day))].sort();
  return entriesOf(person, type, start, leaveYearOf(days.length ? parseDay(days.at(-1)!) : start.from, start.yearStart).to);
}

/** One for each request and day. */
function linesOf(halves: StoredHalf[], kind: NewLine['kind'], each: number): NewLine[] {
  const lines = new Map<string, NewLine>();
  for (const { requestId, typeId, date } of halves) {
    const key = `${requestId} ${date}`;
    lines.set(key, { requestId, typeId, date, kind, days: sumOf([lines.get(key)?.days ?? 0, each]) });
  }
  return [...lines.values()].sort((a, b) => a.date.localeCompare(b.date));
}
