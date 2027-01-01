import type { CrmDeal, Prisma } from '@prisma/client';
import { heardAlready, originRunId } from '../automations/automation-origin';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { tellOthers, type CrmFact } from '../tell-others';

const FACTS: Readonly<Record<string, CrmFact | undefined>> = { CREATED: 'crm.deal-created', STAGE: 'crm.deal-stage-changed' };

type More = { fromStageKey?: string; data?: Prisma.InputJsonValue; sourceKey?: string };

/**
 * What happened to a deal, with its stage as it is called today. Written in the caller's transaction.
 * False when news with the same source key is already written.
 */
export async function addDealEvent(tx: Prisma.TransactionClient, setup: CrmSetup, deal: CrmDeal, type: string, actorId: string | null, more: More = {}): Promise<boolean> {
  const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.stageKey);
  const written = await tx.crmDealEvent.createMany({
    data: [{ companyId: deal.companyId, dealId: deal.id, type, pipelineKey: deal.pipelineKey, stageKey: deal.stageKey, stageName: stage?.name ?? deal.stageKey, stageKind: deal.stageKind, chance: stage?.chance ?? 0, value: deal.value, shopId: deal.shopId, ownerId: deal.ownerId, actorId, runId: originRunId(), ...heardAlready(), ...more }],
    skipDuplicates: true,
  });
  const fact = FACTS[type];
  if (fact && written.count > 0) {
    await tellOthers(tx, deal.companyId, fact, deal.id, async () => ({
      dealId: deal.id, shopId: deal.shopId, contactId: deal.contactId, pipelineKey: deal.pipelineKey, stageKey: deal.stageKey, stageKind: deal.stageKind,
      ...(deal.leadId ? { leadId: deal.leadId } : {}), ...(deal.ownerId ? { ownerId: deal.ownerId } : {}), ...(deal.value === null ? {} : { value: deal.value.toString() }), ...(more.fromStageKey ? { fromStageKey: more.fromStageKey } : {}),
    }));
  }
  return written.count > 0;
}
