import { CrmAiState, CrmStatusKind, type CrmPeriod, type Prisma } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Tx = Prisma.TransactionClient;
/** A little after the message, so that somebody who writes in pieces is answered once. */
const WAIT_MS = 5_000;
export const OVER: CrmStatusKind[] = [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED];

/** Whether somebody of the company wrote in the chat, added a note or worked the lead. */
export async function staffSince(tx: Tx, period: Pick<CrmPeriod, 'id' | 'leadId'>, since: Date): Promise<boolean> {
  if ((await tx.crmMessage.count({ where: { periodId: period.id, sentById: { not: null }, createdAt: { gt: since } } })) > 0) return true;
  return period.leadId ? (await tx.crmActivity.count({ where: { leadId: period.leadId, createdById: { not: null }, createdAt: { gt: since } } })) > 0 : false;
}

/**
 * The person wrote. A chat the AI answers is due again; a new enquiry that nobody has worked on yet is taken up.
 * Never a customer's other chat, and never one the AI was taken out of.
 */
export async function chatArrived(tx: Tx, setup: CrmSetup, periodId: string, now = new Date()): Promise<void> {
  if (!setup.features.aiChat) return;
  const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
  const aiDueAt = new Date(now.getTime() + WAIT_MS);
  if (period.aiState === CrmAiState.ON) {
    await tx.crmPeriod.update({ where: { id: periodId }, data: { aiDueAt } });
    return;
  }
  if (period.aiState !== null || !period.shopId || !period.leadId) return;
  const fresh = await tx.crmLead.count({ where: { id: period.leadId, deletedAt: null, sourceKey: 'whatsapp', createdAt: { gte: period.startedAt }, statusKind: { notIn: OVER } } });
  if (fresh === 0 || (await staffSince(tx, period, period.startedAt))) return;
  await tx.crmPeriod.update({ where: { id: periodId }, data: { aiState: CrmAiState.ON, aiSince: now, aiDueAt } });
}
