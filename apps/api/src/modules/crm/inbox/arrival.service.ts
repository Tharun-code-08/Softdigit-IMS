import { Injectable } from '@nestjs/common';
import { CrmStatusKind, type CrmLead, type CrmPeriod, type Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { phoneKey } from '../../../common/matching/name-matching';
import { parseConsentKeyword } from '../../../common/workflow-engine/consent';
import { ContactPermissionService, type Agreed } from '../contact/contact-permission.service';
import { Assigner, holders } from '../leads/lead-assignment';
import { statusOf } from '../leads/lead-status';
import { addEvent, applyFact, qualifyIfReady } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import { findOrMakeContact, findOrMakePerson, lockPerson } from '../people/same-person';
import { FACT_STATUS, type CrmSetup } from '../setup/crm-setup.schema';
import type { ReadMessage } from './wa-payload';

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
  /** The document engine took it (a bill photo, a tap on its buttons): no enquiry. */
  claimed: boolean;
};

const CLOSED: CrmStatusKind[] = [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED];
const open = (lead: Pick<CrmLead, 'statusKind'>) => !CLOSED.includes(lead.statusKind);
/** Every way of using a number: a stop on WhatsApp stops them all there. */
const ON_WHATSAPP: Agreed[] = (['ENQUIRY', 'SERVICE', 'PROMOTION'] as const).map((purpose) => ({ channel: 'WHATSAPP', purpose }));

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

  /** Returns the message's id, or null when it was kept before; `askBranch` when the person should be asked. */
  async receive(tx: Tx, setup: CrmSetup, arriving: Arriving): Promise<{ id: string; askBranch: boolean } | null> {
    const { companyId, account, externalId, from, at, message } = arriving;
    if ((await tx.crmMessage.count({ where: { companyId, externalId } })) > 0) return null;
    const shops = (await tx.shop.findMany({ where: { companyId, isActive: true }, select: { id: true } })).map((one) => one.id);

    const found = await findOrMakePerson(tx, companyId, [{ kind: 'PHONE', value: from }]);
    const where = { companyId_channel_account_address: { companyId, channel: 'WHATSAPP' as const, account, address: from } };
    const conversation = await tx.crmConversation.upsert({
      where,
      create: { companyId, channel: 'WHATSAPP', account, address: from, personId: found, profileName: arriving.profileName },
      update: arriving.profileName ? { profileName: arriving.profileName } : {},
    });
    const personId = conversation.personId;
    await lockPerson(tx, personId);
    if (!conversation.lastInboundAt || conversation.lastInboundAt < at) await tx.crmConversation.update({ where: { id: conversation.id }, data: { lastInboundAt: at } });

    let period = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null } });
    const isNew = !period;
    const branch = message.branch && shops.includes(message.branch) ? message.branch : null;
    const chosen = branch ?? (shops.length === 1 ? shops[0] : setup.whatsapp.shopId && shops.includes(setup.whatsapp.shopId) ? setup.whatsapp.shopId : null);
    period ??= await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId: chosen, startedAt: at, lastMessageAt: at } });
    // The person named the branch, or a rule came since: the chat leaves the company list.
    if (!period.shopId && chosen) period = await this.place(tx, setup, period, personId, chosen, null);

    const saved = await tx.crmMessage.create({
      data: {
        companyId, conversationId: conversation.id, periodId: period.id, direction: 'IN', status: 'RECEIVED', externalId, at,
        kind: message.kind, body: message.body, mediaId: message.media?.id ?? null, mediaType: message.media?.mimeType ?? null, fileName: message.media?.fileName ?? null,
      },
    });

    const word = message.kind === 'text' || message.kind === 'button' ? parseConsentKeyword(message.body) : null;
    const quiet = word !== null || !message.content;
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
      await this.permissions.record(tx, { companyId, shopId: period.shopId, personId, actorId: null }, ON_WHATSAPP, {
        given: word === 'OPT_IN', basis: 'PERMISSION', text: word === 'OPT_IN' ? 'Wrote to start messages again' : 'Wrote to stop messages', source: 'WhatsApp', proof: message.body.slice(0, 200),
      });
    }
    if (!period.contactId) period = await this.contactFor(tx, setup, period, personId, arriving);
    const told = quiet || arriving.claimed || (await this.isStaff(tx, companyId, from)) ? false : await this.leadFor(tx, setup, period, personId, arriving);
    if (firstWaiting && !told && !arriving.claimed) await this.tell(tx, companyId, period.id, isNew || reopened);
    return { id: saved.id, askBranch: isNew && !period.shopId && setup.whatsapp.askBranch && shops.length > 1 && !quiet };
  }

  /** A chat without a shop gets one, with its lead, and whoever the shop's rule says. */
  async place(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, shopId: string, actorId: string | null): Promise<CrmPeriod> {
    const companyId = period.companyId;
    const from = period.contactId ? await tx.crmContact.findUnique({ where: { id: period.contactId } }) : null;
    const owner = await new Assigner(tx, companyId, setup).ownerFor({ shopId, city: from?.city ?? null, productGroup: null });
    const contact = from && (await findOrMakeContact(tx, { companyId, shopId, personId, ownerId: owner?.userId ?? null, shared: setup.shopSeesAll }, { name: from.name, phone: from.phone }));
    const placed = await tx.crmPeriod.update({ where: { id: period.id }, data: { shopId, contactId: contact?.id ?? null, ownerId: owner?.userId ?? null } });
    const lead = period.leadId ? await tx.crmLead.findFirst({ where: { id: period.leadId, shopId: null } }) : null;
    if (lead && contact) {
      const moved = await tx.crmLead.update({ where: { id: lead.id }, data: { shopId, contactId: contact.id, customerId: contact.customerId } });
      const shop = await tx.shop.findUniqueOrThrow({ where: { id: shopId }, select: { shopName: true } });
      await addEvent(tx, lead, 'SHOP', actorId, { data: { to: shop.shopName } });
      if (owner) await this.leads.giveIn(tx, setup, moved, owner.userId, actorId, owner.rule);
    }
    if (from && from.id !== contact?.id && (await tx.crmLead.count({ where: { contactId: from.id } })) === 0 && (await tx.crmPeriod.count({ where: { contactId: from.id } })) === 0) await tx.crmContact.delete({ where: { id: from.id } });
    return placed;
  }

  private async contactFor(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, { companyId, from, profileName }: Arriving): Promise<CrmPeriod> {
    const contact = await findOrMakeContact(tx, { companyId, shopId: period.shopId, personId, ownerId: period.ownerId, shared: setup.shopSeesAll }, { name: profileName?.trim().slice(0, 120) || from, phone: from });
    return tx.crmPeriod.update({ where: { id: period.id }, data: { contactId: contact.id } });
  }

  /** Links the open lead, or makes one for a new enquiry. True when its owner was told just now. */
  private async leadFor(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, arriving: Arriving): Promise<boolean> {
    const { companyId } = arriving;
    const known = await tx.crmLead.findMany({ where: { companyId, personId, shopId: period.shopId }, orderBy: { createdAt: 'desc' } });
    let lead = known.find((one) => one.id === period.leadId && open(one)) ?? known.find(open);
    if (lead) {
      if (period.leadId !== lead.id) await tx.crmPeriod.update({ where: { id: period.id }, data: { leadId: lead.id, contactId: lead.contactId, ownerId: period.ownerId ?? lead.ownerId } });
      // We wrote and they answered: now they are spoken to.
      if ((await tx.crmMessage.count({ where: { periodId: period.id, direction: 'OUT', status: { not: 'FAILED' } } })) > 0) {
        lead = await applyFact(tx, setup, lead, 'answered', null);
        await qualifyIfReady(tx, setup, lead, null);
      }
      return false;
    }
    // A closed lead stays closed (a person presses "Make it a lead"), and a customer is no lead.
    if (known.length > 0 || (await this.isCustomer(tx, companyId, arriving.from))) return false;
    return this.makeLead(tx, setup, period, personId, { sourceKey: 'whatsapp', need: arriving.message.body, at: arriving.at, actorId: null });
  }

  /** A new lead for a chat, given out by the shop's rule. True when somebody was told. */
  async makeLead(tx: Tx, setup: CrmSetup, period: CrmPeriod, personId: string, what: { sourceKey: string; need: string; at: Date; actorId: string | null }): Promise<boolean> {
    const companyId = period.companyId;
    const source = setup.sources.find((one) => one.key === what.sourceKey && one.active);
    if (!source) return false;
    const contact = await tx.crmContact.findUniqueOrThrow({ where: { id: period.contactId! } });
    const first = statusOf(setup, FACT_STATUS.created)!;
    const previous = await tx.crmLead.findFirst({ where: { companyId, personId, shopId: period.shopId, statusKind: { in: CLOSED } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const need = what.need.trim().slice(0, 500);
    const lead = await tx.crmLead.create({
      data: {
        companyId, shopId: period.shopId, personId, contactId: contact.id, customerId: contact.customerId, need, statusKey: first.key, statusKind: first.kind,
        sourceKey: source.key, latestSourceKey: source.key, enquiryAt: what.at, previousLeadId: previous?.id ?? null, createdById: what.actorId,
      },
    });
    await addEvent(tx, lead, 'CREATED', what.actorId, { toStatusKey: first.key, data: { source: source.name, need: need.slice(0, 200) } });
    const owner = period.ownerId ? { userId: period.ownerId, rule: undefined } : await new Assigner(tx, companyId, setup).ownerFor({ shopId: period.shopId, city: contact.city, productGroup: null });
    if (owner) await this.leads.giveIn(tx, setup, lead, owner.userId, what.actorId, owner.rule);
    await tx.crmPeriod.update({ where: { id: period.id }, data: { leadId: lead.id, ownerId: owner?.userId ?? null } });
    return Boolean(owner);
  }

  /** Staff write to their own number with bills and tests: never a lead. */
  private async isStaff(tx: Tx, companyId: string, from: string): Promise<boolean> {
    const last = { endsWith: phoneKey(from) };
    const [device, link, employee] = await Promise.all([
      tx.whatsAppDevice.count({ where: { companyId, phoneNumber: last } }),
      tx.userChannelLink.count({ where: { companyId, phoneNumber: last } }),
      tx.employee.count({ where: { companyId, phone: last } }),
    ]);
    return device + link + employee > 0;
  }

  private async isCustomer(tx: Tx, companyId: string, from: string): Promise<boolean> {
    const rows = await tx.$queryRaw<{ found: number }[]>`
      SELECT 1 AS found FROM customers c JOIN shops s ON s.id = c.shop_id
      WHERE s.company_id = ${companyId}::uuid AND c.customer_code <> 'WALK-IN' AND right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 10) = ${phoneKey(from)} LIMIT 1`;
    return rows.length > 0;
  }

  /** Who should know that somebody waits: the chat's owner, else the managers. */
  private async tell(tx: Tx, companyId: string, periodId: string, isNew: boolean): Promise<void> {
    const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId }, include: { contact: { select: { name: true } } } });
    const users = period.ownerId ? [period.ownerId] : isNew ? (await holders(tx, companyId, period.shopId, period.shopId ? 'crm_lead:manage' : 'crm_lead:company')).map((one) => one.id) : [];
    for (const userId of users.slice(0, 10)) {
      await this.outbox.emit(tx, { eventType: 'crm.chat-waiting', eventVersion: 1, aggregateType: 'crm_period', aggregateId: periodId, companyId, payload: { userId, periodId, name: period.contact?.name ?? 'Somebody' } });
    }
  }
}
