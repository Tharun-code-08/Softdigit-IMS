import { Injectable } from '@nestjs/common';
import type { CrmCampaign } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { fillBlanks } from '../email/email-blanks';
import { OfferMailService } from '../email/offer-mail.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CAMPAIGN_LIMITS } from './campaign-limits';
import { claim, finish, halt, leadIsOver, putBack } from './campaign-list';

export type MailCampaign = CrmCampaign & { shop: { shopName: string }; company: { companyName: string } };
/** So many refused addresses one after the other are not about the addresses any more. */
const MOST_IN_A_ROW = 5;

/** The part of a campaign that is the same for every mail: how the shop names itself. */
export const shopCalled = ({ shop, company }: Pick<MailCampaign, 'shop' | 'company'>): string => (company.companyName === shop.shopName ? shop.shopName : `${company.companyName}, ${shop.shopName}`);

/** Campaigns by email (#1175): the same list, taken from in the same way as for WhatsApp, so nobody is written to twice. */
@Injectable()
export class CampaignMailer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offers: OfferMailService,
  ) {}

  /** One round of one campaign. False when the company's mail should rest until the next one. */
  async round(campaign: MailCampaign, setup: CrmSetup, now: Date): Promise<boolean> {
    const { id, companyId, shopId, subject, body } = campaign;
    const problem = subject && body ? await this.offers.problem(companyId) : 'Its text is missing';
    if (problem) {
      await halt(this.prisma, id, problem);
      return true;
    }
    const shop = shopCalled(campaign);
    let left = Math.min(CAMPAIGN_LIMITS.perRound, setup.emailOffers.aDay - (await this.offers.sentToday(companyId, now)));
    if (left <= 0) return false;
    let refusedInARow = 0;
    for (let looked = 0; left > 0 && looked < CAMPAIGN_LIMITS.perRound * 10; looked += 1) {
      const recipient = await claim(this.prisma, id);
      if (recipient === 'STOPPED') return true;
      if (recipient === 'EMPTY') {
        await finish(this.prisma, id);
        return true;
      }
      const why = (await leadIsOver(this.prisma, recipient, campaign.definition)) ?? (await this.offers.notAllowed(companyId, shopId, recipient.address, 'PROMOTION'));
      if (why) {
        await this.prisma.crmCampaignRecipient.update({ where: { id: recipient.id }, data: { state: 'SKIPPED', note: why } });
        continue;
      }
      left -= 1;
      const values = { name: recipient.name, company: '', need: '', staff: '', shop: campaign.shop.shopName };
      const [title, text] = [fillBlanks(subject!, values), fillBlanks(body!, values)];
      try {
        const externalId = await this.offers.send(companyId, { to: recipient.address, subject: title, text, shop });
        await this.prisma.crmCampaignRecipient.updateMany({ where: { id: recipient.id }, data: { state: 'SENT', sentAt: new Date(), externalId, body: `${title}\n\n${text}`, note: null } });
        refusedInARow = 0;
      } catch (error) {
        const refusal = await this.offers.refused(companyId, recipient.address, error);
        if (refusal.kind === 'unknown') {
          await this.prisma.crmCampaignRecipient.updateMany({ where: { id: recipient.id, state: 'SENDING' }, data: { state: 'UNKNOWN', note: 'The mail server did not answer: it may or may not have gone' } });
          return false;
        }
        if (refusal.kind !== 'person') {
          await putBack(this.prisma, recipient.id);
          if (refusal.kind === 'setup') await halt(this.prisma, id, `Email: ${refusal.reason}`);
          return false;
        }
        await this.prisma.crmCampaignRecipient.updateMany({ where: { id: recipient.id, state: 'SENDING' }, data: { state: 'FAILED', note: refusal.reason.slice(0, 300) } });
        refusedInARow += 1;
        if (refusedInARow >= MOST_IN_A_ROW) {
          await halt(this.prisma, id, `The mail server refused several addresses one after the other: ${refusal.reason}`);
          return false;
        }
      }
    }
    return true;
  }
}
