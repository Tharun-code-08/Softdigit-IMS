import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChatDeskService } from '../inbox/chat-desk.service';
import { MAIL_ACCOUNT } from '../inbox/email-capture.service';
import { EmailSendService } from '../inbox/email-send.service';
import { addEvent } from '../leads/lead-store';
import { lockPerson, personWith, pointsOf } from '../people/same-person';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { fillBlanks } from './email-blanks';
import { OfferMailService, type MailPurpose } from './offer-mail.service';

type Lead = Prisma.CrmLeadGetPayload<{ include: { contact: true } }>;
export type AutoMailed = { status: 'SENT' | 'SKIPPED' | 'FAILED' | 'UNKNOWN'; note: string; retry?: boolean };
const skipped = (note: string): AutoMailed => ({ status: 'SKIPPED', note });

/**
 * The email step of automations and series (#1175). Nobody presses anything, so it goes only with a permission on record
 * and never after a stop. It stands in the chat and in the history of the lead like a mail that staff wrote.
 */
@Injectable()
export class AutoMailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly offers: OfferMailService,
    private readonly mail: EmailSendService,
    private readonly chats: ChatDeskService,
  ) {}

  /** `clientKey` names the step, so that it is written once and posted once. `rule` is what the history says of it. */
  async send(setup: CrmSetup, lead: Lead, { templateId, purpose }: { templateId: string; purpose: MailPurpose }, clientKey: string, rule: string, now: Date): Promise<AutoMailed> {
    const { companyId, shopId, contact } = lead;
    if (!setup.features.email || !setup.features.automationEmails) return skipped('Emails in automations are switched off');
    if (purpose === 'PROMOTION' && !setup.features.emailCampaigns) return skipped('Offers by email are switched off');
    if (!shopId) return skipped('The lead has no shop yet');
    const address = pointsOf({ email: contact.email })[0]?.value;
    if (!address) return skipped('The lead has no email address');
    const template = await this.prisma.crmEmailTemplate.findFirst({ where: { id: templateId, companyId } });
    if (!template) return skipped('The email text is gone');
    const why = (await this.offers.problem(companyId, purpose)) ?? (await this.offers.notAllowed(companyId, shopId, address, purpose));
    if (why) return skipped(why);
    // This step is written down already, and is one of them.
    if ((await this.offers.sentToday(companyId, now)) > setup.emailOffers.aDay) return skipped('The emails of this day are used up');

    const [shop, owner, organisation] = await Promise.all([
      this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { shopName: true } }),
      lead.ownerId ? this.prisma.user.findUnique({ where: { id: lead.ownerId }, select: { name: true } }) : null,
      contact.organisationId ? this.prisma.crmOrganisation.findUnique({ where: { id: contact.organisationId }, select: { name: true } }) : null,
    ]);
    const values = { name: contact.name, company: organisation?.name ?? '', need: lead.need, staff: owner?.name ?? '', shop: shop.shopName };
    const [subject, text] = [fillBlanks(template.subject, values), fillBlanks(template.body, values)];
    const made = await this.prisma.$transaction((tx) => this.chat(tx, lead, address, clientKey, `${subject}\n\n${text}`, now));
    if ('skip' in made) return skipped(made.skip);

    let result: AutoMailed;
    try {
      const footer = await this.offers.footer(companyId, address, shop.shopName, purpose);
      const externalId = await this.mail.start({ companyId, to: address, toName: contact.name, subject, text, footer });
      await this.prisma.crmMessage.update({ where: { id: made.messageId }, data: { status: 'SENT', externalId } });
      result = { status: 'SENT', note: `Email: ${subject}` };
    } catch (error) {
      const refusal = await this.offers.refused(companyId, address, error);
      result = refusal.kind === 'unknown' ? { status: 'UNKNOWN', note: 'The mail server did not answer: it may or may not have gone' } : { status: 'FAILED', note: refusal.reason.slice(0, 300), retry: refusal.kind === 'later' };
      await this.prisma.crmMessage.update({ where: { id: made.messageId }, data: { status: result.status === 'UNKNOWN' ? 'UNKNOWN' : 'FAILED', error: result.note } });
    }
    if (result.status !== 'FAILED') {
      await addEvent(this.prisma, lead, 'EMAIL', null, { rule, data: { subject, messageId: made.messageId } });
      await this.chats.answered(setup, made.periodId, lead.id);
    }
    return result;
  }

  /** The chat of this address, when it is about this lead or about nothing yet. A chat of somebody else's enquiry is left alone. */
  private async chat(tx: Prisma.TransactionClient, lead: Lead, address: string, clientKey: string, body: string, now: Date): Promise<{ skip: string } | { messageId: string; periodId: string }> {
    const { companyId, shopId } = lead;
    const personId = (await personWith(tx, companyId, [{ kind: 'EMAIL', value: address }])) ?? lead.personId;
    await lockPerson(tx, personId);
    const conversation = await tx.crmConversation.upsert({
      where: { companyId_channel_account_address: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address } },
      create: { companyId, channel: 'EMAIL', account: MAIL_ACCOUNT, address, personId, profileName: lead.contact.name },
      update: {},
    });
    let period = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null } });
    const free = period && period.leadId === null && period.shopId === shopId && (period.ownerId === null || period.ownerId === lead.ownerId);
    if (period && period.leadId !== lead.id && !free) return { skip: 'This address is in a chat that is not about this lead' };
    if (period && free) period = await tx.crmPeriod.update({ where: { id: period.id }, data: { leadId: lead.id, contactId: lead.contactId, ownerId: lead.ownerId } });
    period ??= await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId, leadId: lead.id, contactId: lead.contactId, ownerId: lead.ownerId, startedAt: now, lastMessageAt: now } });
    const message = await tx.crmMessage.create({ data: { companyId, conversationId: conversation.id, periodId: period.id, direction: 'OUT', status: 'SENDING', clientKey, kind: 'email', body, at: now } });
    return { messageId: message.id, periodId: period.id };
  }
}
