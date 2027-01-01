import type { CrmDeal, Prisma } from '@prisma/client';
import { addDealEvent } from '../deals/deal-events';
import { dropRequest } from '../deals/deal-move';
import { addEvent } from '../leads/lead-store';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Tx = Prisma.TransactionClient;

/** How long a record waits in the Bin. */
export const BIN_DAYS = 30;

/** Puts one locked deal into the Bin. What it waited for is no question any more. */
export async function putDealIn(tx: Tx, setup: CrmSetup, deal: CrmDeal, at: Date, actorId: string): Promise<void> {
  await dropRequest(tx, deal, 'The deal was deleted');
  const gone = await tx.crmDeal.update({ where: { id: deal.id }, data: { deletedAt: at, deletedById: actorId, approvalId: null, pendingStageKey: null } });
  await addDealEvent(tx, setup, gone, 'DELETED', actorId);
}

export async function takeDealOut(tx: Tx, setup: CrmSetup, deal: CrmDeal, actorId: string | null, why?: string): Promise<void> {
  const back = await tx.crmDeal.update({ where: { id: deal.id }, data: { deletedAt: null, deletedById: null } });
  await addDealEvent(tx, setup, back, 'RESTORED', actorId, why ? { data: { why } } : {});
}

/** The program takes a deal and its lead out of the Bin, because something happened that must not be lost. Nothing for one that is not in it. */
export async function takeOut(tx: Tx, setup: CrmSetup, deal: CrmDeal, why: string): Promise<void> {
  if (deal.deletedAt) await takeDealOut(tx, setup, deal, null, why);
  if (!deal.leadId) return;
  await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${deal.leadId}::uuid FOR UPDATE`;
  const lead = await tx.crmLead.findUnique({ where: { id: deal.leadId } });
  if (!lead?.deletedAt) return;
  await tx.crmLead.update({ where: { id: lead.id }, data: { deletedAt: null, deletedById: null } });
  await addEvent(tx, lead, 'RESTORED', null, { rule: why });
}
