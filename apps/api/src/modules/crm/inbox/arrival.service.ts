import { Injectable } from '@nestjs/common';
import { CrmStatusKind, type CrmCampaignRecipient, type CrmLead, type CrmPeriod, type Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { phoneKey } from '../../../common/matching/name-matching';
import { parseConsentKeyword } from '../../../common/workflow-engine/consent';
import { ANSWER_DAYS } from '../campaigns/campaign-limits';
import { ContactPermissionService, type Agreed } from '../contact/contact-permission.service';
import { Assigner, holders } from '../leads/lead-assignment';
import { statusOf } from '../leads/lead-status';
import { QUIET_MS, addEvent, applyFact, dueForAi, judgeAgain, qualifyIfReady } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import { findOrMakeContact, findOrMakePerson, lockPerson } from '../people/same-person';
import { FACT_STATUS, type CrmSetup } from '../setup/crm-setup.schema';
import { chatArrived } from './chat-state';
import { clean, type ReadMessage } from './wa-payload';

type Tx = Prisma.TransactionClient;

export type Arriving = {
  companyId: string;
  /** Meta's id of the company's number. */
  account: string;
  externalId: string;
  /** The person's number in E.164. */
  from: string;
  profileName: string | null;
  at: Date;
  message: ReadMessage;
};

const CLOSED: CrmStatusKind[] = [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED];
const open = (lead: Pick<CrmLead, 'statusKind' | 'deletedAt'>) => !lead.deletedAt && !CLOSED.includes(lead.statusKind);
/** A stop on WhatsApp stops every use there. A start allows answers and orders again, never offers. */
const ON_WHATSAPP = (purposes: Agreed['purpose'][]): Agreed[] => purposes.map((purpose) => ({ channel: 'WHATSAPP', purpose }));
const STOPPED = ON_WHATSAPP(['ENQUIRY', 'SERVICE', 'PROMOTION']);
const STARTED = ON_WHATSAPP(['ENQUIRY', 'SERVICE']);

/**
 * What happens when a message arrives (#1092): the chat of one shop gets it, and it becomes a lead when it is a new
 * enquiry. Nobody is signed in: everything is decided by facts and by the setup, never by what the message claims.
 */
@Injectable()
export class ArrivalService {
  constructor(
    private readonly leads: LeadsService,
    private readonly permissions: ContactPermissionService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Returns the message's id, or null when it was kept before or is not for the inbox (staff write to their own
   * company's number with bills and tests: nobody else reads that). `askBranch` when the person should be asked.
   */
  async receive(tx: Tx, setup: CrmSetup, arriving: Arriving): Promise<{ id: string; askBranch: boolean } | null> {
    const { companyId, account, externalId, from, at, message } = arriving;
    if ((await tx.crmMessage.count({ where: { companyId, externalId } })) > 0 || (await this.isStaff(tx, companyId, from))) return null;
    const shops = (await tx.shop.findMany({ where: { companyId, isActive: true }, select: { id: true } })).map((one) => one.id);

    const found = await findOrMakePerson(tx, companyId, [{ kind: 'PHONE', value: from }]);
    const where = { companyId_channel_account_address: { companyId, channel: 'WHATSAPP' as const, account, address: from } };
    const conversation = await tx.crmConversation.upsert({
      where,
      create: { companyId, channel: 'WHATSAPP', account, address: from, personId: found, profileName: arriving.profileName },
      // The number says who this is now: a lead whose number was corrected leaves the chat with its number.
      update: { personId: found, ...(arriving.profileName ? { profileName: arriving.profileName } : {}) },
    });
    const personId = found;
    await lockPerson(tx, personId);
    if (!conversation.lastInboundAt || conversation.lastInboundAt < at) await tx.crmConversation.update({ where: { id: conversation.id }, data: { lastInboundAt: at } });

    let period = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null } });
    const isNew = !period;
    const branch = message.branch && shops.includes(message.branch) ? message.branch : null;
    const fromForm = period ? null : await this.formOf(tx, setup, companyId, message.body);
    const campaign = await this.campaignOf(tx, companyId, from, at);
    const asked = period ? null : ((campaign && shops.includes(campaign.shopId) ? campaign.shopId : null) ?? (await this.shopOfOpenLead(tx, companyId, personId, shops)));
    const chosen = branch ?? (fromForm && shops.includes(fromForm.shopId) ? fromForm.shopId : null) ?? asked ?? (shops.length === 1 ? shops[0] : setup.whatsapp.shopId && shops.includes(setup.whatsapp.shopId) ? setup.whatsapp.shopId : null);
    period ??= await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId: chosen, startedAt: at, lastMessageAt: at } });
    // The person named the branch, or a rule came since: the chat leaves the company list.
    if (!period.shopId && chosen) period = await this.place(tx, setup, period, personId, chosen, null);

    if (campaign) await this.showCampaign(tx, conversation.id, period, campaign);

    const saved = await tx.crmMessage.create({
      data: {
        companyId, conversationId: conversation.id, periodId: period.id, direction: 'IN', status: 'RECEIVED', externalId, at,
        kind: message.kind, body: message.body, mediaId: message.media?.id ?? null, mediaType: message.media?.mimeType ?? null, fileName: message.media?.fileName ?? null,
      },
    });

    const word = message.kind === 'text' || message.kind === 'button' ? parseConsentKeyword(message.body) : null;
    const quiet = word !== null || !message.content;
    if (campaign && (word === 'OPT_OUT' ? !campaign.stoppedAt : !quiet && !campaign.answeredAt)) await tx.crmCampaignRecipient.update({ where: { id: campaign.id }, data: word === 'OPT_OUT' ? { stoppedAt: at } : { answeredAt: at } });
    const reopened = period.state === 'RESOLVED' && !quiet;
    const firstWaiting = !quiet && !period.waitingSince;
    period = await tx.crmPeriod.update({
      where: { id: period.id },
      data: {
        ...(reopened ? { state: 'OPEN' } : {}),
        ...(firstWaiting ? { waitingSince: at } : {}),
        ...(period.lastMessageAt < at ? { lastMessageAt: at } : {}),
      },
    });
    if (word) {
      await this.permissions.record(tx, { companyId, shopId: period.shopId, personId, actorId: null }, word === 'OPT_IN' ? STARTED : STOPPED, {
        given: word === 'OPT_IN', basis: 'PERMISSION', text: word === 'OPT_IN' ? 'Wrote to start messages again' : 'Wrote to stop messages', source: 'WhatsApp', proof: message.body.slice(0, 200),
      });
    }
    if (!period.contactId) period = await this.contactFor(tx, setup, period, personId, arriving, campaign);
    const told = quiet ? false : await this.leadFor(tx, setup, period, personId, arriving);
    if (!quiet) await chatArrived(tx, setup, period.id);
    if (firstWaiting && !told) await this.tell(tx, companyId, period.id, isNew || reopened);
    const ask = isNew && !period.shopId && setup.whatsapp.askBranch && shops.length > 1 && !quiet;
    // Nothing is sent to somebody who said stop, not even a question.
    const stopped = ask && (await this.permissions.stopped(tx, companyId, await tx.crmContactPoint.findMany({ where: { companyId, personId }, select: { id: true, value: true } }))).size > 0;
    return { id: saved.id, askBranch: ask && !stopped };
  }

  /** The campaign message this number got last, while an answer still belongs to it. */
  private campaignOf(tx: Tx, companyId: string, address: string, at: Date): Promise<CrmCampaignRecipient | null> {
    return tx.crmCampaignRecipient.findFirst({ where: { companyId, address, state: 'SENT', sentAt: { gte: new Date(at.getTime() - ANSWER_DAYS * 86_400_000) } }, orderBy: { sentAt: 'desc' } });
  }

  /** The shop where this person's enquiry is open, when there is one such shop: a second lead elsewhere would split it. */
  private async shopOfOpenLead(tx: Tx, companyId: string, personId: string, shops: string[]): Promise<string | null> {
    const rows = await tx.crmLead.findMany({ where: { companyId, personId, shopId: { in: shops }, deletedAt: null, statusKind: { notIn: CLOSED } }, distinct: ['shopId'], select: { shopId: true } });
    return rows.length === 1 ? rows[0]!.shopId : null;
  }

  /**
   * Somebody answers a campaign: what they answer to is put into the chat before it. Until then it is in no chat, so
   * that thousands of messages do not fill the inbox.
   */
  private async showCampaign(tx: Tx, conversationId: string, period: CrmPeriod, sent: CrmCampaignRecipient): Promise<void> {
    if (!sent.externalId || !sent.body || !sent.sentAt || (period.shopId && period.shopId !== sent.shopId)) return;
    if ((await tx.crmMessage.count({ where: { companyId: sent.companyId, externalId: sent.externalId } })) > 0) return;
    await tx.crmMessage.create({ data: { companyId: sent.companyId, conversationId, periodId: period.id, direction: 'OUT', kind: 'template', body: sent.body, status: sent.readAt ? 'READ' : sent.deliveredAt ? 'DELIVERED' : 'SENT', externalId: sent.externalId, at: sent.sentAt } });
  }

  /** A chat without a shop gets one, with its lead, and whoever the shop's rule says. */
  async place(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, shopId: string, actorId: string | null): Promise<CrmPeriod> {
    const companyId = period.companyId;
    const from = period.contactId ? await tx.crmContact.findUnique({ where: { id: period.contactId } }) : null;
    const channel = (await tx.crmConversation.findUniqueOrThrow({ where: { id: period.conversationId }, select: { channel: true } })).channel;
    const owner = await new Assigner(tx, companyId, setup).ownerFor({ shopId, city: from?.city ?? null, productGroup: null, sourceKey: channel === 'EMAIL' ? 'email' : 'whatsapp' });
    const contact = from && (await findOrMakeContact(tx, { companyId, shopId, personId, ownerId: owner?.userId ?? null, shared: setup.shopSeesAll }, { name: from.name, phone: from.phone, email: from.email }));
    const placed = await tx.crmPeriod.update({ where: { id: period.id }, data: { shopId, contactId: contact?.id ?? null, ownerId: owner?.userId ?? null } });
    const lead = period.leadId ? await tx.crmLead.findFirst({ where: { id: period.leadId, shopId: null, deletedAt: null } }) : null;
    if (lead && contact) {
      const moved = await tx.crmLead.update({ where: { id: lead.id }, data: { shopId, contactId: contact.id, customerId: contact.customerId } });
      const shop = await tx.shop.findUniqueOrThrow({ where: { id: shopId }, select: { shopName: true } });
      await addEvent(tx, lead, 'SHOP', actorId, { data: { to: shop.shopName } });
      if (owner) await this.leads.giveIn(tx, setup, moved, owner.userId, actorId, owner.rule);
    }
    if (from && from.id !== contact?.id && (await tx.crmLead.count({ where: { contactId: from.id } })) === 0 && (await tx.crmPeriod.count({ where: { contactId: from.id } })) === 0) await tx.crmContact.delete({ where: { id: from.id } });
    return placed;
  }

  private async contactFor(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, { companyId, from, profileName }: Arriving, wrote: CrmCampaignRecipient | null): Promise<CrmPeriod> {
    const contact = await findOrMakeContact(tx, { companyId, shopId: period.shopId, personId, ownerId: period.ownerId, shared: setup.shopSeesAll }, { name: wrote?.name ?? (clean(profileName?.trim(), 120) || from), phone: from });
    // We wrote to a customer of ours: staff see who answers, not only what they call themselves on WhatsApp.
    if (wrote?.customerId && wrote.shopId === period.shopId && !contact.customerId) await tx.crmContact.update({ where: { id: contact.id }, data: { customerId: wrote.customerId } });
    return tx.crmPeriod.update({ where: { id: period.id }, data: { contactId: contact.id } });
  }

  /** Links the open lead, or makes one for a new enquiry. True when its owner was told just now. */
  async leadFor(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, arriving: { companyId: string; from: string | null; at: Date; message: { body: string } }, sourceKey: 'whatsapp' | 'website' = 'whatsapp'): Promise<boolean> {
    const { companyId } = arriving;
    const known = await tx.crmLead.findMany({ where: { companyId, personId, shopId: period.shopId }, orderBy: { createdAt: 'desc' } });
    // A colleague's lead is not tied to somebody else's chat: the chat's owner would read it.
    const fits = (one: CrmLead) => open(one) && (!period.ownerId || !one.ownerId || one.ownerId === period.ownerId);
    let lead = known.find((one) => one.id === period.leadId && fits(one)) ?? known.find(fits);
    if (lead) {
      if (period.leadId !== lead.id) await tx.crmPeriod.update({ where: { id: period.id }, data: { leadId: lead.id, contactId: lead.contactId, ownerId: period.ownerId ?? lead.ownerId } });
      // We wrote and they answered: now they are spoken to.
      if ((await tx.crmMessage.count({ where: { periodId: period.id, direction: 'OUT', status: { not: 'FAILED' } } })) > 0) {
        lead = await applyFact(tx, setup, lead, 'answered', null);
        await qualifyIfReady(tx, setup, lead, null);
      }
      await judgeAgain(tx, setup, lead.id);
      return false;
    }
    // A closed lead stays closed and a deleted one deleted (a person presses "Make it a lead"), and a customer is no lead.
    if (known.length > 0 || (arriving.from && (await this.isCustomer(tx, companyId, arriving.from)))) return false;
    const form = await this.formOf(tx, setup, companyId, arriving.message.body);
    return this.makeLead(tx, setup, period, personId, { sourceKey, need: arriving.message.body, at: arriving.at, actorId: null, campaign: form ? (form.campaign ?? form.name) : undefined });
  }

  /** A chat opened by a form's "Chat on WhatsApp" link carries the form's code: it keeps the campaign and the shop. */
  private async formOf(tx: Tx, setup: CrmSetup, companyId: string, body: string): Promise<{ shopId: string; campaign: string | null; name: string } | null> {
    const code = setup.features.forms ? /\(ref ([A-Z2-9]{6})\)/i.exec(body)?.[1].toUpperCase() : undefined;
    return code ? tx.crmForm.findUnique({ where: { companyId_waCode: { companyId, waCode: code } }, select: { shopId: true, campaign: true, name: true } }) : null;
  }

  /** A new lead for a chat, given out by the shop's rule. True when somebody was told. */
  async makeLead(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, what: { sourceKey: string; need: string; at: Date; actorId: string | null; campaign?: string }): Promise<boolean> {
    const companyId = period.companyId;
    const source = setup.sources.find((one) => one.key === what.sourceKey && one.active);
    if (!source) return false;
    const contact = await tx.crmContact.findUniqueOrThrow({ where: { id: period.contactId! } });
    const first = statusOf(setup, FACT_STATUS.created)!;
    const previous = await tx.crmLead.findFirst({ where: { companyId, personId, shopId: period.shopId, deletedAt: null, statusKind: { in: CLOSED } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const need = clean(what.need.trim(), 500);
    const lead = await tx.crmLead.create({
      data: {
        companyId, shopId: period.shopId, personId, contactId: contact.id, customerId: contact.customerId, need, statusKey: first.key, statusKind: first.kind,
        sourceKey: source.key, latestSourceKey: source.key, campaign: what.campaign, enquiryAt: what.at, previousLeadId: previous?.id ?? null, createdById: what.actorId,
        // One that came by itself is judged once the person has finished writing.
        ...(what.actorId ? {} : dueForAi(setup, new Date(Date.now() + QUIET_MS))),
      },
    });
    await addEvent(tx, lead, 'CREATED', what.actorId, { toStatusKey: first.key, data: { source: source.name, need: clean(need, 200) } });
    const owner = period.ownerId ? { userId: period.ownerId, rule: undefined } : await new Assigner(tx, companyId, setup).ownerFor({ shopId: period.shopId, city: contact.city, productGroup: null, sourceKey: source.key });
    if (owner) await this.leads.giveIn(tx, setup, lead, owner.userId, what.actorId, owner.rule);
    await tx.crmPeriod.update({ where: { id: period.id }, data: { leadId: lead.id, ownerId: owner?.userId ?? null } });
    return Boolean(owner);
  }

  /** A linked phone, a number the document engine knows as staff, or an employee's, however it was typed. */
  private async isStaff(tx: Tx, companyId: string, from: string): Promise<boolean> {
    const key = phoneKey(from);
    const last = { endsWith: key };
    const [device, link, sender, employees] = await Promise.all([
      tx.whatsAppDevice.count({ where: { companyId, phoneNumber: last } }),
      tx.userChannelLink.count({ where: { companyId, phoneNumber: last } }),
      tx.whatsAppIntakeSender.count({ where: { companyId, phoneNumber: last, kind: 'STAFF', isActive: true } }),
      tx.$queryRaw<{ found: number }[]>`SELECT 1 AS found FROM employees WHERE company_id = ${companyId}::uuid AND right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10) = ${key} LIMIT 1`,
    ]);
    return device + link + sender + employees.length > 0;
  }

  private async isCustomer(tx: Tx, companyId: string, from: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ found: number }[]>`
      SELECT 1 AS found FROM customers c JOIN shops s ON s.id = c.shop_id
      WHERE s.company_id = ${companyId}::uuid AND c.customer_code <> 'WALK-IN' AND right(regexp_replace(coalesce(c.phone, ''), '\\D', '', 'g'), 10) = ${phoneKey(from)} LIMIT 1`;
    return rows.length > 0;
  }

  /** Who should know that somebody waits: the chat's owner, else the managers. */
  async tell(tx: Tx, companyId: string, periodId: string, isNew: boolean): Promise<void> {
    const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { contact: { select: { name: true } } } });
    // Somebody who left the company is not told: then it is the managers' again.
    const there = period.ownerId !== null && (await tx.companyMembership.count({ where: { companyId, userId: period.ownerId, status: 'ACTIVE' } })) > 0;
    const users = there ? [period.ownerId!] : isNew ? (await holders(tx, companyId, period.shopId, period.shopId ? 'crm_lead:manage' : 'crm_lead:company')).map((one) => one.id) : [];
    for (const userId of users.slice(0, 10)) {
      await this.outbox.emit(tx, { eventType: 'crm.chat-waiting', eventVersion: 1, aggregateType: 'crm_period', aggregateId: periodId, companyId, payload: { userId, periodId, name: period.contact?.name ?? 'Somebody' } });
    }
  }
}
