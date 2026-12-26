import type { Prisma } from '@prisma/client';
import { loadCopies } from '../attendance/locked-days';
import type { PayDay } from '../attendance/pay-day';
import { monthOf } from '../attendance/person-days';

/**
 * The days of a month for the pay, by the person. LOCKED: the copy, as the month was when it was closed. NOW: the same with what HR
 * changed since the month was paid; the difference between the two is paid or taken later. A day that is not closed is in neither.
 */
export async function loadPayDays(db: Pick<Prisma.TransactionClient, 'hrLockedDay' | 'hrPaidDayChange'>, companyId: string, employeeIds: string[], month: Date, which: 'LOCKED' | 'NOW'): Promise<Map<string, PayDay[]>> {
  const copies = await loadCopies(db, companyId, employeeIds, ...monthOf(month));
  return new Map([...copies].map(([id, days]) => [id, [...days.values()].map(({ pay, change }) => (which === 'NOW' && change ? change.pay : pay)).sort((a, b) => a.date.localeCompare(b.date))]));
}

/** The same for one person. */
export const payDays = async (db: Parameters<typeof loadPayDays>[0], companyId: string, employeeId: string, month: Date, which: 'LOCKED' | 'NOW'): Promise<PayDay[]> =>
  (await loadPayDays(db, companyId, [employeeId], month, which)).get(employeeId) ?? [];

/** So many months back a paid day can still change. */
const MONTHS_BACK = 12;
export const isTooLongAgo = (month: Date, today: Date): boolean => month < new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - MONTHS_BACK, 1));
