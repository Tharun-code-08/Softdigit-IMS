import type { Prisma } from '@prisma/client';
import { OutboxService } from '../../common/event-platform/outbox.service';

export type CrmFact = 'crm.lead-created' | 'crm.lead-status-changed' | 'crm.deal-created' | 'crm.deal-stage-changed';

/** Without the meter: what an address is sent is not what the plan counts. */
const outbox = new OutboxService();

/**
 * Tells the other systems a company connected (Settings, webhooks) that a lead or a deal is new or went on. Written in the
 * caller's transaction, and only when an address asked for it, so that a company without one pays nothing for it. It
 * carries ids and states, never who the person is: whoever may know that reads it with an API key.
 */
export async function tellOthers(tx: Prisma.TransactionClient, companyId: string, eventType: CrmFact, aggregateId: string, payload: () => Promise<Record<string, unknown> | null>): Promise<void> {
  if ((await tx.webhookEndpoint.count({ where: { companyId, isActive: true, events: { has: eventType } } })) === 0) return;
  const said = await payload();
  if (said) await outbox.emit(tx, { eventType, eventVersion: 1, aggregateType: eventType.startsWith('crm.deal') ? 'crm_deal' : 'crm_lead', aggregateId, companyId, payload: said });
}
