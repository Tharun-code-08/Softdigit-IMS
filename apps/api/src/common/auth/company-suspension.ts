import { ForbiddenException } from '@nestjs/common';
import { MembershipStatus, type Prisma } from '@prisma/client';
import { TenantContext } from '../tenant/tenant-context';
import { LAST_USED_FIRST } from './company-members';

/**
 * Platform-admin suspension: the one decision used at sign-in, token refresh, workspace switch and on every request
 * (CompanySuspensionGuard). A company is closed when an admin suspended it (`suspendedAt`) or it was deleted
 * (`isActive = false`). Billing's own `subscriptionStatus` is NOT considered here: it only makes a workspace read-only
 * (SubscriptionWriteGuard), and billing sets it by itself (failed renewal, refund, unpaid sign-up).
 */
export const WORKSPACE_SUSPENDED = 'WORKSPACE_SUSPENDED';
export const SUSPENDED_MESSAGE = 'This workspace has been suspended. Contact SoftDigit support.';

/** How long one process trusts a lookup. A suspension reaches other API instances within this time. */
export const SUSPENSION_CACHE_MS = 15_000;
const cache = new Map<string, { at: number; closed: boolean }>();

type CompanyDb = { company: Pick<Prisma.TransactionClient['company'], 'findUnique'> };
type MembershipDb = { companyMembership: Pick<Prisma.TransactionClient['companyMembership'], 'findFirst' | 'updateMany'> };

/** Closed companies are refused; the result is cached per process for SUSPENSION_CACHE_MS. */
export async function isCompanySuspended(db: CompanyDb, companyId: string, now = Date.now()): Promise<boolean> {
  const hit = cache.get(companyId);
  if (hit && now - hit.at < SUSPENSION_CACHE_MS) return hit.closed;
  const row = await TenantContext.runWithSystemAccess(async () => await db.company.findUnique({ where: { id: companyId }, select: { suspendedAt: true, isActive: true } }));
  // An unknown company is not "suspended": membership checks elsewhere refuse it.
  const closed = Boolean(row && (row.suspendedAt !== null || !row.isActive));
  cache.set(companyId, { at: now, closed });
  return closed;
}

/** Drop this process's cached answer, after a suspend or reactivate. */
export function clearSuspensionCache(companyId?: string): void {
  if (companyId) cache.delete(companyId);
  else cache.clear();
}

export function suspendedError(): ForbiddenException {
  return new ForbiddenException({ statusCode: 403, code: WORKSPACE_SUSPENDED, message: SUSPENDED_MESSAGE });
}

export async function assertCompanyOpen(db: CompanyDb, companyId: string | null | undefined): Promise<void> {
  if (companyId && (await isCompanySuspended(db, companyId))) throw suspendedError();
}

/** Usable = not suspended and not deleted. */
const OPEN_COMPANY: Prisma.CompanyMembershipWhereInput = { company: { suspendedAt: null, isActive: true } };

/**
 * The company a sign-in or a session without one opens: the most recently used ACTIVE membership in a company that is
 * not closed. When the person's only workspaces are closed, throws WORKSPACE_SUSPENDED; when they have none, returns
 * null (callers keep their own "no workspace" handling). Reads across companies: call with system access.
 */
export async function lastUsableCompanyId(db: MembershipDb, userId: string): Promise<string | null> {
  const open = await db.companyMembership.findFirst({ where: { userId, status: MembershipStatus.ACTIVE, ...OPEN_COMPANY }, orderBy: LAST_USED_FIRST, select: { companyId: true } });
  if (open) return open.companyId;
  const closed = await db.companyMembership.findFirst({ where: { userId, status: MembershipStatus.ACTIVE }, select: { companyId: true } });
  if (closed) throw suspendedError();
  return null;
}
