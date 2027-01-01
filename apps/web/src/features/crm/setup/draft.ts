import type { SetupChanges, SetupDocument, SetupPart } from '../types';
import { automationProblem } from './automation-words';
import { dealRuleProblem } from './deal-rule-problem';

export const PARTS: { part: SetupPart; title: string; hint: string }[] = [
  { part: 'statuses', title: 'Status names and order', hint: 'Use your own words. The program still moves a lead by itself, for example after an answered call.' },
  { part: 'sources', title: 'Lead sources', hint: 'Staff see only the sources that are on.' },
  { part: 'fields', title: 'Simple fields', hint: 'Extra details to keep with a lead, up to 10.' },
  { part: 'moreFields', title: 'Fields of deals, people and companies', hint: 'Extra details to keep with each of them.' },
  { part: 'checks', title: 'Rules for what may be saved', hint: 'Staff cannot save something that breaks a rule. Lists, forms and messages that come in are not stopped.' },
  { part: 'questions', title: 'When a lead is qualified', hint: 'A lead becomes qualified when every answer that is on is filled in.' },
  { part: 'assignment', title: 'Who receives which lead', hint: 'The first rule that fits is used. A manager can always give a lead to somebody else.' },
  { part: 'customerMoney', title: 'Money on customer pages', hint: 'Invoices, payments and the balance of a customer, taken from Accounting. Only people who may read Accounting see them.' },
  { part: 'cleanup', title: 'Cleaning up old leads', hint: 'Closed leads that never bought anything go to the Bin by themselves. You can take one back for 30 days, then it is removed for good.' },
  { part: 'loyalty', title: 'Points for purchases', hint: 'Counted from your invoices, without tax. What comes back is taken off. Using points is only written down: it changes no invoice and no price.' },
  { part: 'visits', title: 'Visits at customers', hint: 'Where somebody was is kept only for a check-in and a check-out, and only for so long.' },
  { part: 'service', title: 'By when a ticket is solved', hint: 'Hours the company is at work, for each priority. A ticket that takes longer is told to the manager.' },
  { part: 'dashboardBoxes', title: 'Dashboard boxes', hint: 'The reports shown on the first page, in this order.' },
  { part: 'automations', title: 'Automations', hint: 'What the program does by itself. A change counts for what happens from now on.' },
  { part: 'pipelines', title: 'Sales stages', hint: 'The steps of a deal, in order. The chance says how likely a deal in that stage is won; the forecast uses it. A stage with deals in it cannot be switched off: merge it into another.' },
  { part: 'lostReasons', title: 'Why a sale is lost', hint: 'What staff choose from when they mark a deal as lost.' },
  { part: 'dealRules', title: 'Which deals need an approval', hint: 'By what a deal is worth, or by the discount on its products. It is asked on the Approvals page, and holds for everybody, also through the API. A deal without products has no discount to look at.' },
  { part: 'scoring', title: 'How leads are scored', hint: 'The AI only says what it sees in an enquiry. These numbers decide whether a lead is Hot, Warm or Cold. A change counts from the next lead judged.' },
];
export const MOST_FIELDS = 10;
export const MOST_STAGES = 20;

export type Draft = Required<SetupChanges>;
/** The parts of the setup that this page can change. */
export const draftOf = ({ statuses, sources, fields, questions, assignment, scoring, dashboardBoxes, automations, customerMoney, cleanup, loyalty, visits, service, moreFields, checks, pipelines, lostReasons, dealRules }: SetupDocument): Draft => ({ statuses, sources, fields, questions, assignment, scoring, dashboardBoxes, automations, customerMoney, cleanup, loyalty, visits, service, moreFields, checks, pipelines, lostReasons, dealRules });

/** The parts that differ from what is live, each as a whole, the way the API takes them. */
export function changedParts(live: SetupDocument, draft: Draft, may: readonly SetupPart[]): SetupChanges {
  return Object.fromEntries(may.filter((part) => JSON.stringify(live[part]) !== JSON.stringify(draft[part])).map((part) => [part, draft[part]]));
}

