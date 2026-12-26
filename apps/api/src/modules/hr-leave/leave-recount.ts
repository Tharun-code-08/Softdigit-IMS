import { RoleName, type Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import { companyToday } from '../../common/utils/tenant-today';
import { hasLeft } from '../employees/leaving';
import { loadOpenDays } from '../hr-setup/month-lock';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { countHalves } from './leave-halves';
import { settle } from './leave-settle';
import { loadHrMarks } from './request-people';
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
 * gives the leave back, and one that is worked now takes it. Days that can no longer change stay as they are, and so does all leave
 * of somebody who has left and whose last day nobody knows.
 */
export async function recountLeave(tx: Tx, { companyId, employeeIds, days, by }: Recount): Promise<void> {
  const touching = days === 'ALL' ? {} : { OR: days.map(({ from, to }) => ({ lastDay: { gte: from }, ...(to && { firstDay: { lte: to } }) })) };
  const leaves = await loadApprovedLeave(tx, companyId, { ...touching, request: { employeeId: employeeIds && { in: employeeIds } } });
  if (leaves.length) await settleAgain(tx, companyId, [...new Set(leaves.map(({ employeeId }) => employeeId))], leaves, by);
}

/** Counts no day anew: halves that were unpaid so far become paid when these people have the days for it now. */
export async function payWhatFits(tx: Tx, { companyId, employeeIds, by }: Omit<Recount, 'days'>): Promise<void> {
  const open = await tx.hrLeaveDay.findMany({
    where: { companyId, employeeId: employeeIds && { in: employeeIds }, paid: false, date: { gte: (await loadOpenDays(tx, companyId, await companyToday(tx, companyId))).payFrom }, type: { kind: { not: 'UNPAID' } } },
    distinct: ['employeeId'], select: { employeeId: true },
  });
  if (open.length) await settleAgain(tx, companyId, open.map(({ employeeId }) => employeeId), [], by);
}

/** Which records are those of a login, when it is not the Owner's. */
async function ownRecordsOf(tx: Tx, companyId: string, userId: string): Promise<(person: { id: string; userId: string | null }) => boolean> {
  const login = await tx.companyMembership.findFirst({ where: { companyId, userId }, select: { ownEmployeeId: true, role: { select: { name: true } } } });
  return (person) => isOwnRecord({ id: userId, role: login?.role.name ?? RoleName.STAFF, ownEmployeeId: login?.ownEmployeeId ?? undefined }, person);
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
  const { open, payFrom } = await loadOpenDays(tx, companyId, today);
  // Days that were closed stay as they are, also of somebody who was closed alone.
  const closed = await tx.hrLockedDay.findMany({ where: { companyId, employeeId: { in: employeeIds }, standing: true, date: { gte: first < payFrom ? first : payFrom } }, select: { employeeId: true, date: true } });
  const isClosed = new Set(closed.map(({ employeeId, date }) => `${employeeId} ${formatDay(date)}`));
  const typeOf = new Map(types.map((type) => [type.id, type]));
  const leavesOf = groupBy(leaves, ({ employeeId }) => employeeId);
  const firstOpen = formatDay(open);
  const isOwn = typeof by === 'string' ? await ownRecordsOf(tx, companyId, by) : await loadHrMarks(tx, companyId);
  const changed = people.filter((person) => person.exitDate || !hasLeft(person)).map((person) => {
    const theirs = stored.get(person.id) ?? [];
    const stays = ({ date }: { date: string }) => date < firstOpen || isClosed.has(`${person.id} ${date}`);
    const counted = new Map((leavesOf.get(person.id) ?? []).map((leave) => {
      const days = rosterDays(roster.people.get(person.id)!, roster.holidays, leave.from, leave.to);
      const halves = [...theirs.filter((half) => half.requestId === leave.requestId && stays(half)), ...countHalves(leave, days).halves.filter((half) => !stays(half))];
      return [leave.requestId, { typeId: leave.typeId, halves }];
    }));
    // Whoever works for HR changes nothing about their own days until today, also not what is paid. So the server does not do it for them later.
    return { person, settled: settle(person, typeOf, start, { stored: theirs.filter((half) => half.paid || counted.has(half.requestId) || !stays(half)), counted, payFrom: formatDay(isOwn(person) ? dayAfter(today) : payFrom) }) };
  }).filter(({ settled }) => !isNothing(settled));
  if (!changed.length) return;
  await saveSettled(tx, { companyId, facts: { types, start, today, open, payFrom }, changed, own: new Set(), actorId: typeof by === 'string' ? by : await by(), now: new Date() });
}
