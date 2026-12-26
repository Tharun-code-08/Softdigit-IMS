import { MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { contactAmong, contactsIn } from '../hr-settings/hr-contact';
import { workingPeriod } from '../hr-setup/roster-day';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { AskingPerson, Manager, People, WaitsFor } from './request-turn';

type Tx = Prisma.TransactionClient;

/** Who has a request, as people see it. `name`: null when the login is gone. */
export type DeciderView = { as: WaitsFor['as']; name: string | null; designation: string | null };

const EMPLOYMENT = { id: true, name: true, designation: true, userId: true, joiningDate: true, exitDate: true, status: true, isActive: true } as const;
const WITH_MANAGERS = { ...EMPLOYMENT, reportsTo: { select: { ...EMPLOYMENT, reportsTo: { select: EMPLOYMENT } } } } as const;
type Staff = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYMENT }>;
type Login = { userId: string; name: string; ownEmployeeId: string | null; isHr: boolean; isOwner: boolean; isBlocked: boolean };

/** Everything that request-turn.ts asks about some people and those above them. */
export type RequestPeople = {
  personOf: (employeeId: string) => AskingPerson;
  /** `filedBy`: the login that sent it for the person. A manager with that login, or with another one of the same person, is left out. */
  peopleOf: (employeeId: string, filedBy: string | null) => People;
  viewOf: (now: WaitsFor) => DeciderView;
};

/** In the company of the transaction, or of the request. */
export async function loadRequestPeople(db: Tx, companyId: string, employeeIds: string[]): Promise<RequestPeople> {
  const [today, lines, contacts, asking, memberships] = await Promise.all([
    companyToday(db, companyId), loadCompanyRules(db, companyId), contactsIn(db, companyId),
    db.employee.findMany({ where: { companyId, id: { in: employeeIds } }, select: WITH_MANAGERS }),
    db.companyMembership.findMany({
      where: { companyId, status: { not: MembershipStatus.REMOVED } },
      select: { userId: true, ownEmployeeId: true, isHr: true, status: true, workEndedAt: true, role: { select: { name: true } }, user: { select: { name: true, isActive: true } } },
    }),
  ]);
  const now = new Date();
  const logins = memberships.map(({ userId, ownEmployeeId, isHr, status, workEndedAt, role, user }): Login => ({
    userId, name: user.name, ownEmployeeId, isHr, isOwner: role.name === RoleName.OWNER && status === MembershipStatus.ACTIVE,
    isBlocked: status !== MembershipStatus.ACTIVE || !user.isActive || (workEndedAt !== null && workEndedAt <= now),
  }));
  const loginOf = new Map(logins.map((login) => [login.userId, login]));
  const contact = contactAmong(contacts, lines, today);
  const ownId = contact && loginOf.get(contact.userId)?.ownEmployeeId;
  const ofContact = contact ? await db.employee.findMany({ where: { companyId, OR: [{ userId: contact.userId }, ...(ownId ? [{ id: ownId }] : [])] }, select: EMPLOYMENT }) : [];

  // Whoever stands for HR and has left has no requests any more, as a manager who has left. The Owner gets them.
  const isContactHere = !ofContact.length || ofContact.some((person) => workingPeriod(person, today, null));

  const managersOf = new Map(asking.map(({ id, reportsTo }) => [id, reportsTo ? [reportsTo, ...(reportsTo.reportsTo ? [reportsTo.reportsTo] : [])] : []]));
  const everybody: Staff[] = [...[...managersOf.values()].flat(), ...ofContact];
  const isAway = await onLeaveAllDay(db, companyId, everybody.map(({ id }) => id), today);
  const personById = new Map(asking.map((person) => [person.id, person]));

  const managerOf = (manager: Staff, filer: Login | undefined): Manager => {
    const login = manager.userId ? loginOf.get(manager.userId) : undefined;
    return { userId: login && filer?.ownEmployeeId !== manager.id ? login.userId : null, hasLeft: !workingPeriod(manager, today, today), isBlocked: !!login?.isBlocked, isAway: isAway.has(manager.id) };
  };
  return {
    personOf: (employeeId) => {
      const userId = personById.get(employeeId)?.userId ?? null;
      const own = logins.filter((login) => login.userId === userId || login.ownEmployeeId === employeeId);
      return { userId, isOwner: own.some((login) => login.isOwner), worksForHr: own.some((login) => login.isHr) };
    },
    peopleOf: (employeeId, filedBy) => ({
      managers: (managersOf.get(employeeId) ?? []).map((manager) => managerOf(manager, filedBy ? loginOf.get(filedBy) : undefined)),
      hr: contact && isContactHere ? { userId: contact.userId, isOwner: contact.role === 'OWNER', isAway: ofContact.some(({ id }) => isAway.has(id)) } : null,
    }),
    viewOf: ({ as, userId }) => {
      if (as === 'MANAGER') {
        const manager = everybody.find((one) => one.userId === userId);
        return { as, name: manager?.name ?? (userId && loginOf.get(userId)?.name) ?? null, designation: manager?.designation ?? null };
      }
      // Somebody else can stand for HR since then.
      const decider = as === 'OWNER' ? contacts.find(({ role }) => role === 'OWNER') : (contacts.find((one) => one.userId === userId) ?? contact);
      return { as: decider?.role ?? as, name: decider?.name ?? null, designation: (decider && decider.userId === contact?.userId && ofContact[0]?.designation) || null };
    },
  };
}

/**
 * The first day from `first` on for which the person can ask for leave or permission. What an Owner asks for counts at once, so a day
 * of a closed month is none of theirs. Everybody else can ask for it: the request goes to who can open the month.
 */
export async function firstDayFor(db: Tx, companyId: string, employeeId: string, first: Date): Promise<Date> {
  const rows = await db.hrLockedDay.findMany({ where: { companyId, employeeId, standing: true, date: { gte: first } }, select: { date: true } });
  const closed = new Set(rows.map(({ date }) => formatDay(date)));
  if (!closed.has(formatDay(first)) || !(await loadRequestPeople(db, companyId, [employeeId])).personOf(employeeId).isOwner) return first;
  let day = first;
  while (closed.has(formatDay(day))) day = dayAfter(day);
  return day;
}

/** Who has approved leave for the whole of a day. On a day off or a holiday nobody has. */
async function onLeaveAllDay(db: Pick<Tx, 'hrLeaveDay'>, companyId: string, employeeIds: string[], day: Date): Promise<Set<string>> {
  if (!employeeIds.length) return new Set();
  const halves = await db.hrLeaveDay.findMany({ where: { companyId, date: day, employeeId: { in: employeeIds } }, select: { employeeId: true } });
  return new Set([...groupBy(halves, ({ employeeId }) => employeeId)].filter(([, theirs]) => theirs.length === 2).map(([id]) => id));
}

/** Whether somebody works for HR, by any login of theirs. For a list of many people, where nothing else is asked. */
export async function loadHrMarks(db: Pick<Tx, 'companyMembership'>, companyId: string): Promise<(employee: { id: string; userId: string | null }) => boolean> {
  const marked = await db.companyMembership.findMany({ where: { companyId, isHr: true, status: { not: MembershipStatus.REMOVED } }, select: { userId: true, ownEmployeeId: true } });
  return ({ id, userId }) => marked.some((login) => login.userId === userId || login.ownEmployeeId === id);
}
