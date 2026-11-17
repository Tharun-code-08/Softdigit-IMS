import { BadRequestException, ConflictException } from '@nestjs/common';
import { AccountingBooksStatus, type AccountingSettings, type Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../../common/auth/role-permissions';
import { memberOf, membershipIn, roleInCompany } from '../../../common/auth/company-members';

/** The company's books settings; refuses when the books have not been set up yet. */
export async function assertBooksSetUp(tx: Prisma.TransactionClient, companyId: string): Promise<AccountingSettings> {
  const settings = await tx.accountingSettings.findUnique({ where: { companyId } });
  if (!settings) throw new ConflictException('Set up the books first');
  return settings;
}

/** The company's books settings; refuses unless the books are active (posting live). */
export async function assertBooksActive(tx: Prisma.TransactionClient, companyId: string): Promise<AccountingSettings> {
  const settings = await assertBooksSetUp(tx, companyId);
  if (settings.status !== AccountingBooksStatus.ACTIVE) throw new ConflictException('Activate the books first');
  return settings;
}

/** The approver must be someone else: an active user of the company holding accounting:approve. */
export async function assertCanApprove(tx: Prisma.TransactionClient, companyId: string, approverId: string, makerId: string): Promise<void> {
  if (approverId === makerId) throw new BadRequestException('Choose an approver other than yourself');
  const approver = await tx.user.findFirst({
    where: { id: approverId, isActive: true, deletedAt: null, ...memberOf(companyId) },
    include: { role: true, ...membershipIn(companyId) },
  });
  if (!approver) throw new BadRequestException('The approver must be an active user of this company');
  const permissions = await resolveRolePermissions(tx as never, companyId, roleInCompany(approver));
  if (!holdsPermission(permissions, 'accounting:approve')) {
    throw new BadRequestException('The approver needs the accounting:approve permission');
  }
}

/**
 * Serialise work that changes a company's books configuration (setup, and
 * later period close and activation) for the rest of the transaction.
 */
export async function lockBooksConfig(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`accounting-books:${companyId}`}, 0))`;
}
