import type { Prisma } from '@prisma/client';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { lockHrSetup } from '../hr-setup/hr-setup-changes';
import { parseDay } from '../payroll/pay-lines';
import { startIsClosed, switchInsideAYear } from './leave-refusals';
import { wrongSwitch, type LeaveStart, type TypeFacts } from './leave-rules';

type Tx = Prisma.TransactionClient;

/** The two settings that leave hangs on. Null: leave has no first day here yet. */
export async function leaveStartOf(db: Pick<Tx, 'hrCompanyRule'>, companyId: string, today: Date): Promise<LeaveStart | null> {
  const lines = await loadCompanyRules(db, companyId);
  const from = ruleOn(lines, 'LEAVE_FROM', today);
  return from === null ? null : { yearStart: ruleOn(lines, 'LEAVE_YEAR_START', today), from: parseDay(from) };
}

/** Every leave type of the company with all its rules, also those in the archive. */
export async function readTypes(db: Pick<Tx, 'hrLeaveType'>, companyId: string): Promise<TypeFacts[]> {
  const types = await db.hrLeaveType.findMany({
    where: { companyId },
    select: { id: true, kind: true, name: true, shortName: true, archived: true, restoredOn: true, versions: { omit: { companyId: true, typeId: true } } },
  });
  return types.map((type) => ({ ...type, versions: type.versions.map((version) => ({ ...version, days: Number(version.days) })) }));
}

/** Whether anybody has a line in the ledger. From then on the first day of leave and the start of the leave year stay as they are. */
export const hasLeaveLines = async (db: Pick<Tx, 'hrLeaveLine'>, companyId: string): Promise<boolean> =>
  (await db.hrLeaveLine.findFirst({ where: { companyId }, select: { id: true } })) !== null;

/** For a change of one of the two settings, once it is written in its transaction. Whoever writes a line has the same lock. */
export async function assertStartMayChange(tx: Tx, companyId: string, today: Date): Promise<void> {
  await lockHrSetup(tx, companyId, 'leave');
  if (await hasLeaveLines(tx, companyId)) throw startIsClosed();
  const start = await leaveStartOf(tx, companyId, today);
  for (const type of await readTypes(tx, companyId)) {
    const wrong = wrongSwitch(type, start);
    if (wrong) throw switchInsideAYear(wrong);
  }
}
