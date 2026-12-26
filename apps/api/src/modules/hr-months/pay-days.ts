import type { Prisma } from '@prisma/client';
import { loadCopies } from '../attendance/locked-days';
import type { PayDay } from '../attendance/pay-day';
import { monthOf } from '../attendance/person-days';

/**
 * The days of a month for the pay, by the person. LOCKED: the copy, as the month was when it was closed. NOW: the same with what HR
 * changed since the month was paid; the difference between the two is paid or taken later. A day that is not closed is in neither.
 */
export async function loadPayDays(db: Pick<Prisma.TransactionClient, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], month: Date, which: 'LOCKED' | 'NOW'): Promise<Map<string, PayDay[]>> {
  return loadPayDaysOf(db, companyId, employeeIds, monthOf(month), which);
}

/** The same from one day to another, both included. */
export async function loadPayDaysOf(db: Parameters<typeof loadPayDays>[0], companyId: string, employeeIds: string[], [from, to]: readonly [Date, Date], which: 'LOCKED' | 'NOW'): Promise<Map<string, PayDay[]>> {
  const copies = await loadCopies(db, companyId, employeeIds, from, to);
  return new Map([...copies].map(([id, days]) => [id, [...days.values()].map(({ pay, change }) => (which === 'NOW' && change ? change.pay : pay)).sort((a, b) => a.date.localeCompare(b.date))]));
}

/** The same for one person. */
export const payDays = async (db: Parameters<typeof loadPayDays>[0], companyId: string, employeeId: string, month: Date, which: 'LOCKED' | 'NOW'): Promise<PayDay[]> =>
  (await loadPayDays(db, companyId, [employeeId], month, which)).get(employeeId) ?? [];
