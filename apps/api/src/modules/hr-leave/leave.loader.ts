import type { Employee, HrLeaveKind, HrLeaveType, Prisma } from '@prisma/client';
import { lockPeople } from '../../common/auth/staff-phones';
import { TenantContext } from '../../common/tenant/tenant-context';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { loadLawValues } from '../hr-settings/law-values';
import { BEHIND_AN_IMPORT, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { openingOf } from './balance';
import { isFor, type LeavePerson, type LineFacts, type Worker } from './credits';
import type { LeaveAsk } from './leave-halves';
import { leaveOff, startIsClosed, switchInsideAYear } from './leave-refusals';
import { startTypes, wrongSwitch, type LeaveStart, type TypeFacts } from './leave-rules';
import type { StoredHalf } from './leave-settle';
import { openingTypes } from './opening-check';

type Tx = Prisma.TransactionClient;
const FORMER_USER = 'A former user';

/**
 * First in every change to the days of these people. Until it ends nobody else writes a line, or changes a leave type, one of
 * the two settings or the job of one of them.
 */
export async function lockLeave(tx: Tx, companyId: string, employeeIds: string[]): Promise<void> {
  await lockHrSetup(tx, companyId, 'leave');
  await lockPeople(tx, companyId, employeeIds);
}

/** The two settings that leave hangs on. Null: leave has no first day here yet. */
export async function leaveStartOf(db: Pick<Tx, 'hrCompanyRule'>, companyId: string, today: Date): Promise<LeaveStart | null> {
  const lines = await loadCompanyRules(db, companyId);
  const from = ruleOn(lines, 'LEAVE_FROM', today);
  return from === null ? null : { yearStart: ruleOn(lines, 'LEAVE_YEAR_START', today), from: parseDay(from) };
}

export type StoredType = Omit<TypeFacts, 'versions'> & Pick<HrLeaveType, 'key' | 'version' | 'changedById' | 'changedAt'> & { versions: (TypeFacts['versions'][number] & { id: string })[] };

const KINDS: HrLeaveKind[] = ['EARNED', 'CASUAL', 'SICK', 'OTHER', 'DAY_OFF_OWED', 'MATERNITY', 'UNPAID'];
const inOrder = (a: TypeFacts, b: TypeFacts) =>
  Number(a.archived) - Number(b.archived) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** Every leave type of the company with all its rules, in the order in which people see them: those in the archive last. */
export async function readTypes(db: Pick<Tx, 'hrLeaveType'>, companyId: string): Promise<StoredType[]> {
  const types = await db.hrLeaveType.findMany({
    where: { companyId },
    select: {
      id: true, key: true, kind: true, name: true, shortName: true, archived: true, restoredOn: true, version: true, changedById: true, changedAt: true,
      versions: { omit: { companyId: true, typeId: true } },
    },
  });
  return types.map((type) => ({ ...type, versions: type.versions.map((version) => ({ ...version, days: Number(version.days) })) })).sort(inOrder);
}

/** For a company that has no type at all, also none in the archive. With the lock "leave". */
export async function addStartTypes(tx: Tx, companyId: string): Promise<void> {
  if (await tx.hrLeaveType.findFirst({ where: { companyId }, select: { id: true } })) return;
  for (const { kind, name, shortName, ...rules } of startTypes(await loadLawValues(tx), await companyToday(tx, companyId))) {
    await tx.hrLeaveType.create({ data: { companyId, kind, name, shortName, versions: { create: { ...rules, companyId } } } });
  }
}

/** The same as readTypes, outside a transaction. A company has the start types from the first time that somebody needs them. */
export async function leaveTypesOf(prisma: PrismaService, companyId: string): Promise<StoredType[]> {
  const types = await readTypes(prisma, companyId);
  if (types.length) return types;
  return prisma.$transaction(async (tx) => {
    await lockHrSetup(tx, companyId, 'leave');
    await addStartTypes(tx, companyId);
    return readTypes(tx, companyId);
  }, BEHIND_AN_IMPORT);
}

export type LeaveFacts = { types: readonly StoredType[]; start: LeaveStart; today: Date };

/** What every page about days of leave needs. Refuses while leave has no first day. */
export async function leaveFactsOf(prisma: PrismaService, companyId: string): Promise<LeaveFacts> {
  const today = await companyToday(prisma, companyId);
  const start = await leaveStartOf(prisma, companyId, today);
  if (!start) throw leaveOff();
  return { types: await leaveTypesOf(prisma, companyId), start, today };
}

/** The same in a change, once it has its locks. */
export async function readLeaveFacts(tx: Tx, companyId: string): Promise<LeaveFacts> {
  const today = await companyToday(tx, companyId);
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) throw leaveOff();
  return { types: await readTypes(tx, companyId), start, today };
}

type Named = Pick<Employee, 'id' | 'name' | 'employeeCode' | 'designation' | 'shopId' | 'userId'>;
export type LeaveStaff = LeavePerson & Named;

/** The people of the company, or these of them, with their jobs. */
export async function loadWorkers(db: Pick<Tx, 'employee' | 'hrJobLine'>, companyId: string, ids?: string[]): Promise<(Worker & Named)[]> {
  const only = ids && { in: ids };
  const [people, jobLines] = await Promise.all([
    db.employee.findMany({
      where: { companyId, id: only },
      select: { id: true, name: true, employeeCode: true, designation: true, shopId: true, userId: true, employmentType: true, joiningDate: true, exitDate: true, status: true, isActive: true },
    }),
    db.hrJobLine.findMany({ where: { companyId, employeeId: only }, select: { employeeId: true, validFrom: true, employmentType: true } }),
  ]);
  const linesOf = groupBy(jobLines, ({ employeeId }) => employeeId);
  return people.map(({ employmentType, ...person }) => ({ ...person, jobLines: linesOf.get(person.id) ?? [{ validFrom: null, employmentType }] }));
}

