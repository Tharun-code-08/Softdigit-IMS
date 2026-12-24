import type { Prisma } from '@prisma/client';
import { firstOwnerId, settleStaffLogins, type LoginEnds } from '../../common/auth/leaver-logins';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import type { PrismaService } from '../../prisma/prisma.service';
import { recordHrChange, recordLoginEvent } from '../employees/hr-history';
import { hasLeft } from '../employees/leaving';
import { inWords } from '../hr-setup/refusals';
import { formatDay } from '../payroll/pay-lines';
import type { JobState, LastDay, Person } from './job-state';

/** For so many whole days more the phone may send its last check-ins. */
const DAYS_TO_SEND = 2;

export type Clock = { now: Date; timeZone: string };

/**
 * When the staff login of a person ends; null while they work here. Never by the last day alone: somebody who is active
 * with an old last day still works here. Somebody who left without a day ends now.
 */
export function loginEnds({ status, isActive, exitDate }: Pick<Person, 'status' | 'isActive' | 'exitDate'>, lastDay: Pick<LastDay, 'enteredById' | 'enteredAt'> | null, { now, timeZone }: Clock): LoginEnds | null {
  if (!hasLeft({ status, isActive }) && !(status === 'ON_NOTICE' && exitDate)) return null;
  if (!exitDate) return { workEndedAt: now, sendsUntil: now };
  // Entered late by somebody: the phone gets its two days from the day of entry on.
  const entered = lastDay?.enteredById ? businessDate(lastDay.enteredAt, timeZone) : exitDate;
  const startOfDayAfter = (day: Date, days: number) => startOfDayIn(formatDay(new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + days))), timeZone);
  return { workEndedAt: startOfDayAfter(exitDate, 1), sendsUntil: startOfDayAfter(entered > exitDate ? entered : exitDate, DAYS_TO_SEND + 1) };
}

/** The same for an employee as they are stored; undefined when there is none. */
export async function endsOf(db: Pick<Prisma.TransactionClient, 'employee' | 'hrLastDay'>, who: Prisma.EmployeeWhereInput & { companyId: string }, clock: Clock): Promise<LoginEnds | null | undefined> {
  const person = await db.employee.findFirst({ where: who, select: { id: true, status: true, isActive: true, exitDate: true } });
  if (!person) return undefined;
  const lastDay = await db.hrLastDay.findFirst({ where: { companyId: who.companyId, employeeId: person.id, takenBackAt: null }, select: { enteredById: true, enteredAt: true } });
  return loginEnds(person, lastDay, clock);
}

/** Whose name stands in the history for what the server does by itself: whoever entered the last day, or the Owner. */
export const standsFor = async (tx: Prisma.TransactionClient, { person, lastDay }: JobState): Promise<string | null> => lastDay?.enteredById ?? firstOwnerId(tx, person.companyId);

/** Closes and opens the staff logins of a locked person as their last day says. `user`: whoever changes it, when a person does. */
export async function settleLogin(tx: Prisma.TransactionClient, db: PrismaService, state: JobState, clock: Clock, user?: RequestUser): Promise<void> {
  const { person, lastDay } = state;
  const { id: employeeId, companyId, userId, exitDate } = person;
  const { closed, opened, cancelled, hrInvitations } = await settleStaffLogins(tx, db, { companyId, employeeId, userId }, {
    ends: loginEnds(person, lastDay, clock), endsOf: (other) => endsOf(tx, { ...other, companyId }, clock), now: clock.now, actor: user,
  });
  if (!closed && !opened && !cancelled && !hrInvitations.length) return;
  if (closed || opened) await tx.hrLastDay.updateMany({ where: { companyId, employeeId, takenBackAt: null }, data: { loginClosedAt: closed ? clock.now : null } });
  const actorId = (opened && user?.id) || (await standsFor(tx, state));
  if (!actorId) return;
  const event = { companyId, actorId, employeeId };
  const why = exitDate ? `last day was ${inWords(exitDate)}` : 'this person has left';
  if (cancelled) await recordLoginEvent(tx, { ...event, action: 'LOGIN_INVITATION_CANCELLED' });
  for (const email of hrInvitations) await recordHrChange(tx, { id: actorId, companyId }, { action: 'HR_INVITATION_CANCELLED', employeeId, changes: [{ field: 'email', to: email }], reason: `By the system: ${why}` });
  if (closed) await recordLoginEvent(tx, { ...event, action: 'LOGIN_CLOSED', reason: `Closed by the system: ${why}` });
  if (opened) await recordLoginEvent(tx, { ...event, action: 'LOGIN_OPENED_AGAIN' });
}
