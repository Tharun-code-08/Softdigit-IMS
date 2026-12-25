import type { HrLeavePart, Prisma } from '@prisma/client';
import { recordHrChanges, type HrChange } from '../employees/hr-history';
import { about } from '../hr-setup/hr-setup-changes';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { writeDueCredits } from './due-credits';
import type { Settled, StoredHalf } from './leave-settle';
import { loadLeaves, type LeaveFacts, type LeaveStaff, type StoredLeave } from './leave.loader';

type Tx = Prisma.TransactionClient;

/** What a leave was before a step: the content of `before` in HrRequestStep. */
export type LeaveBefore = { from: string; to: string; part: HrLeavePart; days: number; unpaidDays: number };
export type LeaveDays = Pick<LeaveBefore, 'days' | 'unpaidDays'>;

export const daysOf = (halves: readonly Pick<StoredHalf, 'paid'>[]): LeaveDays => ({ days: halves.length / 2, unpaidDays: halves.filter(({ paid }) => !paid).length / 2 });
export const beforeOf = ({ from, to, part }: Pick<StoredLeave, 'from' | 'to' | 'part'>, halves: readonly Pick<StoredHalf, 'paid'>[]): LeaveBefore =>
  ({ from: formatDay(from), to: formatDay(to), part, ...daysOf(halves) });

const sameHalf = (a: StoredHalf, b: StoredHalf) => a.date === b.date && a.half === b.half;

/** The halves of a leave once this is saved. */
export function halvesAfter(stored: readonly StoredHalf[], { gone, added, nowPaid }: Pick<Settled, 'gone' | 'added' | 'nowPaid'>, requestId: string): StoredHalf[] {
  const own = (halves: readonly StoredHalf[]) => halves.filter((half) => half.requestId === requestId);
  const stays = own(stored).filter((half) => !own(gone).some((one) => sameHalf(one, half)));
  return [...stays.map((half) => own(nowPaid).find((one) => sameHalf(one, half)) ?? half), ...own(added)];
}

/** `stored`: every half of each leave that changes. */
export type Change = { person: LeaveStaff; stored: readonly StoredHalf[]; settled: Settled };
export type Writer = {
  companyId: string;
  facts: LeaveFacts;
  now: Date;
  /** Who changed something; null: the server by itself. */
  enteredById: string | null;
};

/** Everything that settle has worked out for some people. The leave itself is told by whoever changes it, and tellRecounted tells the rest. */
export async function saveSettled(tx: Tx, { companyId, facts, now, enteredById }: Writer, changes: readonly Change[]): Promise<void> {
  const every = (which: 'gone' | 'added' | 'nowPaid') => changes.flatMap(({ person, settled }) => settled[which].map((half) => ({ ...half, employeeId: person.id })));
  const [gone, added, nowPaid] = [every('gone'), every('added'), every('nowPaid')];
  const columns = (halves: typeof gone) => [halves.map(({ employeeId }) => employeeId), halves.map(({ date }) => date), halves.map(({ half }) => half)] as const;
  if (gone.length) {
    const [ids, dates, halves] = columns(gone);
    await tx.$executeRaw`
      DELETE FROM hr_leave_days d USING unnest(${ids}::uuid[], ${dates}::date[], ${halves}::text[]) AS g(id, date, half)
      WHERE d.company_id = ${companyId}::uuid AND d.employee_id = g.id AND d.date = g.date AND d.half = g.half::"HrHalf"`;
  }
  if (added.length) await tx.hrLeaveDay.createMany({ data: added.map(({ date, ...half }) => ({ ...half, date: parseDay(date), companyId })) });
  if (nowPaid.length) {
    const [ids, dates, halves] = columns(nowPaid);
    await tx.$executeRaw`
      UPDATE hr_leave_days d SET paid = true FROM unnest(${ids}::uuid[], ${dates}::date[], ${halves}::text[]) AS g(id, date, half)
      WHERE d.company_id = ${companyId}::uuid AND d.employee_id = g.id AND d.date = g.date AND d.half = g.half::"HrHalf"`;
  }
  await writeWhatTheyRestOn(tx, companyId, facts, changes, now);
  const lines = changes.flatMap(({ person, settled }) => settled.lines.map(({ date, ...line }) => ({ ...line, day: parseDay(date), employeeId: person.id, companyId, enteredById, enteredAt: now })));
  if (lines.length) await tx.hrLeaveLine.createMany({ data: lines });
}

