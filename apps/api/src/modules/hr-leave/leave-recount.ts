import type { Prisma } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import { firstOpenDay } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { countHalves } from './leave-halves';
import { settle } from './leave-settle';
import { isNothing, saveSettled } from './leave-writes';
import { leaveStartOf, loadApprovedLeave, loadLeavePeople, loadStoredHalves, readTypes, type ApprovedLeave } from './leave.loader';

type Tx = Prisma.TransactionClient;
type Recount = {
  companyId: string;
  /** Without it: everybody. The caller has locked them, and then changed what their days are. */
  employeeIds?: string[];
  /** Leave that touches one of these is counted again, all of it. Without `to` there is no end. */
  days: { from: Date; to: Date | null }[] | 'ALL';
  /** Whose name stands in the history. A function is asked only when something has changed. */
  by: string | (() => Promise<string | null>);
};

/**
 * Counts approved leave again after a change of what a day is, in the same transaction: a day that became a day off or a holiday
 * gives the leave back, and one that is worked now takes it.
 */
export async function recountLeave(tx: Tx, { companyId, employeeIds, days, by }: Recount): Promise<void> {
  const touching = days === 'ALL' ? {} : { OR: days.map(({ from, to }) => ({ lastDay: { gte: from }, ...(to && { firstDay: { lte: to } }) })) };
  const leaves = await loadApprovedLeave(tx, companyId, { ...touching, request: { employeeId: employeeIds && { in: employeeIds } } });
  if (leaves.length) await settleAgain(tx, companyId, [...new Set(leaves.map(({ employeeId }) => employeeId))], leaves, by);
}

/** Counts no day anew: halves that were unpaid so far become paid when these people have the days for it now. */
export async function payWhatFits(tx: Tx, { companyId, employeeIds, by }: Omit<Recount, 'days'>): Promise<void> {
  const open = await tx.hrLeaveDay.findMany({
    where: { companyId, employeeId: employeeIds && { in: employeeIds }, paid: false, date: { gte: firstOpenDay(await companyToday(tx, companyId)) }, type: { kind: { not: 'UNPAID' } } },
    distinct: ['employeeId'], select: { employeeId: true },
  });
  if (open.length) await settleAgain(tx, companyId, open.map(({ employeeId }) => employeeId), [], by);
}

async function settleAgain(tx: Tx, companyId: string, employeeIds: string[], leaves: ApprovedLeave[], by: Recount['by']): Promise<void> {
  const today = await companyToday(tx, companyId);
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) return;
  const times = leaves.flatMap(({ from, to }) => [from.getTime(), to.getTime()]);
  const [first, last] = times.length ? [new Date(Math.min(...times)), new Date(Math.max(...times))] : [today, today];
  const [types, people, stored, roster] = await Promise.all([
    readTypes(tx, companyId), loadLeavePeople(tx, companyId, employeeIds), loadStoredHalves(tx, companyId, employeeIds, leaves.map(({ requestId }) => requestId)), loadRoster(tx, companyId, employeeIds, first, last),
  ]);
  const typeOf = new Map(types.map((type) => [type.id, type]));
  const leavesOf = groupBy(leaves, ({ employeeId }) => employeeId);
  const changed = people.map((person) => {
    const counted = new Map((leavesOf.get(person.id) ?? []).map((leave) => {
      const days = rosterDays(roster.people.get(person.id)!, roster.holidays, leave.from, leave.to);
      return [leave.requestId, { typeId: leave.typeId, halves: countHalves(leave, days).halves }];
    }));
    return { person, settled: settle(person, typeOf, start, { stored: stored.get(person.id) ?? [], counted, payFrom: formatDay(firstOpenDay(today)) }) };
  }).filter(({ settled }) => !isNothing(settled));
  if (!changed.length) return;
  await saveSettled(tx, { companyId, facts: { types, start, today }, changed, own: new Set(), actorId: typeof by === 'string' ? by : await by(), now: new Date() });
}