/** The same with everything in the ledger. */
export async function loadLeavePeople(db: Pick<Tx, 'employee' | 'hrJobLine' | 'hrLeaveLine'>, companyId: string, ids?: string[]): Promise<LeaveStaff[]> {
  const [people, lines] = await Promise.all([loadWorkers(db, companyId, ids), db.hrLeaveLine.findMany({ where: { companyId, employeeId: ids && { in: ids } }, omit: { companyId: true } })]);
  const linesOf = groupBy(lines, ({ employeeId }) => employeeId);
  return people.map((person) => ({ ...person, lines: (linesOf.get(person.id) ?? []).map(({ employeeId: _, days, ...line }): LineFacts => ({ ...line, days: Number(days) })) }));
}

/** Who still needs an opening balance of a type. Null: leave has no first day here yet. */
export async function peopleWithoutOpening(prisma: PrismaService, companyId: string): Promise<LeaveStaff[] | null> {
  const start = await leaveStartOf(prisma, companyId, await companyToday(prisma, companyId));
  if (!start) return null;
  const [types, people] = await Promise.all([leaveTypesOf(prisma, companyId), loadLeavePeople(prisma, companyId)]);
  const needed = openingTypes(types, start);
  return people.filter((person) => needed.some((type) => isFor(person, type, start.from) && openingOf(person.lines, type.id) === null));
}

/**
 * Whether anybody has a line in the ledger, or leave: leave without pay writes no line. From then on the first day of leave and
 * the start of the leave year stay as they are.
 */
export const leaveHasBegun = async (db: Pick<Tx, 'hrLeaveLine' | 'hrLeaveRequest'>, companyId: string): Promise<boolean> =>
  (await db.hrLeaveLine.findFirst({ where: { companyId }, select: { id: true } })) !== null || (await db.hrLeaveRequest.findFirst({ where: { companyId }, select: { requestId: true } })) !== null;

/** For a change of one of the two settings, once it is written in its transaction. Whoever writes a line has the same lock. */
export async function assertStartMayChange(tx: Tx, companyId: string, today: Date): Promise<void> {
  await lockHrSetup(tx, companyId, 'leave');
  if (await leaveHasBegun(tx, companyId)) throw startIsClosed();
  const start = await leaveStartOf(tx, companyId, today);
  for (const type of await readTypes(tx, companyId)) {
    const wrong = wrongSwitch(type, start);
    if (wrong) throw switchInsideAYear(type.name, wrong);
  }
}

/** The names of logins that did something here, also of people whose login here ended. The ids come from this company's own rows. */
export async function loginNames(prisma: PrismaService, logins: readonly string[]): Promise<(id: string) => string> {
  const ids = [...new Set(logins)];
  const users = ids.length ? await TenantContext.runWithSystemAccess(() => prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) : [];
  const byId = new Map(users.map(({ id, name }) => [id, name]));
  return (id) => byId.get(id) ?? FORMER_USER;
}

/** What somebody asked for, as it is stored. */
export type StoredLeave = LeaveAsk & { requestId: string; employeeId: string; typeId: string };

/** With at least one of these days in it. */
export const touching = ({ from, to }: { from: Date; to: Date | null }): Prisma.HrLeaveRequestWhereInput => ({ lastDay: { gte: from }, ...(to && { firstDay: { lte: to } }) });

/** The earliest first. */
export async function loadLeaves(db: Pick<Tx, 'hrLeaveRequest'>, companyId: string, where: Prisma.HrLeaveRequestWhereInput): Promise<StoredLeave[]> {
  const rows = await db.hrLeaveRequest.findMany({
    where: { ...where, companyId }, orderBy: [{ firstDay: 'asc' }, { requestId: 'asc' }],
    select: { requestId: true, typeId: true, firstDay: true, lastDay: true, part: true, takenOut: true, request: { select: { employeeId: true } } },
  });
  return rows.map(({ firstDay: from, lastDay: to, takenOut, request: { employeeId }, ...leave }) => ({ ...leave, employeeId, from, to, takenOut: takenOut.map(formatDay) }));
}

/** From the first to the last day of all of them. Null without any. */
export const spanOf = (leaves: readonly Pick<LeaveAsk, 'from' | 'to'>[]): { from: Date; to: Date } | null =>
  leaves.length ? leaves.reduce(({ from, to }, one) => ({ from: one.from < from ? one.from : from, to: one.to > to ? one.to : to }), leaves[0]) : null;

/** Every half of these leaves, and of each other leave of these people with an unpaid one. */
export async function loadHalves(db: Pick<Tx, 'hrLeaveDay'>, companyId: string, employeeIds: string[], requestIds: string[]): Promise<(StoredHalf & { employeeId: string })[]> {
  const rows = await db.hrLeaveDay.findMany({
    where: { companyId, employeeId: { in: employeeIds }, OR: [{ requestId: { in: requestIds } }, { request: { leaveDays: { some: { paid: false } } } }] },
    omit: { companyId: true },
  });
  return rows.map(({ date, ...half }) => ({ ...half, date: formatDay(date) }));
}