/**
 * The days that are taken can be due and not written yet. From now on nothing takes them back. Somebody without a joining day
 * never gets a line by time alone, so theirs are written until the last day that is taken: a joining day that is typed later
 * could take them away under a leave.
 */
async function writeWhatTheyRestOn(tx: Tx, companyId: string, facts: LeaveFacts, changes: readonly Change[], now: Date): Promise<void> {
  const takers = changes.flatMap(({ person, settled: { lines } }) => {
    const taken = lines.filter(({ kind }) => kind === 'TAKEN');
    return taken.length ? [{ person, typeIds: new Set(taken.map(({ typeId }) => typeId)), last: parseDay(taken.map(({ date }) => date).sort().at(-1)!) }] : [];
  });
  const [joined, others] = [takers.filter(({ person }) => person.joiningDate), takers.filter(({ person }) => !person.joiningDate)];
  for (const type of facts.types) {
    const people = joined.filter(({ typeIds }) => typeIds.has(type.id)).map(({ person }) => person);
    if (people.length) await writeDueCredits(tx, companyId, { ...facts, types: [type], people }, now);
  }
  for (const { person, typeIds, last } of others) {
    await writeDueCredits(tx, companyId, { ...facts, types: facts.types.filter(({ id }) => typeIds.has(id)), people: [person], today: last > facts.today ? last : facts.today }, now);
  }
}

/** A field that says something, and one that changed. */
export const fact = (field: string, value: string | number): HrChange => ({ field, from: null, to: String(value) });
export const changed = (field: string, from: string | number, to: string | number): HrChange[] => (from === to ? [] : [{ field, from: String(from), to: String(to) }]);
export const daysChanged = (before: LeaveDays, after: LeaveDays): HrChange[] => [...changed('leaveDays', before.days, after.days), ...changed('unpaidDays', before.unpaidDays, after.unpaidDays)];

export const COUNTED_AGAIN = 'Counted again by the system';

/**
 * A version, a step without a name and a line in the history for each leave that has other days now. `except`: the one that
 * somebody changed themselves. `by`: whose name stands in the history; null: nobody's, then there is no line.
 */
export async function tellRecounted(tx: Tx, { companyId, facts, now }: Writer, changes: readonly Change[], by: string | null, except?: ReadonlySet<string>): Promise<void> {
  const touched = changes.flatMap(({ person, stored, settled }) =>
    [...new Set([...settled.gone, ...settled.added, ...settled.nowPaid].map(({ requestId }) => requestId))]
      .filter((id) => !except?.has(id))
      .map((id) => ({ id, employeeId: person.id, before: stored.filter(({ requestId }) => requestId === id), after: halvesAfter(stored, settled, id) })));
  if (!touched.length) return;
  const ids = touched.map(({ id }) => id);
  const leaves = new Map((await loadLeaves(tx, companyId, { request: { id: { in: ids } } })).map((leave) => [leave.requestId, leave]));
  const nameOf = new Map(facts.types.map(({ id, name }) => [id, name]));
  await tx.hrRequest.updateMany({ where: { companyId, id: { in: ids } }, data: { version: { increment: 1 }, changedById: by, changedAt: now } });
  await tx.hrRequestStep.createMany({ data: touched.map(({ id, before }) => ({ companyId, requestId: id, kind: 'RECOUNTED', at: now, before: beforeOf(leaves.get(id)!, before) })) });
  if (!by) return;
  await recordHrChanges(tx, { id: by, companyId }, {
    action: 'LEAVE_COUNTED_AGAIN', reason: COUNTED_AGAIN,
    people: touched.map(({ id, employeeId, before, after }) => {
      const { typeId, from, to } = leaves.get(id)!;
      return { employeeId, changes: [about('leaveType', nameOf.get(typeId)!), fact('firstDay', formatDay(from)), fact('lastDay', formatDay(to)), ...daysChanged(daysOf(before), daysOf(after))] };
    }),
  });
}

export const byPerson = <T extends { employeeId: string }>(rows: readonly T[]) => groupBy([...rows], ({ employeeId }) => employeeId);