/** What the server would refuse, in words for the person. */
export function draftProblem(draft: Draft): string | null {
  const { points, hotFrom, warmFrom } = draft.scoring;
  if (Object.values(points).some((one) => !Number.isInteger(one) || one < -100 || one > 100)) return 'Give each sign a whole number from -100 to 100';
  if (![hotFrom, warmFrom].every((one) => Number.isInteger(one) && one >= 0 && one <= 700) || hotFrom < 1) return 'Type where Hot and Warm start as whole numbers';
  if (warmFrom > hotFrom) return 'Warm has to start below Hot';
  const { pointsPer100, referralPoints, expiryMonths, startsOn } = draft.loyalty;
  const whole = (value: number, from: number, to: number) => Number.isInteger(value) && value >= from && value <= to;
  if (!whole(pointsPer100, 0, 1000) || !whole(referralPoints, 0, 100_000)) return 'Type the points as whole numbers';
  if (expiryMonths !== null && !whole(expiryMonths, 1, 120)) return 'Points end after 1 to 120 months';
  if ((pointsPer100 > 0 || referralPoints > 0) && !startsOn) return 'Choose from which day sales count for points';
  if (!whole(draft.visits.keepPlaceDays, 1, 365)) return 'The place of a visit is kept for 1 to 365 days';
  if (Object.values(draft.service.hours).some((one) => !Number.isInteger(one) || one < 1 || one > 720)) return 'Type the hours until a ticket is solved as whole numbers from 1 to 720';
  if (draft.statuses.some((one) => !one.name.trim())) return 'Give every status a name';
  if (draft.sources.some((one) => !one.name.trim())) return 'Give every source a name';
  if (!draft.sources.some((one) => one.active)) return 'Keep at least one source on';
  const fields = [...draft.fields, ...Object.values(draft.moreFields).flat()];
  if (fields.some((one) => !one.label.trim())) return 'Give every field a name';
  const bare = fields.find((one) => one.type === 'choice' && one.choices.length === 0);
  if (bare) return `Type the choices of "${bare.label}"`;
  const unfinished = draft.automations.map(automationProblem).find((one) => one !== null);
  if (unfinished) return unfinished;
  for (const pipeline of draft.pipelines) {
    if (!pipeline.name.trim() || pipeline.stages.some((one) => !one.name.trim())) return 'Give every pipeline and stage a name';
    const odd = pipeline.stages.find((one) => !Number.isInteger(one.chance) || one.chance < 0 || one.chance > 100);
    if (odd) return `Type the chance of "${odd.name}" as a whole number up to 100`;
    for (const [kind, word] of [['OPEN', 'open'], ['WON', 'won'], ['LOST', 'lost']] as const) if (!pipeline.stages.some((one) => one.active && one.kind === kind)) return `Keep a stage of "${pipeline.name}" on where a deal is ${word}`;
  }
  if (!draft.pipelines.some((one) => one.active)) return 'Keep at least one pipeline on';
  if (draft.lostReasons.some((one) => !one.name.trim())) return 'Give every reason a name';
  if (!draft.lostReasons.some((one) => one.active)) return 'Keep at least one reason for a lost sale on';
  const unruly = dealRuleProblem(draft.dealRules);
  if (unruly) return unruly;
  const nobody = draft.assignment.findIndex((rule) => rule.userIds.length === 0);
  return nobody >= 0 ? `Choose who gets the leads of rule ${nobody + 1}` : null;
}

/**
 * A key for a new entry, made from its name. Leads keep the key, so it never changes with the name. A name in another
 * script than Latin gives no letters to use, and gets a running one.
 */
export function newKey(name: string, taken: readonly string[], fallback: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 32).replace(/_+$/, '') || fallback;
  let key = base;
  for (let n = 2; taken.includes(key); n += 1) key = `${base}_${n}`;
  return key;
}

export function moved<T>(list: readonly T[], at: number, by: -1 | 1): T[] {
  const next = [...list];
  const to = at + by;
  if (to < 0 || to >= next.length) return next;
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

export const wordsOf = (text: string) => [...new Set(text.split(',').map((one) => one.trim()).filter(Boolean))];
