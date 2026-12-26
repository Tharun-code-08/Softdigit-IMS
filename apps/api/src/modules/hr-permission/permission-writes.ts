import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { recordHrChanges, type HrChange } from '../employees/hr-history';
import { loadOpenDays } from '../hr-setup/month-lock';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { paidNow, type PermissionMinutes } from './permission-count';
import type { Planned } from './permission-plan';
import { loadOpenPermissions, monthAround, clockTimesOf, type AskedTimes } from './permission.loader';

type Tx = Prisma.TransactionClient;

/** What a permission was before a step, or what was asked for. */
export type PermissionBefore = { date: string; from: string; to: string; minutes: number; unpaidMinutes: number };
export const asPermissionStep = (times: AskedTimes, { paidMinutes, unpaidMinutes }: Pick<PermissionMinutes, 'paidMinutes' | 'unpaidMinutes'>): PermissionBefore =>
  ({ date: formatDay(times.date), ...clockTimesOf(times), minutes: paidMinutes + unpaidMinutes, unpaidMinutes });

export const storedOf = ({ times: { date, fromMinute, toMinute }, limits, paidMinutes, unpaidMinutes, monthUsed }: Planned) => ({ date, fromMinute, toMinute, ...limits, paidMinutes, unpaidMinutes, monthUsed });

/** What the history says: always the day and the times, which say which permission it is, and the unpaid minutes where there are any. */
export function permissionChanges(was: PermissionBefore | null, is: PermissionBefore): HrChange[] {
  const always = (['date', 'permissionFrom', 'permissionTo'] as const).map((field): HrChange => {
    const of = { date: 'date', permissionFrom: 'from', permissionTo: 'to' }[field] as 'date' | 'from' | 'to';
    return { field, from: was && was[of] !== is[of] ? was[of] : null, to: is[of] };
  });
  const before = was?.unpaidMinutes ?? 0;
  return before === is.unpaidMinutes ? always : [...always, { field: 'unpaidMinutes', from: was ? String(before) : null, to: String(is.unpaidMinutes) }];
}

/**
 * One of the month is gone: those that were unpaid only because the month was used up are paid now, as far as their days can
 * still change. With the person locked. `month`: any day of it. `isOwn`: whoever changes it works for HR and it is their own, so
 * nothing of theirs up to today is paid by it: that takes the Owner.
 */
export async function payAgain(tx: Tx, user: Pick<RequestUser, 'id' | 'companyId'>, companyId: string, employeeId: string, month: Date, { today, now, isOwn }: { today: Date; now: Date; isOwn: boolean }): Promise<void> {
  const [first, last] = monthAround(month);
  const ofMonth = (await loadOpenPermissions(tx, companyId, [employeeId], first, last)).filter(({ status }) => status === 'APPROVED');
  const from = isOwn ? dayAfter(today) : (await loadOpenDays(tx, companyId, today)).payFrom;
  // Days that are closed stay as they are, also of somebody who was closed alone. None of these takes the place of one that can be paid.
  const closed = new Set((await tx.hrLockedDay.findMany({ where: { companyId, employeeId, standing: true, date: { gte: first, lte: last } }, select: { date: true } })).map(({ date }) => date.getTime()));
  const paid = paidNow(ofMonth.filter(({ monthUsed, date }) => !monthUsed || (date >= from && !closed.has(date.getTime()))));
  if (!paid.length) return;
  const rowOf = new Map(ofMonth.map((row) => [row.requestId, row]));
  for (const { requestId, paidMinutes, unpaidMinutes } of paid) {
    await tx.hrPermissionRequest.update({ where: { requestId }, data: { paidMinutes, unpaidMinutes, monthUsed: false } });
    await tx.hrRequest.update({ where: { id: requestId }, data: { version: { increment: 1 }, changedById: user.id, changedAt: now } });
    await tx.hrRequestStep.create({ data: { companyId, requestId, kind: 'RECOUNTED', at: now, before: asPermissionStep(rowOf.get(requestId)!, rowOf.get(requestId)!) } });
  }
  await recordHrChanges(tx, user as RequestUser, {
    action: 'PERMISSION_COUNTED_AGAIN', reason: 'Counted again by the system',
    people: paid.map((one) => ({ employeeId, changes: permissionChanges(asPermissionStep(rowOf.get(one.requestId)!, rowOf.get(one.requestId)!), asPermissionStep(rowOf.get(one.requestId)!, one)) })),
  });
}
