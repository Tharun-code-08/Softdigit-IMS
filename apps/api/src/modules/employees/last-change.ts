import type { Prisma } from '@prisma/client';
import { startOfDayIn } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import type { Who } from '../hr-job/job-store';
import { formatDay } from '../payroll/pay-lines';
import { ACCOUNT_ACTIONS } from './hr-history';

type Db = Pick<Prisma.TransactionClient, 'hrHistory' | 'hrBankAccount' | 'tenantRegionalSettings'>;
type Change = { changedById: string | null; changedAt: Date };

/**
 * Who changed the person last, and when: on the form, by another bank account, or by one that was entered ahead and has
 * started since. What else the clock changed has a reason.
 */
export async function lastChange(tx: Db, who: Who): Promise<Change> {
  const last = await tx.hrHistory.findFirst({
    where: { ...who, action: { in: ['EMPLOYEE_CHANGED', ...ACCOUNT_ACTIONS] }, reason: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { actorId: true, createdAt: true },
  });
  const started = await lastStart(tx, who);
  if (started && (!last || started.changedAt > last.createdAt)) return started;
  return { changedById: last?.actorId ?? null, changedAt: last?.createdAt ?? new Date() };
}

/** The account that was entered ahead and started last, by whoever entered it, from the beginning of its first day. */
async function lastStart(tx: Db, who: Who): Promise<Change | null> {
  const lines = await tx.hrBankAccount.findMany({ where: { ...who, applied: true, validFrom: { not: null } }, orderBy: [{ validFrom: 'desc' }, { enteredAt: 'desc' }] });
  const timeZone = await companyTimeZone(tx, who.companyId);
  const starts = lines.map((line) => ({ ...line, changedAt: startOfDayIn(formatDay(line.validFrom!), timeZone) }));
  // One that lies ahead again, after the clocks of the company were set back, says nothing about now.
  const now = new Date();
  const ahead = starts.find(({ enteredAt, changedAt }) => enteredAt < changedAt && changedAt <= now);
  return ahead ? { changedById: ahead.enteredById, changedAt: ahead.changedAt } : null;
}
