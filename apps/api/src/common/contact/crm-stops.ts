import { CrmChannel, CrmContactPointKind, CrmPurpose, type Prisma } from '@prisma/client';
import { toE164 } from '../otp/phone';

type Db = Pick<Prisma.TransactionClient, 'crmContactPermission'>;

/**
 * Whether somebody asked, in the CRM, not to get service messages on this channel. Documents and payment reminders
 * ask here besides their own stop entries, so a stop counts wherever it was said.
 */
export async function stoppedInCrm(db: Db, companyId: string, channel: 'WHATSAPP' | 'EMAIL', address: string | null | undefined): Promise<boolean> {
  const value = channel === 'EMAIL' ? address?.trim().toLowerCase() : toE164(address ?? '') ?? toE164(`+${address ?? ''}`);
  if (!value) return false;
  const latest = await db.crmContactPermission.findFirst({
    where: { companyId, channel: CrmChannel[channel], purpose: CrmPurpose.SERVICE, contactPoint: { companyId, value, kind: channel === 'EMAIL' ? CrmContactPointKind.EMAIL : CrmContactPointKind.PHONE } },
    orderBy: { createdAt: 'desc' },
    select: { given: true },
  });
  return latest ? !latest.given : false;
}
