import type { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';

/**
 * The platform's own suppression list (email plan slice 7). An address that bounced permanently
 * or marked platform mail as spam gets no more of it, except security mail (codes, resets and
 * alerts, sent as `sensitive`), which a person may need to get back into their account.
 */
export type SuppressionReason = 'BOUNCE' | 'COMPLAINT';

export function normaliseAddress(email: string): string {
  return email.trim().toLowerCase();
}

export async function recordSuppression(
  prisma: PrismaService,
  email: string,
  reason: SuppressionReason,
  detail?: string | null,
  providerMessageId?: string | null,
): Promise<void> {
  const address = normaliseAddress(email);
  if (!address.includes('@')) return;
  const data = { reason, detail: detail ? detail.slice(0, 300) : null, providerMessageId: providerMessageId ?? null };
  await TenantContext.runWithSystemAccess(() =>
    prisma.emailSuppression.upsert({ where: { email: address }, create: { email: address, ...data }, update: data }),
  );
}

/** Whether the address is on the list; with `reasons`, only when it was put there for one of them. */
export async function isSuppressed(prisma: PrismaService, email: string, reasons?: SuppressionReason[]): Promise<boolean> {
  const address = normaliseAddress(email);
  const row = await TenantContext.runWithSystemAccess(() =>
    prisma.emailSuppression.findUnique({ where: { email: address }, select: { email: true, reason: true } }),
  );
  if (!row) return false;
  return !reasons || reasons.includes(row.reason as SuppressionReason);
}

/**
 * A workspace's own list: an address its mail bounced to (it does not exist) or was reported as spam
 * by. Mail from that workspace to it is not sent again; other workspaces are not affected. A
 * complaint replaces a bounce, and a list entry a person added is kept as it is.
 */
export async function recordWorkspaceSuppression(
  prisma: PrismaService,
  companyId: string,
  email: string,
  reason: 'BOUNCE' | 'COMPLAINT',
  detail?: string | null,
  providerMessageId?: string | null,
): Promise<void> {
  const address = normaliseAddress(email);
  if (!address.includes('@')) return;
  const data = { reason, detail: detail ? detail.slice(0, 300) : null, providerMessageId: providerMessageId ?? null };
  await TenantContext.runWithSystemAccess(async () => {
    const existing = await prisma.companyEmailSuppression.findUnique({ where: { companyId_email: { companyId, email: address } }, select: { reason: true } });
    if (existing?.reason === 'MANUAL' || (existing?.reason === 'COMPLAINT' && reason === 'BOUNCE')) return;
    await prisma.companyEmailSuppression.upsert({
      where: { companyId_email: { companyId, email: address } },
      create: { companyId, email: address, ...data },
      update: data,
    });
  });
}
