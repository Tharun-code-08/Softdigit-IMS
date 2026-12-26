import type { HrPermissionRequest, HrRequestStatus, Prisma } from '@prisma/client';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { loadPeople } from '../attendance/attendance.loader';
import { askedSpan, shiftSpan, workDays, type ShiftSpan, type Span, type WorkDay } from '../attendance/punch-days';
import { toTime } from '../hr-setup/shift-times';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { halfWith } from './permission-count';

type Tx = Prisma.TransactionClient;

/** The times of a permission. The day is that of the shift. */
export type AskedTimes = { date: Date; fromMinute: number; toMinute: number };
export type OpenPermission = HrPermissionRequest & { employeeId: string; status: HrRequestStatus; receivedAt: Date };

export const clockTimesOf = ({ fromMinute, toMinute }: Omit<AskedTimes, 'date'>) => ({ from: toTime(fromMinute), to: toTime(toMinute) });

/** Permission that nobody can have twice: what is approved, and what still waits. */
export async function loadOpenPermissions(db: Pick<Tx, 'hrPermissionRequest'>, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<OpenPermission[]> {
  const rows = await db.hrPermissionRequest.findMany({
    where: { companyId, date: { gte: from, lte: to }, request: { employeeId: { in: employeeIds }, status: { in: ['APPROVED', 'WAITING'] } } },
    include: { request: { select: { employeeId: true, status: true, receivedAt: true } } },
  });
  return rows.map(({ request, ...row }) => ({ ...row, ...request }));
}

export const monthAround = (day: Date): [Date, Date] => [new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)), new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0))];

/** The days of these people as the roster has them, by the person and the day. */
export async function loadWorkDays(db: Tx, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<(employeeId: string, date: Date) => WorkDay | undefined> {
  const people = await loadPeople(db, companyId, employeeIds, from, to);
  const days = new Map([...people].map(([id, facts]) => [id, new Map(workDays(facts, from, to).map((day) => [day.date, day]))]));
  return (employeeId, date) => days.get(employeeId)?.get(formatDay(date));
}

/** The shift of a day on which somebody can have permission, and the times inside it, which can lie outside a shift that was changed since. Null on a day off, on a holiday and without a shift. */
export function spanOn(day: WorkDay | undefined, times: Omit<AskedTimes, 'date'>, timeZone: string): { shift: ShiftSpan; span: Span } | null {
  if (!day?.shift || day.holiday !== null) return null;
  return { shift: shiftSpan(day, timeZone)!, span: askedSpan(day.date, day.shift, clockTimesOf(times), timeZone) };
}

/** Which halves of a day open permissions touch, for leave of half a day. All of it where the shift is not known any more. */
export async function permissionHalves(db: Tx, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<{ employeeId: string; requestId: string; date: Date; part: 'WHOLE' | 'FIRST' | 'SECOND'; isWaiting: boolean }[]> {
  const rows = await loadOpenPermissions(db, companyId, employeeIds, from, to);
  if (!rows.length) return [];
  const [dayOf, timeZone] = [await loadWorkDays(db, companyId, [...new Set(rows.map(({ employeeId }) => employeeId))], from, to), await companyTimeZone(db, companyId)];
  return rows.map((row) => {
    const found = spanOn(dayOf(row.employeeId, row.date), row, timeZone);
    return { employeeId: row.employeeId, requestId: row.requestId, date: row.date, part: (found && halfWith(found.span, found.shift)) ?? 'WHOLE', isWaiting: row.status === 'WAITING' };
  });
}

export const byEmployee = <T extends { employeeId: string }>(rows: T[]): Map<string, T[]> => groupBy(rows, ({ employeeId }) => employeeId);
