import { ConflictException } from '@nestjs/common';
import { ApprovalStatus, CrmStageKind, SalesQuotationStatus, type CrmDeal, type Prisma } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { addDealEvent } from './deal-events';
import { fits, measure, rulesBefore } from './deal-rules';

type Tx = Prisma.TransactionClient;
export type Stage = CrmSetup['pipelines'][number]['stages'][number];

const ASKED = { value: 'what it is worth', expectedOn: 'the date you expect it by', products: 'its products', quotation: 'a quotation' } as const;

/** What a stage asks for that the deal does not have yet. An approval is asked for separately. */
async function missingNeeds(tx: Tx, deal: CrmDeal, stage: Stage): Promise<(keyof typeof ASKED)[]> {
  const has = {
    value: async () => deal.value !== null,
    expectedOn: async () => deal.expectedOn !== null,
    products: async () => (await tx.crmDealItem.count({ where: { dealId: deal.id } })) > 0,
    quotation: async () => (await tx.salesQuotationHeader.count({ where: { crmDealId: deal.id, status: { not: SalesQuotationStatus.CANCELLED } } })) > 0,
  };
  const needs: (keyof typeof ASKED)[] = [];
  for (const need of Object.keys(ASKED) as (keyof typeof ASKED)[]) if (stage.needs[need] && !(await has[need]())) needs.push(need);
  return needs;
}

export async function assertNeeds(tx: Tx, deal: CrmDeal, stage: Stage): Promise<void> {
  const needs = await missingNeeds(tx, deal, stage);
  if (needs.length > 0) throw needsError(stage, needs);
}

export const needsError = (stage: Stage, needs: (keyof typeof ASKED)[]) => new ConflictException({ code: 'STAGE_NEEDS', message: `Before "${stage.name}", this deal needs ${needs.map((need) => ASKED[need]).join(' and ')}`, details: { needs } });

/** Of a deal that waits for nobody's yes. */
export const NOT_WAITING = { approvalId: null, pendingStageKey: null, approvalsLeft: [] as string[], approvalByRule: false };

/** For a move that cannot be refused, such as by an order that exists already: what to write down as not there. */
export async function skipped(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage): Promise<string> {
  const rules = rulesBefore(setup, deal.pipelineKey, stage);
  const measures = rules.length > 0 ? await measure(tx, deal) : null;
  const approval = stage.needs.approval || (measures !== null && rules.some((rule) => fits(rule, measures)));
  return [...(await missingNeeds(tx, deal, stage)).map((need) => ASKED[need]), ...(approval ? ['an approval'] : [])].join(' and ');
}

/** Closes the request a deal is waiting on, when the deal goes somewhere else. */
export async function dropRequest(tx: Tx, deal: CrmDeal, why = 'The deal was moved'): Promise<void> {
  if (deal.approvalId) await tx.approvalRequest.updateMany({ where: { id: deal.approvalId, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectedAt: new Date(), rejectionReason: why } });
}

/** Puts a deal into a stage. Every move goes through here: by hand, by approval and by an order. */
export async function moveIn(tx: Tx, setup: CrmSetup, deal: CrmDeal, stage: Stage, actorId: string | null, more: { lostReason?: string | null; lostNote?: string | null; data?: Prisma.InputJsonObject } = {}): Promise<CrmDeal> {
  await dropRequest(tx, deal);
  const now = new Date();
  const lost = stage.kind === CrmStageKind.LOST;
  const moved = await tx.crmDeal.update({
    where: { id: deal.id },
    data: { stageKey: stage.key, stageKind: stage.kind, stageAt: now, closedAt: stage.kind === CrmStageKind.OPEN ? null : now, lostReason: lost ? (more.lostReason ?? null) : null, lostNote: lost ? (more.lostNote ?? null) : null, ...NOT_WAITING },
  });
  await addDealEvent(tx, setup, moved, 'STAGE', actorId, { fromStageKey: deal.stageKey, data: { ...(lost && more.lostReason ? { lostReason: more.lostReason } : {}), ...more.data } });
  return moved;
}
