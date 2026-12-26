import type { Prisma } from '@prisma/client';
import { NORMAL_DAY } from '../attendance/extra-days';
import { type Copy, loadCopies } from '../attendance/locked-days';
import type { PayDay } from '../attendance/pay-day';
import { monthOf } from '../attendance/person-days';

/**
 * The days of a month for the pay, by the person. LOCKED: the copy, as the month was when it was closed. NOW: the same with what HR
 * changed since the month was paid; the difference between the two is paid or taken later. A day that is not closed is in neither.
 */
export async function loadPayDays(db: Pick<Prisma.TransactionClient, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], month: Date, which: 'LOCKED' | 'NOW'): Promise<Map<string, PayDay[]>> {
  return loadPayDaysOf(db, companyId, employeeIds, monthOf(month), which);
}

/**
 * With what the copy says beside the pay. `noAttendance`: a working day before attendance began in the shop, so nobody knows its hours.
 * `noShift`: on such a day the person had no usual shift yet, so it can have been a weekly day off. `holidayMinutes`: what was worked on a holiday with double pay, up to 8 hours.
 */
export type ClosedDay = PayDay & { noAttendance?: true; noShift?: true; holidayMinutes?: number };
function closedDay({ day, pay, change }: Copy, which: 'LOCKED' | 'NOW' | Date): ClosedDay {
  const of = which !== 'LOCKED' && change ? change.pay : pay;
  return {
    ...of, ...(day.state === 'NO_ATTENDANCE' && of.kind === 'SHIFT' && { noAttendance: true, ...(day.kind === 'NO_SHIFT' && { noShift: true }) }),
    ...(of.holidayHalves === 2 && { holidayMinutes: Math.min(NORMAL_DAY, day.workedMinutes) }),
  };
}

/** The same from one day to another, both included. A moment: with what HR had changed by then. */
export async function loadPayDaysOf(db: Parameters<typeof loadPayDays>[0], companyId: string, employeeIds: string[], [from, to]: readonly [Date, Date], which: 'LOCKED' | 'NOW' | Date): Promise<Map<string, ClosedDay[]>> {
  const copies = await loadCopies(db, companyId, employeeIds, from, to, which instanceof Date ? which : undefined);
  return new Map([...copies].map(([id, days]) => [id, [...days.values()].map((copy) => closedDay(copy, which)).sort((a, b) => a.date.localeCompare(b.date))]));
}

/** The same for one person. */
export const payDays = async (db: Parameters<typeof loadPayDays>[0], companyId: string, employeeId: string, month: Date, which: 'LOCKED' | 'NOW'): Promise<PayDay[]> =>
  (await loadPayDays(db, companyId, [employeeId], month, which)).get(employeeId) ?? [];

/** So many months back a paid day can still change. */
const MONTHS_BACK = 12;
export const isTooLongAgo = (month: Date, today: Date): boolean => month < new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - MONTHS_BACK, 1));
