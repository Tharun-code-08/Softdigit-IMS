import type { CrmAutomationRun, Prisma } from '@prisma/client';
import { CrmStatusKind } from '@prisma/client';
import type { RunLead } from './automation-runner.service';

/** The source of a run that staff started: no news did. */
export const BY_HAND = 'hand:';
export const isByHand = (run: Pick<CrmAutomationRun, 'sourceKey'>): boolean => run.sourceKey.startsWith(BY_HAND);

/** A call that was no talk: nobody was reached. */
const NO_TALK = ['NO_ANSWER', 'WRONG_NUMBER'];

/**
 * Why a series is over for this lead, or null (#1175). Asked before every step, not only where it waits for an answer.
 * An answer counts on any channel and in any chat of the person: a reply by email can come in without the lead. So does
 * a talk on the phone, a meeting or a visit, and a stop on any channel.
 */
export async function seriesOver(tx: Prisma.TransactionClient, run: CrmAutomationRun, lead: RunLead): Promise<{ state: 'DONE' | 'STOPPED'; reason: string } | null> {
  const since = { gt: run.createdAt };
  const { companyId, personId } = lead;
  if (lead.statusKind === CrmStatusKind.CONVERTED) return { state: 'DONE', reason: 'The lead became a customer' };
  if ((await tx.crmContactPermission.count({ where: { companyId, given: false, createdAt: since, contactPoint: { personId } } })) > 0) return { state: 'STOPPED', reason: 'They asked for no more messages' };
  if ((await tx.crmMessage.count({ where: { companyId, direction: 'IN', createdAt: since, conversation: { personId } } })) > 0) return { state: 'DONE', reason: 'They answered' };
  if ((await tx.crmActivity.count({ where: { companyId, leadId: lead.id, type: 'CALL', createdAt: since, outcome: { notIn: NO_TALK } } })) > 0) return { state: 'DONE', reason: 'Somebody talked to them' };
  const met = { OR: [{ type: 'MEETING', data: { path: ['what'], equals: 'HELD' } }, { type: 'VISIT', data: { path: ['met'], equals: true } }] };
  if ((await tx.crmLeadEvent.count({ where: { companyId, leadId: lead.id, createdAt: since, ...met } })) > 0) return { state: 'DONE', reason: 'Somebody met them' };
  return (await tx.crmLeadEvent.count({ where: { companyId, leadId: lead.id, type: 'ENQUIRED_AGAIN', createdAt: since } })) > 0 ? { state: 'DONE', reason: 'They enquired again' } : null;
}

/** They answered or stopped: whatever a series waits for, it looks again now. */
export async function wakeSeries(tx: Prisma.TransactionClient, companyId: string, personId: string, now = new Date()): Promise<void> {
  await tx.crmAutomationRun.updateMany({ where: { companyId, state: 'WAITING', sourceKey: { startsWith: BY_HAND }, lead: { personId } }, data: { resumeAt: now } });
}
