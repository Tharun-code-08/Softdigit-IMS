import type { Employee, Prisma } from '@prisma/client';
import { businessDate } from '../../../common/utils/business-date';
import { FINISHED, MONTHS_BACK } from '../month/finished';
import { isOwedIn } from '../month/whose-months';
import { monthsLater } from '../pay-months';
import { groupBy } from '../run-staff';
import { firstPayMonth } from '../setup/setup.loader';
import { later } from '../statutory/covers';
import { heldMonths } from './held';
import { loadLeaverDue } from './other.loader';
import { lastPays, type LeaverFacts } from './other-runs';

type Person = Pick<Employee, 'id' | 'name' | 'joiningDate' | 'exitDate' | 'status' | 'isActive' | 'createdAt'>;

/** Whose last pay still needs somebody, of these people. Null: the new payroll has not been started. */
export async function loadLastPays(db: Prisma.TransactionClient, companyId: string, people: readonly Person[], today: Date, timeZone: string): Promise<ReturnType<typeof lastPays> | null> {
  const firstMonth = await firstPayMonth(db, companyId);
  if (!firstMonth) return null;
  const since = later(firstMonth, monthsLater(today, -MONTHS_BACK));
  const left = people.filter(({ exitDate }) => exitDate && exitDate <= today && exitDate >= since);
  if (!left.length) return [];
  const employeeId = { in: left.map(({ id }) => id) };
  const [held, marks, runs, dueOf] = await Promise.all([
    heldMonths(db, companyId, { employeeId, holdsMonth: { not: null } }),
    db.hrPersonStatutory.findMany({ where: { companyId, employeeId, notPaidFrom: { not: null } }, select: { employeeId: true, notPaidFrom: true } }),
    db.payrollRun.findMany({ where: { companyId, ...FINISHED, type: 'LEAVER', people: { some: { employeeId } } }, select: { lastDay: true, people: { select: { employeeId: true } } } }),
    loadLeaverDue(db, companyId, left.map(({ id, exitDate }) => ({ employeeId: id, lastDay: exitDate! }))),
  ]);
  const lastDaysOf = groupBy(runs.flatMap(({ lastDay, people: of }) => of.map((one) => ({ ...one, lastDay }))), (one) => one.employeeId);
  const facts = left.map((person): LeaverFacts => {
    const { id, name, joiningDate, createdAt } = person;
    const lastDay = person.exitDate!;
    // As a run reads it: nobody is owed a month from before they were added here.
    const owed = { ...person, notPaidFrom: marks.find((mark) => mark.employeeId === id)?.notPaidFrom ?? null, addedIn: joiningDate ? null : monthsLater(businessDate(createdAt, timeZone), 0) };
    const months: Date[] = [];
    for (let month = later(firstMonth, monthsLater(lastDay, -MONTHS_BACK)); month <= lastDay; month = monthsLater(month, 1)) if (isOwedIn(owed, month)) months.push(month);
    const isHeld = (month: Date) => !!held.get(id)?.some((one) => one.month.getTime() === month.getTime());
    return {
      id, name, lastDay, due: dueOf({ employeeId: id, lastDay }), isPaidHere: months.length > 0, hasOpenMonth: months.some((month) => !isHeld(month)),
      hasLeaverRun: !!lastDaysOf.get(id)?.some((one) => one.lastDay?.getTime() === lastDay.getTime()),
    };
  });
  return lastPays(facts, firstMonth, today);
}
