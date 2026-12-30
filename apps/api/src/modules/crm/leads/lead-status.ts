import { CrmStatusKind } from '@prisma/client';
import { BUILTIN_QUESTIONS, FACT_STATUS, type CrmSetup, type CrmStatus } from '../setup/crm-setup.schema';

/** Something that really happened to a lead. An opinion, of a person or of an AI, is not one. */
export type LeadFact = Exclude<keyof typeof FACT_STATUS, 'created'>;

/** How far each fact is. A fact moves a lead forward only. */
const STEP: Readonly<Record<string, number>> = { new: 0, assigned: 1, attempting: 2, contacted: 3, qualified: 4, converted: 5 };

export const FACT_RULE: Readonly<Record<LeadFact, string>> = {
  given: 'The lead was given to a person',
  tried: 'A call was tried, without an answer yet',
  answered: 'The person answered',
  qualified: 'All needed answers are filled in',
  converted: 'The lead became a customer',
};

export function statusOf(setup: CrmSetup, key: string): CrmStatus | undefined {
  return setup.statuses.find((one) => one.key === key);
}

/**
 * The status a fact leads to, or null when nothing changes. A status the shop added itself (Nurturing) counts as
 * contacted, so only being qualified or converted moves it. A closed lead stays closed; a converted one stays converted.
 */
export function statusAfter(fact: LeadFact, current: { statusKey: string; statusKind: CrmStatusKind }): string | null {
  if (current.statusKind === CrmStatusKind.CLOSED && fact !== 'converted') return null;
  if (current.statusKind === CrmStatusKind.CONVERTED) return null;
  const target = FACT_STATUS[fact];
  const here = STEP[current.statusKey] ?? (current.statusKind === CrmStatusKind.QUALIFIED ? STEP.qualified : current.statusKind === CrmStatusKind.NEW ? STEP.new : STEP.contacted);
  return current.statusKind !== CrmStatusKind.CLOSED && STEP[target] <= here ? null : target;
}

export type Answers = { need: string; budget: unknown; neededBy: Date | null; answers: Readonly<Record<string, unknown>> };

const filled = (value: unknown) => value !== null && value !== undefined && String(value).trim() !== '';

/** The answers a lead needs, and which it has. */
export function openQuestions(setup: CrmSetup, lead: Answers): { key: string; label: string; needed: boolean; answered: boolean }[] {
  return setup.questions.map(({ key, label, needed }) => {
    const value = !(BUILTIN_QUESTIONS as readonly string[]).includes(key) ? lead.answers[key] : key === 'need' ? lead.need : key === 'budget' ? lead.budget : lead.neededBy;
    return { key, label, needed, answered: filled(value) };
  });
}

export const isQualified = (setup: CrmSetup, lead: Answers) => openQuestions(setup, lead).every((one) => !one.needed || one.answered);
