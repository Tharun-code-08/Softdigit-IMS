import { ConflictException } from '@nestjs/common';
import { ApprovalStatus, CrmStageKind, SalesQuotationStatus, type CrmDeal, type Prisma } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { addDealEvent } from './deal-events';

type Tx = Prisma.TransactionClient;
export type Stage = CrmSetup['pipelines'][number]['stages'][number];

const ASKED = { value: 'what it is worth', expectedOn: 'the date you expect it by', products: 'its products', quotation: 'a quotation' } as const;

/** Refuses a stage that asks for something the deal does not have yet. An approval is asked for separately. */
export async function assertNeeds(tx: Tx, deal: CrmDeal, stage: Stage): Promise<void> {
  const has = {
    value: async () => deal.value !== null,
    expectedOn: async () => deal.expectedOn !== null,
    products: async () => (await tx.crmDealItem.count({ where: { dealId: deal.id } })) > 0,
    quotation: async () => (await tx.salesQuotationHeader.count({ where: { crmDealId: deal.id, status: { not: SalesQuotationStatus.CANCELLED } } })) > 0,
  };
  const needs: (keyof typeof ASKED)[] = [];
  for (const need of Object.keys(ASKED) as (keyof typeof ASKED)[]) if (stage.needs[need] && !(await has[need]())) needs.push(need);
  if (needs.length > 0) throw new ConflictException({ code: 'STAGE_NEEDS', message: `Before "${stage.name}", this deal needs ${needs.map((need) => ASKED[need]).join(' and ')}`, details: { needs } });
}

/** Closes the request a deal is waiting on, when the deal goes somewhere else. */
async function dropRequest(tx: Tx, deal: CrmDeal): Promise<void> {
  if (deal.approvalId) await tx.approvalRequest.updateMany({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectedAt: new Date(), rejectionReason: 'The deal was moved' } });
}

/** Puts a deal into a stage. Every move goes through here: by hand, by approval and by an order. */
export async function moveIn(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage, actorId: string | null, more: { lostReason?: string | null; lostNote?: string | null; data?: Prisma.InputJsonObject } = {}): Promise<CrmDeal> {
  await dropRequest(tx, deal);
  const now = new Date();
  const lost = stage.kind === CrmStageKind.LOST;
  const moved = await tx.crmDeal.update({
    where: { id: deal.id },
    data: { stageKey: stage.key, stageKind: stage.kind, stageAt: now, closedAt: stage.kind === CrmStageKind.OPEN ? null : now, lostReason: lost ? (more.lostReason ?? null) : null, lostNote: lost ? (more.lostNote ?? null) : null, approvalId: null, pendingStageKey: null },
  });
  await addDealEvent(tx, setup, moved, 'STAGE', actorId, { fromStageKey: deal.stageKey, data: { ...(lost && more.lostReason ? { lostReason: more.lostReason } : {}), ...more.data } });
  return moved;
}
