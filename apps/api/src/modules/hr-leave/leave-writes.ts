import { type HrLeavePart, Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { recordHrChanges, type HrChange } from '../employees/hr-history';
import { about } from '../hr-setup/hr-setup-changes';
import { assertOpen } from '../hr-setup/month-lock';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { writeDueCredits } from './due-credits';
import type { LeaveAsk } from './leave-halves';
import type { NewLine, Settled, StoredHalf } from './leave-settle';
import type { LeaveFacts, LeaveStaff } from './leave.loader';

type Tx = Prisma.TransactionClient;

/** What a leave was before a step, for the list of what happened to it. */
export type StepBefore = { from: string; to: string; part: HrLeavePart; days: number; unpaidDays: number };
export type Counted = Pick<StepBefore, 'days' | 'unpaidDays'>;
type Changed = { person: LeaveStaff; settled: Settled };

export const isNothing = ({ gone, added, nowPaid }: Settled): boolean => !gone.length && !added.length && !nowPaid.length;

/** How many days of each leave count, and how many of them are unpaid. */
export async function countsOf(db: Pick<Tx, 'hrLeaveDay'>, requestIds: string[]): Promise<Map<string, Counted>> {
  const rows = await db.hrLeaveDay.groupBy({ by: ['requestId', 'paid'], where: { requestId: { in: requestIds } }, _count: { _all: true } });
  const counts = new Map(requestIds.map((id) => [id, { days: 0, unpaidDays: 0 }]));
  for (const { requestId, paid, _count: { _all: halves } } of rows) {
    const count = counts.get(requestId)!;
    count.days += halves / 2;
    if (!paid) count.unpaidDays += halves / 2;
  }
  return counts;
}

/**
 * Writes what settle found: the halves, the lines of the ledger, and for every leave that was counted again its step, its
 * version and a line in the history. In a transaction that has locked these people. `own`: leave that the caller is changing;
 * its step and its history are the caller's. `actorId`: whose name stands there; null when the company has nobody for it.
 */
export async function saveSettled(tx: Tx, { companyId, facts, changed, own, actorId, now }: { companyId: string; facts: LeaveFacts; changed: Changed[]; own: ReadonlySet<string>; actorId: string | null; now: Date }): Promise<void> {
  const touched = changed.flatMap(({ person, settled: { gone, added, nowPaid } }) => [...gone, ...added, ...nowPaid].map(({ requestId }) => [requestId, person.id] as const));
  const personOf = new Map(touched.filter(([requestId]) => !own.has(requestId)));
  const others = [...personOf.keys()];
  const before = others.length ? await countsOf(tx, others) : new Map<string, Counted>();

  // The one place that writes a half: none of a closed month.
  for (const { person, settled: { gone, added, nowPaid } } of changed) {
    await assertOpen(tx, companyId, [person.id], [...new Set([...gone, ...added, ...nowPaid].map(({ date }) => date))].map((date) => ({ from: parseDay(date), to: parseDay(date) })));
  }
  await writeHalves(tx, companyId, changed);
  await writeLines(tx, companyId, facts, changed, actorId, now);
  if (!others.length) return;

  const after = await countsOf(tx, others);
  const leaves = await tx.hrLeaveRequest.findMany({ where: { companyId, requestId: { in: others } }, select: { requestId: true, firstDay: true, lastDay: true, part: true, type: { select: { name: true } } } });
  await tx.hrRequest.updateMany({ where: { companyId, id: { in: others } }, data: { version: { increment: 1 }, changedById: actorId, changedAt: now } });
  await tx.hrRequestStep.createMany({
    data: leaves.map(({ requestId, firstDay, lastDay, part }) => ({
      companyId, requestId, kind: 'RECOUNTED' as const, at: now, before: { from: formatDay(firstDay), to: formatDay(lastDay), part, ...before.get(requestId)! } satisfies StepBefore,
    })),
  });
  if (!actorId) return;
  const people = leaves.map(({ requestId, firstDay, lastDay, type }) => {
    const [was, is] = [before.get(requestId)!, after.get(requestId)!];
    const changes: HrChange[] = [about('leaveType', type.name), { field: 'firstDay', from: null, to: formatDay(firstDay) }, { field: 'lastDay', from: null, to: formatDay(lastDay) }, ...countChanges(was, is)];
    return { employeeId: personOf.get(requestId)!, changes };
  });
  await recordHrChanges(tx, { id: actorId, companyId } as RequestUser, { action: 'LEAVE_COUNTED_AGAIN', reason: 'Counted again by the system', people });
}

const datesOf = ({ from, to, part, takenOut }: LeaveAsk) => ({ firstDay: formatDay(from), lastDay: formatDay(to), leavePart: part, takenOut: takenOut.join(', ') || null });
export const sameDates = (a: LeaveAsk, b: LeaveAsk): boolean => JSON.stringify(datesOf(a)) === JSON.stringify(datesOf(b));

/** What the history says about the dates: always the first and the last day, which say which leave it is, and what else is new. */
export function datesChanged(typeName: string, before: LeaveAsk | null, after: LeaveAsk): HrChange[] {
  const [was, is] = [before && datesOf(before), datesOf(after)];
  const days = (['firstDay', 'lastDay'] as const).map((field): HrChange => ({ field, from: was && was[field] !== is[field] ? was[field] : null, to: is[field] }));
  const others = (['leavePart', 'takenOut'] as const).filter((field) => (was ? was[field] !== is[field] : is[field] !== null && is[field] !== 'WHOLE'));
  return [about('leaveType', typeName), ...days, ...others.map((field) => ({ field, from: was?.[field] ?? null, to: is[field] }))];
}

export function countChanges(was: Counted | null, is: Counted): HrChange[] {
  const changes = [{ field: 'leaveDays', from: was?.days, to: is.days }, { field: 'unpaidDays', from: was ? was.unpaidDays : 0, to: is.unpaidDays }];
  return changes.filter(({ from, to }) => from !== to).map(({ field, from, to }) => ({ field, from: from === undefined || (!was && from === 0) ? null : String(from), to: String(to) }));
}

async function writeHalves(tx: Tx, companyId: string, changed: Changed[]): Promise<void> {
  const of = (which: 'gone' | 'added' | 'nowPaid') => changed.flatMap(({ person, settled }) => settled[which].map((half) => ({ ...half, employeeId: person.id })));
  const keys = (halves: (StoredHalf & { employeeId: string })[]) => Prisma.sql`
    unnest(${halves.map(({ employeeId }) => employeeId)}::uuid[], ${halves.map(({ date }) => date)}::date[], ${halves.map(({ half }) => half)}::"HrHalf"[])`;
  const [gone, added, nowPaid] = [of('gone'), of('added'), of('nowPaid')];
  if (gone.length) await tx.$executeRaw`DELETE FROM hr_leave_days d USING ${keys(gone)} AS g(employee_id, date, half) WHERE d.company_id = ${companyId}::uuid AND d.employee_id = g.employee_id AND d.date = g.date AND d.half = g.half`;
  if (added.length) {
    await tx.$executeRaw`
      INSERT INTO hr_leave_days (employee_id, date, half, company_id, request_id, type_id, paid)
      SELECT a.employee_id, a.date, a.half, ${companyId}::uuid, a.request_id, a.type_id, a.paid
      FROM unnest(
        ${added.map(({ employeeId }) => employeeId)}::uuid[], ${added.map(({ date }) => date)}::date[], ${added.map(({ half }) => half)}::"HrHalf"[],
        ${added.map(({ requestId }) => requestId)}::uuid[], ${added.map(({ typeId }) => typeId)}::uuid[], ${added.map(({ paid }) => paid)}::boolean[]
      ) AS a(employee_id, date, half, request_id, type_id, paid)`;
  }
  if (nowPaid.length) await tx.$executeRaw`UPDATE hr_leave_days d SET paid = true FROM ${keys(nowPaid)} AS n(employee_id, date, half) WHERE d.company_id = ${companyId}::uuid AND d.employee_id = n.employee_id AND d.date = n.date AND d.half = n.half`;
}

/**
 * The days that leave takes can be due and not written yet. From now on nothing takes them back. Somebody without a joining day
 * gets no line by time alone, so theirs are written until the last day that is taken: a joining day that is typed later could
 * take them away under the leave.
 */
async function writeWhatTheyRestOn(tx: Tx, companyId: string, facts: LeaveFacts, changed: Changed[], now: Date): Promise<void> {
  const takers = changed.flatMap(({ person, settled }) => {
    const taken = settled.lines.filter(({ kind }) => kind === 'TAKEN');
    return taken.length ? [{ person, typeIds: new Set(taken.map(({ typeId }) => typeId)), last: parseDay(taken.map(({ date }) => date).sort().at(-1)!) }] : [];
  });
  const joined = takers.filter(({ person }) => person.joiningDate);
  const typeIds = new Set(joined.flatMap((one) => [...one.typeIds]));
  if (joined.length) await writeDueCredits(tx, companyId, { ...facts, types: facts.types.filter(({ id }) => typeIds.has(id)), people: joined.map(({ person }) => person) }, now);
  for (const { person, typeIds: theirs, last } of takers.filter((one) => !one.person.joiningDate)) {
    await writeDueCredits(tx, companyId, { ...facts, types: facts.types.filter(({ id }) => theirs.has(id)), people: [person], today: last > facts.today ? last : facts.today }, now);
  }
}

async function writeLines(tx: Tx, companyId: string, facts: LeaveFacts, changed: Changed[], actorId: string | null, now: Date): Promise<void> {
  const lines = changed.flatMap(({ person, settled }) => settled.lines.map((line): NewLine & { employeeId: string } => ({ ...line, employeeId: person.id })));
  if (!lines.length) return;
  await writeWhatTheyRestOn(tx, companyId, facts, changed, now);
  await tx.$executeRaw`
    INSERT INTO hr_leave_lines (id, company_id, employee_id, type_id, day, days, kind, request_id, entered_by_id, entered_at)
    SELECT gen_random_uuid(), ${companyId}::uuid, l.employee_id, l.type_id, l.day, l.days, l.kind, l.request_id, ${actorId}::uuid, ${now}
    FROM unnest(
      ${lines.map(({ employeeId }) => employeeId)}::uuid[], ${lines.map(({ typeId }) => typeId)}::uuid[], ${lines.map(({ date }) => date)}::date[], ${lines.map(({ days }) => String(days))}::decimal[],
      ${lines.map(({ kind }) => kind)}::"HrLeaveLineKind"[], ${lines.map(({ requestId }) => requestId)}::uuid[]
    ) AS l(employee_id, type_id, day, days, kind, request_id)`;
}
