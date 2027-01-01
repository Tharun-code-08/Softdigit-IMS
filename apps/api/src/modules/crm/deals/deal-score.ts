const DAY = 86_400_000;

export type DealFacts = {
  /** The chance its stage has in the setup. */
  chance: number;
  value: number | null;
  /** Midnight UTC of a day, as the database keeps a date. */
  expectedOn: Date | null;
  today: Date;
  stageAt: Date;
  /** When somebody last did something for it. */
  lastAt: Date;
  /** A follow-up or a task is still to come. */
  planned: boolean;
  quotation: 'SENT' | 'ACCEPTED' | 'EXPIRED' | null;
};
export type DealScore = { score: number; reasons: { good: boolean; text: string }[] };

const QUIET_FROM = 14;
const LONG_FROM = 30;

/**
 * How likely a deal looks, from 1 to 99: the chance of its stage, moved by what was and was not done. Worked out by rules
 * that anybody can read, not by the AI, so it costs nothing and is the same each time. It changes nothing by itself.
 */
export function scoreDeal(deal: DealFacts, now = new Date()): DealScore {
  const days = (since: Date) => Math.floor((now.getTime() - since.getTime()) / DAY);
  const [quiet, inStage] = [days(deal.lastAt), days(deal.stageAt)];
  const found: [number, string][] = [];
  if (deal.quotation === 'ACCEPTED') found.push([20, 'The customer accepted the quotation']);
  if (deal.quotation === 'SENT') found.push([10, 'A quotation was sent']);
  if (deal.quotation === 'EXPIRED') found.push([-10, 'The quotation has run out']);
  if (deal.planned) found.push([5, 'The next step is planned']);
  else found.push([-15, 'Nothing is planned next']);
  if (!deal.expectedOn) found.push([-5, 'No date is set for it']);
  else if (deal.expectedOn < deal.today) found.push([-20, 'The day it was expected by has passed']);
  if (deal.value === null) found.push([-5, 'Nobody said what it is worth']);
  if (quiet >= QUIET_FROM) found.push([-15, `Nothing happened for ${quiet} days`]);
  if (inStage >= LONG_FROM) found.push([-10, `It is in this stage for ${inStage} days`]);
  const score = found.reduce((sum, [points]) => sum + points, deal.chance);
  return { score: Math.min(99, Math.max(1, score)), reasons: found.map(([points, text]) => ({ good: points > 0, text })) };
}
