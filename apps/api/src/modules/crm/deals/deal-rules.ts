import type { CrmDeal, Prisma } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Tx = Prisma.TransactionClient;
type Stage = CrmSetup['pipelines'][number]['stages'][number];
export type DealRule = CrmSetup['dealRules'][number];
/** What the rules look at. Null: it cannot be told, for want of a worth or of products with a price. */
export type Measures = Record<DealRule['by'], number | null>;
export type PricedLine = { quantity: number; price: number | null; /** What the price list asked when the line was written, or else the product's selling price. 0 when it has none. */ normal: number };

/** In hundredths of a percent, so that a price of 90 for 100 is exactly 10 % and not a little less. */
const percentBelow = (price: number, normal: number) => Math.round((1 - price / normal) * 1_000_000) / 10_000;

/**
 * How far below the normal prices a deal is, in percent: the deepest cut of a single product, or that of the whole deal
 * when what it is worth was agreed lower than its products come to. The worth alone is not enough, because the total of a
 * quotation has the tax in it.
 */
export function discountOf(lines: PricedLine[], worth: number | null): number | null {
  const cuts = lines.flatMap((one) => (one.price !== null && one.normal > 0 ? [percentBelow(one.price, one.normal)] : []));
  const known = lines.length > 0 && lines.every((one) => one.normal > 0 || one.price !== null);
  const normal = lines.reduce((sum, one) => sum + one.quantity * (one.normal > 0 ? one.normal : (one.price ?? 0)), 0);
  if (worth !== null && known && normal > 0) cuts.push(percentBelow(worth, normal));
  return cuts.length > 0 ? Math.max(0, ...cuts) : null;
}

export async function measure(tx: Tx, deal: Pick<CrmDeal, 'id' | 'value'>): Promise<Measures> {
  const items = await tx.crmDealItem.findMany({ where: { dealId: deal.id }, select: { quantity: true, price: true, listPrice: true, product: { select: { sellingPrice: true } } } });
  const amount = deal.value?.toNumber() ?? null;
  return { amount, discount: discountOf(items.map((one) => ({ quantity: one.quantity.toNumber(), price: one.price?.toNumber() ?? null, normal: one.listPrice?.toNumber() ?? one.product?.sellingPrice.toNumber() ?? 0 })), amount) };
}

/** The rules that hold before this stage: those that name it, and those that name none, which are about winning. */
export const rulesBefore = (setup: Pick<CrmSetup, 'dealRules'>, pipelineKey: string, stage: Pick<Stage, 'key' | 'kind'>): DealRule[] =>
  setup.dealRules.filter((rule) => (rule.stages.length === 0 ? stage.kind === 'WON' : rule.stages.includes(`${pipelineKey}:${stage.key}`)));

export const fits = (rule: DealRule, measures: Measures): boolean => measures[rule.by] !== null && measures[rule.by]! >= rule.from;

/** Everybody the rules name, each once, in the order of the rules: a small rule never hides a larger one. */
export const askedBy = (rules: DealRule[]): string[] => [...new Set(rules.flatMap((rule) => rule.approverIds))];

/** Rules that a change makes hold, or hold more: a higher worth or a deeper discount than was agreed to. */
export const madeWorse = (rules: DealRule[], was: Measures, now: Measures): DealRule[] => rules.filter((rule) => fits(rule, now) && (was[rule.by] === null || now[rule.by]! > was[rule.by]!));
/** Only those that did not hold before. */
export const newlyFit = (rules: DealRule[], was: Measures, now: Measures): DealRule[] => rules.filter((rule) => fits(rule, now) && !fits(rule, was));
