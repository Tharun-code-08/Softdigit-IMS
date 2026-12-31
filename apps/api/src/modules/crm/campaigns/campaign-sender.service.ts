import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { CrmCampaignRecipient, CrmWaTemplate } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { nextWorkingMoment } from '../automations/working-hours';
import { unsent } from '../care/care-kinds';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { filled } from '../inbox/template-text';
import { TemplatesService } from '../inbox/templates.service';
import { personWith } from '../people/same-person';
import { CrmSetupService } from '../setup/crm-setup.service';
import { CAMPAIGN_LIMITS } from './campaign-limits';
import { refusalOf, valuesFor, type Known, type Refusal } from './campaign-words';

export type Account = NonNullable<Awaited<ReturnType<WhatsAppBusinessService['ownSender']>>>;
/** What came of one message. */
export type Delivery = { went: 'sent' } | { went: 'unknown' } | { went: 'refused'; kind: Refusal; reason: string };
const DAY = 86_400_000;

/**
 * Works through the lists of running campaigns, a few people a minute (#1098). A person is taken from the list
 * before anything is sent, and only while the campaign runs, so a stop holds and nobody is written to twice, also
 * after a crash. Whether they agreed is asked again at that moment.
 */
@Injectable()
export class CampaignSender {
  private readonly logger = new Logger(CampaignSender.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly templates: TemplatesService,
    private readonly permissions: ContactPermissionService,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmCampaign.groupBy({ by: ['companyId'], where: { state: 'RUNNING' } }));
    for (const { companyId } of companies) await this.company(companyId, now);
  }

  async company(companyId: string, now = new Date()): Promise<void> {
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        // Sent or not, nobody knows: it is not sent again.
        await this.prisma.crmCampaignRecipient.updateMany({ where: { companyId, campaignId: { not: null }, state: 'SENDING', claimedAt: { lt: new Date(now.getTime() - CAMPAIGN_LIMITS.hungMs) } }, data: { state: 'UNKNOWN', note: 'It may or may not have gone' } });
        const { document: setup } = await this.setups.live(companyId);
        // Switched off, or after hours: the list waits.
        if (!setup.features.campaigns || !setup.features.inbox || !(await this.modules.isEnabled(companyId, null, 'crm'))) return;
        if (nextWorkingMoment(now, setup.workingHours, await companyTimeZone(this.prisma, companyId)).getTime() > now.getTime()) return;
        const account = await this.business.ownSender(companyId);
        for (const campaign of await this.prisma.crmCampaign.findMany({ where: { companyId, state: 'RUNNING' }, include: { template: true, company: { select: { companyName: true } }, shop: { select: { shopName: true } } }, orderBy: { approvedAt: 'asc' } })) {
          if (!account) await this.halt(campaign.id, 'No WhatsApp number is connected');
          else if (!(await this.round(campaign, account, setup.whatsapp.campaignsADay, now))) return;
        }
      } catch (error) {
        this.logger.error(`Campaigns were not sent for ${companyId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  private async halt(id: string, reason: string): Promise<void> {
    await this.prisma.crmCampaign.updateMany({ where: { id, state: 'RUNNING' }, data: { state: 'STOPPED', stopReason: reason.slice(0, 300) } });
  }

  /** One round of one campaign. False when the company's number should rest until the next one. */
  private async round(campaign: { id: string; companyId: string; shopId: string; template: CrmWaTemplate | null; company: { companyName: string }; shop: { shopName: string } }, account: Account, aDay: number, now: Date): Promise<boolean> {
    const stored = campaign.template;
    if (!stored || stored.wabaId !== account.businessAccountId) {
      await this.halt(campaign.id, stored ? 'Its message was approved for another number' : 'Its message was deleted');
      return true;
    }
    const template = await this.templates.asOfNow(stored, account.accessToken());
    if (template.status !== 'APPROVED') {
      await this.halt(campaign.id, 'WhatsApp does not approve this message any more');
      return true;
    }
    let left = Math.min(CAMPAIGN_LIMITS.perRound, aDay - (await this.sentToday(campaign.companyId, now)));
    if (left <= 0) return false;
    // Those who may not be written to any more cost no message, but time: other companies wait.
    for (let looked = 0; left > 0 && looked < CAMPAIGN_LIMITS.perRound * 10; looked += 1) {
      const recipient = await this.claim(campaign.id);
      if (recipient === 'STOPPED') return true;
      if (recipient === 'EMPTY') {
        // Somebody whose message is on its way still belongs to it.
        const busy = await this.prisma.crmCampaignRecipient.count({ where: { campaignId: campaign.id, state: 'SENDING' } });
        if (busy === 0) await this.prisma.crmCampaign.updateMany({ where: { id: campaign.id, state: 'RUNNING' }, data: { state: 'DONE', finishedAt: new Date() } });
        return true;
      }
      const refused = await this.notAllowed(recipient, 'PROMOTION');
      if (refused) {
        await this.prisma.crmCampaignRecipient.update({ where: { id: recipient.id }, data: { state: 'SKIPPED', note: refused } });
        continue;
      }
      left -= 1;
      const went = await this.send(recipient, template, account, { company: campaign.company.companyName, shop: campaign.shop.shopName });
      if (went !== 'on') return went === 'halted';
    }
    return true;
  }

  /**
   * Takes the next person from the list, for this sender alone. The lock on the campaign and a stop wait for each
   * other: after a stop has answered nobody is taken any more.
   */
  private claim(campaignId: string): Promise<CrmCampaignRecipient | 'EMPTY' | 'STOPPED'> {
    return this.prisma.$transaction(async (tx) => {
      const running = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_campaigns WHERE id = ${campaignId}::uuid AND state = 'RUNNING' FOR SHARE`;
      if (running.length === 0) return 'STOPPED' as const;
      const [next] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_campaign_recipients WHERE campaign_id = ${campaignId}::uuid AND state = 'QUEUED' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      return next ? tx.crmCampaignRecipient.update({ where: { id: next.id }, data: { state: 'SENDING', claimedAt: new Date() } }) : ('EMPTY' as const);
    });
  }

  /** People taken from a list in the last 24 hours, also those a send failed for: Meta may count them. */
  sentToday(companyId: string, now: Date): Promise<number> {
    return this.prisma.crmCampaignRecipient.count({ where: { companyId, claimedAt: { gte: new Date(now.getTime() - DAY) }, state: { not: 'SKIPPED' } } });
  }

  /** Why this person is not written to now, or null. An offer needs a yes to offers, whatever Meta calls the message. */
  async notAllowed({ companyId, shopId, address }: Pick<CrmCampaignRecipient, 'companyId' | 'shopId' | 'address'>, purpose: 'PROMOTION' | 'SERVICE'): Promise<string | null> {
    const missing = `No permission for ${purpose === 'SERVICE' ? 'service messages' : 'offers'} on record`;
    // Whoever has the number now.
    const personId = await personWith(this.prisma, companyId, [{ kind: 'PHONE', value: address }]);
    if (!personId) return missing;
    const [answering, asked] = await this.permissions.mayContact(companyId, shopId, personId, [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }, { channel: 'WHATSAPP', purpose }], null);
    if (answering!.state === 'NO' || asked!.state === 'NO') return 'Asked for no more messages';
    return asked!.state === 'YES' ? null : missing;
  }

  private async send(recipient: CrmCampaignRecipient, template: CrmWaTemplate, account: Account, from: { company: string; shop: string }): Promise<'on' | 'rest' | 'halted'> {
    const result = await this.deliver(recipient, template, account, { name: recipient.name, ...from });
    if (result.went === 'sent') return 'on';
    // The next one would most likely wait in vain too.
    if (result.went === 'unknown') return 'rest';
    const { kind, reason } = result;
    if (kind === 'slower' || kind === 'campaign') {
      // Nothing went to this person, and nothing is wrong with them: they stay on the list.
      await this.prisma.crmCampaignRecipient.updateMany({ where: { id: recipient.id, state: 'FAILED' }, data: { state: 'QUEUED', claimedAt: null, note: null } });
      if (kind === 'slower') return 'rest';
    }
    if (kind === 'person' || kind === 'stopped') return 'on';
    await this.halt(recipient.campaignId!, `WhatsApp: ${reason}`);
    return 'halted';
  }

  /** One message to somebody who was taken before (SENDING), written down as sent, unknown or failed. */
  async deliver(recipient: CrmCampaignRecipient, template: CrmWaTemplate, account: Account, known: Known): Promise<Delivery> {
    const values = valuesFor(template.variables, known);
    const mine = { id: recipient.id, state: 'SENDING' };
    if (!values) {
      const reason = 'The message has a blank nobody can fill';
      await this.prisma.crmCampaignRecipient.updateMany({ where: mine, data: { state: 'FAILED', note: reason } });
      return { went: 'refused', kind: 'unknown', reason };
    }
    // What staff read in the chat does not hold the link: it is the customer's alone.
    const body = filled(template.body, known.link ? values.map((one) => (one === known.link ? '(their link)' : one)) : values);
    try {
      const externalId = await this.graph.sendTemplate(account.phoneNumberId, account.accessToken(), recipient.address.replace(/\D/g, ''), template.name, template.language, values.length > 0 ? [{ type: 'body', parameters: values.map((text) => ({ type: 'text', text })) }] : []);
      await this.prisma.crmCampaignRecipient.updateMany({ where: { id: recipient.id }, data: { state: 'SENT', sentAt: new Date(), externalId, body, note: null } });
      return { went: 'sent' };
    } catch (error) {
      const refused = (error instanceof MetaGraphError && error.status < 500) || (error instanceof HttpException && error.getStatus() < 500);
      if (!refused) {
        // No answer is not a refusal: the message may be on its way.
        await this.prisma.crmCampaignRecipient.updateMany({ where: mine, data: { state: 'UNKNOWN', note: 'WhatsApp did not answer: it may or may not have gone' } });
        return { went: 'unknown' };
      }
      const reason = (error as Error).message.slice(0, 300);
      const kind = refusalOf(error instanceof MetaGraphError ? error.code : undefined);
      await this.prisma.crmCampaignRecipient.updateMany({ where: mine, data: { state: 'FAILED', note: reason } });
      if (kind === 'stopped') await this.stopped(recipient);
      return { went: 'refused', kind, reason };
    }
  }

  /**
   * Meta took a message first and reports later that it did not reach the person. When the fault lies with the number
   * or the message, the person goes back on the list, and the campaign stops, also one that thought it was done.
   */
  async failedLater(row: CrmCampaignRecipient, code: number | undefined, reason: string): Promise<void> {
    if (row.state !== 'SENT' || row.deliveredAt) return;
    const kind = refusalOf(code);
    const again = kind === 'campaign' || kind === 'slower';
    if (row.careItemId) {
      // Staff take it over, and a rule whose messages cannot be sent stops writing.
      await this.prisma.crmCampaignRecipient.updateMany({ where: { id: row.id, state: 'SENT' }, data: { state: 'FAILED', sentAt: null, note: reason } });
      if (kind === 'stopped') await this.stopped(row);
      const item = await this.prisma.crmCareItem.findUniqueOrThrow({ where: { id: row.careItemId } });
      await this.prisma.crmCareItem.updateMany({ where: { id: item.id, state: 'SENT' }, data: { state: unsent(item.kind, kind === 'stopped'), note: `The message did not arrive: ${reason}` } });
      if ((again || kind === 'unknown') && item.ruleId) await this.prisma.crmCareRule.updateMany({ where: { id: item.ruleId, active: true }, data: { active: false, stopReason: `WhatsApp: ${reason}`.slice(0, 300) } });
      return;
    }
    await this.prisma.crmCampaignRecipient.updateMany({ where: { id: row.id, state: 'SENT' }, data: again ? { state: 'QUEUED', claimedAt: null, sentAt: null, externalId: null, body: null } : { state: 'FAILED', sentAt: null, note: reason } });
    if (kind === 'stopped') await this.stopped(row);
    if (again || kind === 'unknown') await this.prisma.crmCampaign.updateMany({ where: { id: row.campaignId!, state: { in: ['RUNNING', 'DONE'] } }, data: { state: 'STOPPED', stopReason: `WhatsApp: ${reason}`.slice(0, 300), finishedAt: null } });
  }

  /** Meta says that this person switched our offers off in WhatsApp. That is a stop like any other. */
  private async stopped({ id, companyId, shopId, address }: Pick<CrmCampaignRecipient, 'id' | 'companyId' | 'shopId' | 'address'>): Promise<void> {
    const personId = await personWith(this.prisma, companyId, [{ kind: 'PHONE', value: address }]);
    if (personId) await this.permissions.record(this.prisma, { companyId, shopId, personId, actorId: null }, [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }], { given: false, basis: 'PERMISSION', text: 'Switched off offers of this business in WhatsApp', source: 'WhatsApp' });
    await this.prisma.crmCampaignRecipient.update({ where: { id }, data: { stoppedAt: new Date() } });
  }
}
