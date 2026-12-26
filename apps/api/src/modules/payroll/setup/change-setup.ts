import { AuditAction, type HrPayroll, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AuditService } from '../../audit/audit.service';
import { recordHrChange, type HrChange, type PaySetupAction } from '../../employees/hr-history';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';

type Tx = Prisma.TransactionClient;
type Row = Omit<Prisma.HrPayrollUncheckedCreateInput, 'companyId' | 'version' | 'changedById' | 'changedAt'>;

/** The names in a change that the audit log keeps. The rest is only in the history: people without access to pay read the log. */
const LOGGED = ['place', 'kind', 'shop', 'state', 'defaultShop', 'from', 'firstMonth', 'line', 'account'];

/** `payroll` is null until something is saved. */
type SetupNow = { companyId: string; payroll: HrPayroll | null; today: Date };
/** The line of the history, and what changes in the row of the company. */
type SetupChange = { action: PaySetupAction; changes: HrChange[]; row?: Row };
/** Changes something in Pay setup and says what. Null: nothing, and then nothing is written. */
export type SetupWork = (tx: Tx, now: SetupNow) => Promise<SetupChange | null>;

/**
 * Every change of Pay setup goes through here, its places and shops included: they share one version, so a page that was
 * opened before any of them is refused.
 */
export async function changeSetup({ prisma, audit }: { prisma: PrismaService; audit: AuditService }, user: RequestUser, version: number, work: SetupWork): Promise<void> {
  const companyId = requireCompanyId(user);
  const change = await runSerializableTxWithRetry(prisma, async (tx) => {
    const payroll = await tx.hrPayroll.findUnique({ where: { companyId } });
    await assertUnchanged(tx, version, payroll);
    const change = await work(tx, { companyId, payroll, today: await companyToday(tx, companyId) });
    if (!change) return null;
    const { action, changes, row } = change;
    const changed = { ...row, changedById: user.id, changedAt: new Date() };
    await tx.hrPayroll.upsert({ where: { companyId }, create: { ...changed, companyId, version: 1 }, update: { ...changed, version: { increment: 1 } } });
    await recordHrChange(tx, user, { action, changes });
    return change;
  });
  if (!change) return;
  const changes = change.changes.filter(({ field }) => LOGGED.includes(field));
  await audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'PAY_SETUP', entityId: companyId, newValues: { event: change.action, changes } });
}
