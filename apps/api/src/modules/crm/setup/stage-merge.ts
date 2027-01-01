import type { Prisma } from '@prisma/client';
import { NOT_WAITING, dropRequest } from '../deals/deal-move';
import type { CrmSetup } from './crm-setup.schema';

type Tx = Prisma.TransactionClient;
export type StageMerge = { pipelineKey: string; from: string; into: string };
type Standing = { id: string; shop_id: string; owner_id: string | null; value: Prisma.Decimal | null; stage_key: string; stage_kind: 'OPEN' | 'WON' | 'LOST'; stage_at: Date };
/** What the history of a deal says about a stage that became part of another. */
const MERGED = 'MERGED';
const AT_ONCE = 1_000;

const stagesOf = (setup: CrmSetup, pipelineKey: string) => setup.pipelines.find((one) => one.key === pipelineKey)?.stages ?? [];

/** Why this cannot be done, or null. Only stages that mean the same: a merge never wins or loses a deal. */
export function mergeProblem(setup: CrmSetup, { pipelineKey, from, into }: StageMerge): string | null {
  const stages = stagesOf(setup, pipelineKey);
  const [gone, stays] = [from, into].map((key) => stages.find((one) => one.key === key));
  if (!gone || !stays) return 'This stage does not exist';
  if (gone === stays) return 'Choose another stage';
  if (!stays.active) return `"${stays.name}" is switched off. Choose a stage that is on`;
  return gone.kind === stays.kind ? null : `"${gone.name}" and "${stays.name}" do not mean the same: open, won and lost deals stay apart`;
}

/** The setup with one stage switched off, and everything that named it naming the other. Its key stays: the history speaks of it. */
export function withStageMerged(setup: CrmSetup, { pipelineKey, from, into }: StageMerge): CrmSetup {
  const named = (ref: string) => (ref === `${pipelineKey}:${from}` ? `${pipelineKey}:${into}` : ref);
  // An automation names a stage without its pipeline, so it only follows while no other pipeline has a stage of that key.
  const alone = !setup.pipelines.some((one) => one.key !== pipelineKey && one.stages.some((stage) => stage.active && stage.key === from));
  return {
    ...setup,
    pipelines: setup.pipelines.map((one) => (one.key === pipelineKey ? { ...one, stages: one.stages.map((stage) => (stage.key === from ? { ...stage, active: false } : stage)) } : one)),
    dealRules: setup.dealRules.map((rule) => ({ ...rule, stages: [...new Set(rule.stages.map(named))] })),
    automations: setup.automations.map((one) => (alone && one.trigger.type === 'deal_stage' && one.trigger.to === from ? { ...one, trigger: { ...one.trigger, to: into } } : one)),
  };
}

/**
 * Puts deals from one stage into another of the same kind. When they came to their stage, when they were won or lost and
 * why stays as it was, so no past month changes. One line in the history of each; no automation hears of it, and no report
 * counts it as a move. Also deals in the Bin, which come back to where the others are.
 */
async function putInto(tx: Tx, setup: CrmSetup, companyId: string, pipelineKey: string, deals: Standing[], into: string, actorId: string, data: Prisma.InputJsonObject): Promise<void> {
  const stage = stagesOf(setup, pipelineKey).find((one) => one.key === into)!;
  const now = new Date();
  for (let at = 0; at < deals.length; at += AT_ONCE) {
    const some = deals.slice(at, at + AT_ONCE);
    await tx.crmDealEvent.createMany({ data: some.map((deal) => ({ companyId, dealId: deal.id, type: MERGED, pipelineKey, fromStageKey: deal.stage_key, stageKey: into, stageName: stage.name, stageKind: stage.kind, chance: stage.chance, value: deal.value, shopId: deal.shop_id, ownerId: deal.owner_id, actorId, autoSeenAt: now, data: { ...data, from: stagesOf(setup, pipelineKey).find((one) => one.key === deal.stage_key)?.name ?? deal.stage_key, to: stage.name } })) });
    await tx.$executeRaw`UPDATE crm_deals SET stage_key = ${into} WHERE id = ANY(${some.map((deal) => deal.id)}::uuid[])`;
  }
}

/** Moves the deals of a merged stage, in the transaction that publishes `version`. Gives how many. */
export async function moveMerged(tx: Tx, setup: CrmSetup, companyId: string, version: number, { pipelineKey, from, into }: StageMerge, actorId: string): Promise<number> {
  // With those that are deleted: crm_deals.deleted_at does not matter here.
  const deals = await tx.$queryRaw<Standing[]>`SELECT id, shop_id, owner_id, value, stage_key, stage_kind::text, stage_at FROM crm_deals WHERE company_id = ${companyId}::uuid AND pipeline_key = ${pipelineKey} AND stage_key = ${from} ORDER BY id FOR UPDATE`;
  await putInto(tx, setup, companyId, pipelineKey, deals, into, actorId, { version });
  // A move that waits for approval goes to the stage that is left.
  await tx.$executeRaw`UPDATE crm_deals SET pending_stage_key = ${into} WHERE company_id = ${companyId}::uuid AND pipeline_key = ${pipelineKey} AND pending_stage_key = ${from}`;
  // One that waited to go from one of the two into the other is there now: a yes would only move it to where it stands.
  for (const deal of await tx.crmDeal.findMany({ where: { companyId, pipelineKey, stageKey: into, pendingStageKey: into } })) {
    await dropRequest(tx, deal, 'The two stages became one');
    await tx.crmDeal.update({ where: { id: deal.id }, data: NOT_WAITING });
  }
  return deals.length;
}

/**
 * Going back behind a merge puts the deals back that nobody has moved since. Gives how many. A stage that is not on again
 * takes none.
 */
export async function undoMerges(tx: Tx, setup: CrmSetup, companyId: string, backTo: number, actorId: string): Promise<number> {
  const lines = await tx.crmDealEvent.findMany({ where: { companyId, type: MERGED, data: { path: ['version'], gt: backTo } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { dealId: true, pipelineKey: true, fromStageKey: true, stageKey: true, createdAt: true } });
  if (lines.length === 0) return 0;
  const linesOf = new Map<string, typeof lines>();
  for (const line of lines) linesOf.set(line.dealId, [...(linesOf.get(line.dealId) ?? []), line]);
  const ids = [...linesOf.keys()];
  const deals = await tx.$queryRaw<(Standing & { pipeline_key: string })[]>`SELECT id, shop_id, owner_id, value, pipeline_key, stage_key, stage_kind::text, stage_at FROM crm_deals WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  const groups = new Map<string, Standing[]>();
  for (const deal of deals) {
    let stands = deal.stage_key;
    // The newest merge first: a stage may have been merged into one that was merged later.
    for (const line of linesOf.get(deal.id)!) if (line.fromStageKey && line.stageKey === stands && deal.stage_at <= line.createdAt) stands = line.fromStageKey;
    const stage = stagesOf(setup, deal.pipeline_key).find((one) => one.key === stands);
    if (stands === deal.stage_key || !stage?.active || stage.kind !== deal.stage_kind) continue;
    const key = `${deal.pipeline_key} ${stands}`;
    groups.set(key, [...(groups.get(key) ?? []), deal]);
  }
  for (const [key, some] of groups) {
    const [pipelineKey, into] = key.split(' ');
    await putInto(tx, setup, companyId, pipelineKey!, some, into!, actorId, { back: true });
  }
  return [...groups.values()].reduce((all, some) => all + some.length, 0);
}
