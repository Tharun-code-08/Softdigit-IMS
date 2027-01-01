import { CrmStatusKind, type CrmLead, type Prisma } from '@prisma/client';
import { heardAlready, originRunId } from '../automations/automation-origin';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { tellOthers } from '../tell-others';
import { FACT_RULE, isQualified, statusAfter, statusOf, type Answers, type LeadFact } from './lead-status';

type Tx = Prisma.TransactionClient;
export type EventData = Prisma.InputJsonObject;

/** Reads the lead and keeps others from changing it until the transaction ends. Null for one that is gone or in the Bin. */
export async function lockLead(tx: Tx, id: string): Promise<CrmLead | null> {
  await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.crmLead.findFirst({ where: { id, deletedAt: null } });
}

let last = 0;
/** Later than the one before, also within one millisecond: the history is read in the order of its times. */
const nextMoment = () => new Date((last = Math.max(Date.now(), last + 1)));

export async function addEvent(tx: Tx, lead: Pick<CrmLead, 'id' | 'companyId'>, type: string, actorId: string | null, more: { fromStatusKey?: string; toStatusKey?: string; rule?: string; data?: EventData } = {}) {
  const written = await tx.crmLeadEvent.create({ data: { companyId: lead.companyId, leadId: lead.id, type, actorId, createdAt: nextMoment(), runId: originRunId(), ...heardAlready(), ...more } });
  if (type === 'CREATED') await tellOthers(tx, lead.companyId, 'crm.lead-created', lead.id, () => stateOf(tx, lead.id));
  if (more.toStatusKey && type !== 'CREATED') await tellOthers(tx, lead.companyId, 'crm.lead-status-changed', lead.id, async () => { const state = await stateOf(tx, lead.id); return state && { ...state, ...(more.fromStatusKey ? { fromStatusKey: more.fromStatusKey } : {}) }; });
  return written;
}

/** What another system is told of a lead. */
async function stateOf(tx: Tx, id: string): Promise<Record<string, unknown> | null> {
  const lead = await tx.crmLead.findUnique({ where: { id }, select: { shopId: true, ownerId: true, contactId: true, statusKey: true, statusKind: true, sourceKey: true } });
  return lead && { leadId: id, ...Object.fromEntries(Object.entries(lead).filter(([, value]) => value !== null)) };
}

/** Writes a status and its event. Every change of a status goes through here. */
export async function setStatus(tx: Tx, setup: CrmSetup, lead: CrmLead, to: string, by: { actorId: string | null; rule?: string; reason?: string; type?: 'STATUS' | 'UNDO' }): Promise<CrmLead> {
  const status = statusOf(setup, to);
  if (!status) throw new Error(`The setup has no status "${to}"`);
  const closed = status.kind === CrmStatusKind.CLOSED;
  const updated = await tx.crmLead.update({
    where: { id: lead.id },
    data: { statusKey: to, statusKind: status.kind, statusAt: new Date(), closedReason: closed ? (by.reason ?? null) : null },
  });
  await addEvent(tx, lead, by.type ?? 'STATUS', by.actorId, { fromStatusKey: lead.statusKey, toStatusKey: to, rule: by.rule, data: by.reason ? { reason: by.reason } : {} });
  return updated;
}

/** Something happened to the lead: moves its status when the fact is further than where it is. */
export async function applyFact(tx: Tx, setup: CrmSetup, lead: CrmLead, fact: LeadFact, actorId: string | null, rule = FACT_RULE[fact]): Promise<CrmLead> {
  const to = statusAfter(fact, lead);
  let now = to ? await setStatus(tx, setup, lead, to, { actorId, rule }) : lead;
  if (fact === 'answered' && !now.firstContactAt) now = await tx.crmLead.update({ where: { id: lead.id }, data: { firstContactAt: new Date() } });
  return now;
}

export const answersOf = (lead: Pick<CrmLead, 'need' | 'budget' | 'neededBy' | 'answers'>): Answers => ({ ...lead, answers: (lead.answers ?? {}) as Record<string, unknown> });

/**
 * Qualified when all needed answers are there and the person was spoken to. Answers typed in from a form or a file
 * alone do not qualify a lead: nobody has heard them from the person yet.
 */
export async function qualifyIfReady(tx: Tx, setup: CrmSetup, lead: CrmLead, actorId: string | null): Promise<CrmLead> {
  return lead.firstContactAt && isQualified(setup, answersOf(lead)) ? applyFact(tx, setup, lead, 'qualified', actorId) : lead;
}

/** The next open follow-up, kept on the lead for lists. */
export async function refreshFollowUp(tx: Tx, leadId: string): Promise<void> {
  const next = await tx.crmActivity.findFirst({ where: { leadId, type: 'FOLLOW_UP', doneAt: null }, orderBy: { dueAt: 'asc' }, select: { dueAt: true } });
  await tx.crmLead.update({ where: { id: leadId }, data: { nextFollowUpAt: next?.dueAt ?? null } });
}

/** How long after the last message a chat is judged: several quick messages get one judgement. */
export const QUIET_MS = 2 * 60_000;

/** A lead that arrived by itself is judged by the AI, while the company has scoring on. */
export const dueForAi = (setup: Pick<CrmSetup, 'features'>, at: Date) => (setup.features.aiScore ? { aiDueAt: at } : {});

/** Something new came in on a lead the AI is to judge or has judged: it looks again after a quiet spell. */
export async function judgeAgain(tx: Prisma.TransactionClient, setup: Pick<CrmSetup, 'features'>, leadId: string): Promise<void> {
  if (!setup.features.aiScore) return;
  await tx.crmLead.updateMany({ where: { id: leadId, statusKind: { in: ['NEW', 'WORKING', 'QUALIFIED'] }, OR: [{ aiDueAt: { not: null } }, { aiRuns: { some: {} } }] }, data: { aiDueAt: new Date(Date.now() + QUIET_MS) } });
}
