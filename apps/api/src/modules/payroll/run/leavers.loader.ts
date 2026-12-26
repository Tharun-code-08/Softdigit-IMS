import type { Employee, Prisma } from '@prisma/client';
import { finishedMonths } from '../finished-months';
import { MONTHS_BACK } from '../month/finished';
import { isOwedIn, openMonth } from '../month/whose-months';
import { formatDay } from '../pay-lines';
import { monthsLater } from '../pay-months';
import { groupBy } from '../run-staff';
import { firstPayMonth } from '../setup/setup.loader';
import { later } from '../statutory/covers';
import { heldMonths } from './held';
import { monthsInOwnersDrafts } from './whose-month.loader';

/** The last working day of somebody who has left; null: they work here. `inMonthlyRun`: only with a last day. False: only a leaver run can still pay them or take something. */
export type Leaver = { lastDay: string | null; inMonthlyRun?: boolean };
type Person = Pick<Employee, 'id' | 'payHiddenAt' | 'joiningDate' | 'exitDate' | 'status' | 'isActive'>;

/** Whether a month of somebody who has left still goes into a monthly run: one that is not held, and whose own run is not finished. */
export async function loadLeavers(db: Prisma.TransactionClient, companyId: string, people: readonly Person[], today: Date): Promise<(id: string) => Leaver> {
  const left = people.filter(({ exitDate }) => exitDate && exitDate < today);
  const firstMonth = left.length ? await firstPayMonth(db, companyId) : null;
  // Nobody has left, or there is no run of the new payroll that could have one of their months.
  if (!firstMonth) return () => ({ lastDay: null });
  const employeeId = { in: left.map(({ id }) => id) };
  const [held, drafted, ofHr, ofOwner, marks, leftOut] = await Promise.all([
    heldMonths(db, companyId, { employeeId, holdsMonth: { not: null } }),
    monthsInOwnersDrafts(db, companyId, { employeeId }),
    finishedMonths(db, companyId),
    finishedMonths(db, companyId, true),
    db.hrPersonStatutory.findMany({ where: { companyId, employeeId, notPaidFrom: { not: null } }, select: { employeeId: true, notPaidFrom: true } }),
    db.hrPayInput.findMany({ where: { companyId, employeeId, kind: 'LEAVE_OUT', takenOutAt: null }, select: { employeeId: true, month: true } }),
  ]);
  const finishedRuns = [...ofHr.map((month) => ({ id: '', month, ownerOnly: false })), ...ofOwner.map((month) => ({ id: '', month, ownerOnly: true }))];
  const outOf = groupBy(leftOut, (input) => input.employeeId);
  const isIn = (months: readonly { month: Date }[] | undefined, month: Date) => !!months?.some((one) => one.month.getTime() === month.getTime());
  const leavers = new Map(left.map((person): [string, Leaver] => {
    const { id, exitDate, payHiddenAt } = person;
    const notPaidFrom = marks.find((mark) => mark.employeeId === id)?.notPaidFrom ?? null;
    const whose = { isHidden: payHiddenAt !== null, taken: undefined, isLastWay: false };
    const isAhead = (month: Date) =>
      !isIn(held.get(id), month) && !isIn(outOf.get(id), month) && isOwedIn({ ...person, notPaidFrom, addedIn: null }, month) && !openMonth({ whose, ownersDrafts: drafted.get(id) ?? [] }, { finishedRuns }, month).isMissed;
    let inMonthlyRun = false;
    for (let month = later(firstMonth, monthsLater(exitDate!, -MONTHS_BACK)); month <= exitDate!; month = monthsLater(month, 1)) inMonthlyRun ||= isAhead(month);
    return [id, { lastDay: formatDay(exitDate!), inMonthlyRun }];
  }));
  return (id) => leavers.get(id) ?? { lastDay: null };
}
