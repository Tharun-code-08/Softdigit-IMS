import { Prisma } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { RosterHoliday, RosterPerson } from './roster-day';

type Db = Pick<Prisma.TransactionClient, 'employee' | 'hrHomeShop' | 'hrUsualShift' | 'hrRosterDay' | 'hrHoliday' | 'shift'>;

/**
 * Everything rosterDays needs, for many people and a range of days: six queries, however many people and days. The usual
 * lines are all there, also those that start after the range. People of another company are not in the answer.
 */
export async function loadRoster(db: Db, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<{ people: Map<string, RosterPerson>; holidays: RosterHoliday[] }> {
  const theirs = { companyId, employeeId: { in: employeeIds } };
  const [employees, homeShops, usual, days, holidays] = await Promise.all([
    db.employee.findMany({ where: { companyId, id: { in: employeeIds } }, select: { id: true, joiningDate: true, exitDate: true, status: true, isActive: true, shopId: true } }),
    db.hrHomeShop.findMany({ where: theirs, select: { employeeId: true, validFrom: true, shopId: true } }),
    db.hrUsualShift.findMany({ where: theirs, orderBy: { validFrom: 'asc' }, select: { id: true, employeeId: true, validFrom: true, shiftId: true, weeklyOffs: true } }),
    db.hrRosterDay.findMany({ where: { ...theirs, date: { gte: from, lte: to } }, select: { employeeId: true, date: true, shiftId: true } }),
    db.hrHoliday.findMany({ where: { companyId, date: { gte: from, lte: to } }, select: { date: true, name: true, allShops: true, shops: { select: { shopId: true } } } }),
  ]);
  // After the lines, so that every shift they name is found: one may be added and given at this moment.
  const used = [...new Set([...usual, ...days].flatMap(({ shiftId }) => shiftId ?? []))];
  const shifts = await db.shift.findMany({ where: { companyId, id: { in: used } }, select: { id: true, name: true, versions: { select: { validFrom: true, starts: true, ends: true } } } });
  const shiftOf = new Map(shifts.map((shift) => [shift.id, shift]));
  const [shopsOf, usualOf, daysOf] = [groupBy(homeShops, (row) => row.employeeId), groupBy(usual, (row) => row.employeeId), groupBy(days, (row) => row.employeeId)];
  return {
    people: new Map(employees.map(({ id, shopId, ...employment }) => [id, {
      ...employment,
      // An older server that runs during a release writes no lines: then the shop of the record holds on every day.
      homeShops: shopsOf.get(id) ?? [{ validFrom: null, shopId }],
      usual: (usualOf.get(id) ?? []).map(({ shiftId, ...line }) => ({ ...line, shift: shiftOf.get(shiftId)! })),
      days: (daysOf.get(id) ?? []).map(({ date, shiftId }) => ({ date, shift: shiftId === null ? null : shiftOf.get(shiftId)! })),
    }])),
    holidays: holidays.map(({ shops, ...holiday }) => ({ ...holiday, shopIds: shops.map(({ shopId }) => shopId) })),
  };
}

/**
 * For SQL on `employees e`: joins the first and the last day of a period on which the person works here, and leaves out
 * people without one. The same rule as workingPeriod in roster-day.ts; without `to` there is no end.
 */
export const workingDays = (from: Date, to: Date | null) => Prisma.sql`
  JOIN LATERAL (
    SELECT GREATEST(${formatDay(from)}::date, e.joining_date) AS first, LEAST(${to ? formatDay(to) : 'infinity'}::date, e.exit_date) AS last
  ) works ON works.first <= works.last AND (e.exit_date IS NOT NULL OR (e.is_active AND e.status <> 'EXITED'))`;

/** How many people have a shift on this day or later: as the usual one, or on a roster day. Only days they work here count. */
export async function peopleWithShift(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, shiftId: string, day: Date): Promise<number> {
  const [{ people }] = await tx.$queryRaw<{ people: number }[]>`
    SELECT count(*)::int AS people FROM employees e ${workingDays(day, null)}
    WHERE e.company_id = ${companyId}::uuid AND (
      EXISTS (SELECT 1 FROM hr_roster_days d WHERE d.employee_id = e.id AND d.shift_id = ${shiftId}::uuid AND d.date BETWEEN works.first AND works.last)
      OR EXISTS (
        SELECT 1 FROM hr_usual_shifts u
        WHERE u.employee_id = e.id AND u.shift_id = ${shiftId}::uuid AND u.valid_from <= works.last
          AND NOT EXISTS (SELECT 1 FROM hr_usual_shifts later WHERE later.employee_id = e.id AND later.valid_from > u.valid_from AND later.valid_from <= ${formatDay(day)}::date)
      )
    )`;
  return people;
}
