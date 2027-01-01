import type { CrmCampaignRecipient, Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { OPEN_LEAD } from './segment-query';

/** The list of a running campaign, for both channels: taking the next person from it, and ending it. */

/**
 * Takes the next person from the list, for this sender alone. The lock on the campaign and a stop wait for each
 * other: after a stop has answered nobody is taken any more.
 */
export function claim(prisma: PrismaService, campaignId: string): Promise<CrmCampaignRecipient | 'EMPTY' | 'STOPPED'> {
  return prisma.$transaction(async (tx) => {
    const running = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_campaigns WHERE id = ${campaignId}::uuid AND state = 'RUNNING' FOR SHARE`;
    if (running.length === 0) return 'STOPPED' as const;
    const [next] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_campaign_recipients WHERE campaign_id = ${campaignId}::uuid AND state = 'QUEUED' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`;
    return next ? tx.crmCampaignRecipient.update({ where: { id: next.id }, data: { state: 'SENDING', claimedAt: new Date() } }) : ('EMPTY' as const);
  });
}

/** Nobody is left: it is done, unless somebody's message is on its way still. */
export async function finish(prisma: PrismaService, campaignId: string): Promise<void> {
  const busy = await prisma.crmCampaignRecipient.count({ where: { campaignId, state: 'SENDING' } });
  if (busy === 0) await prisma.crmCampaign.updateMany({ where: { id: campaignId, state: 'RUNNING' }, data: { state: 'DONE', finishedAt: new Date() } });
}

export async function halt(prisma: PrismaService, id: string, reason: string): Promise<void> {
  await prisma.crmCampaign.updateMany({ where: { id, state: 'RUNNING' }, data: { state: 'STOPPED', stopReason: reason.slice(0, 300) } });
}

/** Nothing went to this person, and nothing is wrong with them: they stay on the list. */
export async function putBack(prisma: PrismaService, id: string): Promise<void> {
  await prisma.crmCampaignRecipient.updateMany({ where: { id, state: { in: ['SENDING', 'FAILED'] } }, data: { state: 'QUEUED', claimedAt: null, note: null } });
}

/** Of a campaign to open leads: why this one is left out now, or null. They may have bought, or said no, since the list was made. */
export async function leadIsOver(prisma: PrismaService, recipient: Pick<CrmCampaignRecipient, 'leadId'>, definition: Prisma.JsonValue): Promise<string | null> {
  if ((definition as { of?: string } | null)?.of !== 'leads') return null;
  const open = recipient.leadId ? await prisma.crmLead.count({ where: { id: recipient.leadId, ...OPEN_LEAD } }) : 0;
  return open > 0 ? null : 'The lead is not open any more';
}
