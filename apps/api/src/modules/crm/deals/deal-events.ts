import type { CrmDeal, Prisma } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';

/** What happened to a deal, with its stage as it is called today. Written in the caller's transaction. */
export async function addDealEvent(tx: Prisma.TransactionClient, setup: CrmSetup, deal: CrmDeal, type: string, actorId: string | null, more: { fromStageKey?: string; data?: Prisma.InputJsonValue } = {}): Promise<void> {
  const stage = setup.pipelines.find((one) => one.key === deal.pipelineKey)?.stages.find((one) => one.key === deal.stageKey);
  await tx.crmDealEvent.create({
    data: { companyId: deal.companyId, dealId: deal.id, type, pipelineKey: deal.pipelineKey, stageKey: deal.stageKey, stageName: stage?.name ?? deal.stageKey, stageKind: deal.stageKind, chance: stage?.chance ?? 0, value: deal.value, shopId: deal.shopId, ownerId: deal.ownerId, actorId, ...more },
  });
}
