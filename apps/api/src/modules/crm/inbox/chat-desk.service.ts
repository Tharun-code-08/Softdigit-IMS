import { HttpException, Injectable } from '@nestjs/common';
import { CrmAiState, type CrmLead, type CrmPeriod, type Prisma } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { allowanceDayStart } from '../../agent-platform/ai/usage/india-time';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { addEvent, applyFact, lockLead, qualifyIfReady } from '../leads/lead-store';
import { cleanAnswers } from '../leads/answers';
import { BUILTIN_QUESTIONS, type CrmSetup } from '../setup/crm-setup.schema';
import { ArrivalService } from './arrival.service';
import { OVER, staffSince } from './chat-state';
import { filled } from './template-text';
import { personWith, pointsOf } from '../people/same-person';
import { TemplatesService } from './templates.service';

/** While a chat is being answered nobody else takes it; after a crash it comes up again. */
const HELD_MS = 10 * 60_000;
type Tx = Prisma.TransactionClient;
/** First messages of one company in a day. */
const FIRST_A_DAY = 50;
type Sent = 'SENT' | 'FAILED' | 'UNKNOWN' | 'USED' | 'OVERTAKEN';
type Sender = { phoneNumberId: string; accessToken: () => string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** An amount as a person or a model writes it: "40,000", "Rs 40000". Anything vaguer is left to staff. */
function amountOf(text: string): number | null {
  const bare = text.replace(/₹|\brs\.?|\binr\b|[,\s]/gi, '');
  return /^\d{1,12}(\.\d{1,2})?$/.test(bare) ? Number(bare) : null;
}

/** The AI's words as the field wants them, or null when they do not fit it. */
function fitting(setup: CrmSetup, key: string, value: string): string | number | boolean | null {
  const yesNo = setup.fields.find((one) => one.key === key)?.type === 'yes_no';
  try {
    return cleanAnswers(setup, { [key]: yesNo && /^(yes|no)$/i.test(value.trim()) ? value.trim().toLowerCase() === 'yes' : value })[key] ?? null;
  } catch {
    return null;
  }
}

/**
 * The chats the AI answers (#1093), as far as the CRM's own records go. What is said is decided elsewhere; here it
 * is written down, sent once, and passed on to a person.
 */
@Injectable()
export class ChatDeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly permissions: ContactPermissionService,
    private readonly arrivals: ArrivalService,
    private readonly templates: TemplatesService,
  ) {}

  /** Companies with a chat to look at. */
  async companies(now: Date): Promise<string[]> {
    const rows = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmPeriod.groupBy({ by: ['companyId'], where: { aiState: CrmAiState.ON, aiDueAt: { lte: now } } }));
    return rows.map((row) => row.companyId);
  }

  async due(companyId: string, now: Date, take: number): Promise<string[]> {
    const rows = await this.prisma.crmPeriod.findMany({ where: { companyId, aiState: CrmAiState.ON, aiDueAt: { lte: now } }, orderBy: { aiDueAt: 'asc' }, take, select: { id: true } });
    return rows.map((row) => row.id);
  }

  /** The chat for this turn alone, or null when somebody else has it. */
  async claim(id: string, now: Date): Promise<Date | null> {
    const held = new Date(now.getTime() + HELD_MS);
    const mine = await this.prisma.crmPeriod.updateMany({ where: { id, aiState: CrmAiState.ON, aiDueAt: { lte: now } }, data: { aiDueAt: held } });
    return mine.count === 0 ? null : held;
  }

  open(id: string) {
    return this.prisma.crmPeriod.findUnique({
      where: { id },
      include: { conversation: true, lead: true, shop: { select: { shopName: true } }, messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
  }

  staffActed(period: CrmPeriod): Promise<boolean> {
    return staffSince(this.prisma, period, period.aiSince ?? period.startedAt);
  }

  /** Whether this person said that they want no more messages. */
  async stopped(period: CrmPeriod & { conversation: { personId: string; lastInboundAt: Date | null } }): Promise<boolean> {
    const [answer] = await this.permissions.mayContact(period.companyId, period.shopId, period.conversation.personId, [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }], period.conversation.lastInboundAt);
    return answer.state === 'NO';
  }

  /** The company's own number the chat came in on, or null when it is not connected any more. */
  async account(period: { companyId: string; conversation: { channel: string; account: string } }) {
    if (period.conversation.channel !== 'WHATSAPP') return null;
    const account = await this.business.senderAccount(period.conversation.account);
    return account && account.ownerCompanyId === period.companyId ? account : null;
  }

  async off(id: string): Promise<void> {
    await this.prisma.crmPeriod.updateMany({ where: { id, aiState: CrmAiState.ON }, data: { aiState: CrmAiState.OFF, aiDueAt: null } });
  }

  /** Look again at `until`, unless a message came in meanwhile and set an earlier time. */
  async wait(id: string, held: Date, until: Date, asked = false): Promise<void> {
    await this.prisma.crmPeriod.updateMany({ where: { id, aiDueAt: held }, data: { aiDueAt: until } });
    if (asked) await this.prisma.crmPeriod.update({ where: { id }, data: { aiAsked: { increment: 1 } } });
  }

  /**
   * One message of the AI, once per message of the person, and only when nothing happened since it was written:
   * no newer message, no staff, the chat still this shop's and open. A send that got no answer is never tried again.
   * `USED`: this was tried before and did not go.
   */
  private async send(periodId: string, message: { kind: 'text' | 'template'; body: string }, post: () => Promise<string | null>, answering?: { id: string; createdAt: Date }): Promise<Sent> {
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
      const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
      if (period.aiState !== CrmAiState.ON || period.endedAt || period.state === 'RESOLVED' || (await staffSince(tx, period, period.aiSince ?? period.startedAt))) return 'OVERTAKEN' as const;
      if (answering && (await tx.crmMessage.count({ where: { periodId, direction: 'IN', createdAt: { gt: answering.createdAt } } })) > 0) return 'OVERTAKEN' as const;
      // Giving the chat back to the AI is a new try; without that there is only one.
      const clientKey = `ai:${answering?.id ?? periodId}:${period.aiSince?.getTime() ?? 0}`;
      if ((await tx.crmMessage.count({ where: { companyId: period.companyId, clientKey } })) > 0) return 'USED' as const;
      return tx.crmMessage.create({ data: { companyId: period.companyId, conversationId: period.conversationId, periodId, direction: 'OUT', status: 'SENDING', clientKey, ...message, byAi: true, at: new Date() } });
    });
    if (typeof created === 'string') return created;
    let result: { status: 'SENT' | 'FAILED' | 'UNKNOWN'; externalId?: string | null; error?: string };
    try {
      result = { status: 'SENT', externalId: await post() };
    } catch (error) {
      // No answer is not a refusal: the message may be on its way.
      const refused = (error instanceof MetaGraphError && error.status < 500) || (error instanceof HttpException && error.getStatus() < 500);
      result = refused ? { status: 'FAILED', error: (error as Error).message.slice(0, 300) } : { status: 'UNKNOWN', error: 'WhatsApp did not answer: it may or may not have gone' };
    }
    await this.prisma.crmMessage.update({ where: { id: created.id }, data: result });
    return result.status;
  }

  sendText(periodId: string, account: Sender, to: string, text: string, answering: { id: string; createdAt: Date }): Promise<Sent> {
    // Read before anything is written down: a token that cannot be read sends nothing.
    const token = account.accessToken();
    return this.send(periodId, { kind: 'text', body: text }, () => this.graph.sendText(account.phoneNumberId, token, to.replace(/\D/g, ''), text), answering);
  }

  /**
   * The first message to somebody who ticked for it on a form: the approved message chosen in the setup, and only
   * with a permission on record. An enquiry alone is not enough (B3).
   */
  async sendFirst(setup: CrmSetup, chat: CrmPeriod & { conversation: { personId: string; address: string; channel: string; account: string } }, now: Date): Promise<Sent | 'NOT_ALLOWED'> {
    const template = setup.ai.firstTemplate ? await this.prisma.crmWaTemplate.findFirst({ where: { id: setup.ai.firstTemplate, companyId: chat.companyId } }) : null;
    const account = await this.account(chat);
    if (!template || template.status !== 'APPROVED' || template.variables.length > 0 || !account || account.businessAccountId !== template.wabaId) return 'FAILED';
    const [answering, service, offers] = await this.permissions.mayContact(chat.companyId, chat.shopId, chat.conversation.personId, [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }, { channel: 'WHATSAPP', purpose: 'SERVICE' }, { channel: 'WHATSAPP', purpose: 'PROMOTION' }], null, now);
    const fresh = await this.templates.asOfNow(template, account.accessToken());
    if (fresh.status !== 'APPROVED') return 'FAILED';
    // Anything Meta does not call a service message is treated as an offer.
    if (answering.state === 'NO' || (fresh.category === 'UTILITY' ? service : offers).state !== 'YES') return 'NOT_ALLOWED';
    // A form anybody can fill in must not turn into messages without end.
    const today = await this.prisma.crmMessage.count({ where: { companyId: chat.companyId, byAi: true, kind: 'template', createdAt: { gte: allowanceDayStart(now) } } });
    if (today >= FIRST_A_DAY) return 'FAILED';
    const token = account.accessToken();
    return this.send(chat.id, { kind: 'template', body: fresh.body }, () => this.graph.sendTemplate(account.phoneNumberId, token, chat.conversation.address.replace(/\D/g, ''), fresh.name, fresh.language, []));
  }

  /**
   * An approved message an automation sends to a lead. Nobody presses anything, so it goes only with a permission on
   * record for what the message is. `clientKey` names the step: it is written once and posted once.
   * `UNKNOWN`: WhatsApp gave no answer, or an earlier try stopped half way.
   */
  async sendForAutomation(setup: CrmSetup, lead: CrmLead, templateId: string, clientKey: string, greeting: boolean, now: Date): Promise<{ status: 'SENT' | 'SKIPPED' | 'FAILED' | 'UNKNOWN'; note: string }> {
    const skipped = (note: string) => ({ status: 'SKIPPED' as const, note });
    const companyId = lead.companyId;
    if (!setup.features.inbox) return skipped('The WhatsApp inbox is switched off');
    if (!lead.shopId) return skipped('The lead has no shop yet');
    const account = await this.business.ownSender(companyId);
    if (!account) return skipped('No WhatsApp number is connected');
    const template = await this.prisma.crmWaTemplate.findFirst({ where: { id: templateId, companyId } });
    if (!template || template.status !== 'APPROVED' || template.variables.length > 0 || account.businessAccountId !== template.wabaId) return skipped('The message is not approved for this number any more');

    const open = await this.prisma.crmPeriod.findFirst({ where: { companyId, leadId: lead.id, endedAt: null, conversation: { channel: 'WHATSAPP', account: account.phoneNumberId } }, include: { conversation: true }, orderBy: { lastMessageAt: 'desc' } });
    const contact = open ? null : await this.prisma.crmContact.findUnique({ where: { id: lead.contactId }, select: { phone: true } });
    const address = open?.conversation.address ?? pointsOf({ phone: contact?.phone })[0]?.value;
    if (!address) return skipped('The lead has no mobile number');

    // Asked for whoever has the number now, so that no correction of a lead takes a stop away.
    const personId = (await personWith(this.prisma, companyId, [{ kind: 'PHONE', value: address }])) ?? lead.personId;
    const [answering, service, offers] = await this.permissions.mayContact(companyId, lead.shopId, personId, [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }, { channel: 'WHATSAPP', purpose: 'SERVICE' }, { channel: 'WHATSAPP', purpose: 'PROMOTION' }], open?.conversation.lastInboundAt ?? null, now);
    const fresh = await this.templates.asOfNow(template, account.accessToken());
    if (fresh.status !== 'APPROVED') return skipped('WhatsApp has not approved this message');
    if (answering.state === 'NO') return skipped('This person asked for no more messages');
    // Anything Meta does not call a service message is treated as an offer.
    if ((fresh.category === 'UTILITY' ? service : offers).state !== 'YES') return skipped(`No permission for ${fresh.category === 'UTILITY' ? 'service messages' : 'offers'} on record`);

    const token = account.accessToken();
    const body = filled(fresh.body, []);
    const made = await this.prisma.$transaction(async (tx) => {
      // One chat per number: it is made, or found, under a lock of the number.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crm-chat:${companyId}:${address}`}, 0))`;
      const before = await tx.crmMessage.findFirst({ where: { companyId, clientKey } });
      if (before) return { before };
      const where = { companyId_channel_account_address: { companyId, channel: 'WHATSAPP' as const, account: account.phoneNumberId, address } };
      const conversation = (await tx.crmConversation.findUnique({ where })) ?? (await tx.crmConversation.create({ data: { companyId, channel: 'WHATSAPP', account: account.phoneNumberId, address, personId } }));
      let period = await tx.crmPeriod.findFirst({ where: { conversationId: conversation.id, endedAt: null } });
      // The number is in a chat of another enquiry or shop: its history is not this lead's.
      if (period && (period.leadId !== lead.id || (period.shopId && period.shopId !== lead.shopId))) return { skip: 'This number is in a chat that is not about this lead' };
      if (period?.aiState === CrmAiState.ON) return { skip: 'The AI is talking with them' };
      period ??= await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId: lead.shopId, leadId: lead.id, contactId: lead.contactId, ownerId: lead.ownerId, startedAt: now, lastMessageAt: now } });
      // Somebody who was written to already is not greeted a second time.
      if (greeting && (await tx.crmMessage.count({ where: { conversationId: conversation.id, direction: 'OUT', status: { not: 'FAILED' } } })) > 0) return { skip: 'They have been written to already' };
      const message = await tx.crmMessage.create({ data: { companyId, conversationId: conversation.id, periodId: period.id, direction: 'OUT', status: 'SENDING', clientKey, kind: 'template', body, at: now } });
      return { message, periodId: period.id };
    });
    if (made.skip !== undefined) return skipped(made.skip);
    if (made.before) {
      if (made.before.status === 'FAILED') return { status: 'FAILED', note: made.before.error ?? 'WhatsApp refused it' };
      return made.before.status === 'SENDING' || made.before.status === 'UNKNOWN' ? { status: 'UNKNOWN', note: 'It may or may not have gone' } : { status: 'SENT', note: body };
    }

    let result: { status: 'SENT' | 'FAILED' | 'UNKNOWN'; externalId?: string | null; error?: string };
    try {
      result = { status: 'SENT', externalId: await this.graph.sendTemplate(account.phoneNumberId, token, address.replace(/\D/g, ''), fresh.name, fresh.language, []) };
    } catch (error) {
      // No answer is not a refusal: the message may be on its way.
      const refused = (error instanceof MetaGraphError && error.status < 500) || (error instanceof HttpException && error.getStatus() < 500);
      result = refused ? { status: 'FAILED', error: (error as Error).message.slice(0, 300) } : { status: 'UNKNOWN', error: 'WhatsApp did not answer: it may or may not have gone' };
    }
    await this.prisma.crmMessage.update({ where: { id: made.message.id }, data: result });
    if (result.status !== 'FAILED') await this.answered(setup, made.periodId, lead.id);
    return { status: result.status, note: result.error ?? body };
  }

  /** A new lead from a form with its tick: a chat is opened for the first message. Nothing is sent from here. */
  async openForForm(tx: Tx, setup: CrmSetup, leadId: string, point: string, ticked: string[], now = new Date()): Promise<void> {
    if (!setup.features.aiChat || !setup.features.inbox || !setup.ai.firstTemplate) return;
    const lead = await tx.crmLead.findUniqueOrThrow({ where: { id: leadId } });
    const template = await tx.crmWaTemplate.findFirst({ where: { id: setup.ai.firstTemplate, companyId: lead.companyId } });
    const account = await this.business.ownSender(lead.companyId);
    if (!template || !account || account.businessAccountId !== template.wabaId) return;
    // What they ticked must be what the message is: anything Meta does not call a service message is an offer.
    if (!ticked.includes(template.category === 'UTILITY' ? 'SERVICE' : 'PROMOTION')) return;
    const where = { companyId_channel_account_address: { companyId: lead.companyId, channel: 'WHATSAPP' as const, account: account.phoneNumberId, address: point } };
    // Somebody who has a chat already is answered in it, by staff.
    if (await tx.crmConversation.findUnique({ where })) return;
    const conversation = await tx.crmConversation.create({ data: { companyId: lead.companyId, channel: 'WHATSAPP', account: account.phoneNumberId, address: point, personId: lead.personId } });
    await tx.crmPeriod.create({ data: { companyId: lead.companyId, conversationId: conversation.id, shopId: lead.shopId, leadId, contactId: lead.contactId, ownerId: lead.ownerId, startedAt: now, lastMessageAt: now, aiState: CrmAiState.ON, aiSince: now, aiDueAt: now } });
  }

  /** What follows a message that went: nobody waits for the first answer any more, and the lead was tried. */
  async answered(setup: CrmSetup, periodId: string, leadId: string): Promise<void> {
    await this.prisma.crmPeriod.update({ where: { id: periodId }, data: { waitingSince: null, lastMessageAt: new Date() } });
    await this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, leadId);
      if (lead && !OVER.includes(lead.statusKind)) await applyFact(tx, setup, lead, 'tried', null);
    });
  }

  /**
   * Writes what the person said into the lead's empty places, and names the questions it filled. It is a change like
   * any other: staff can take it out again, and it is not filled in a second time.
   */
  async fill(setup: CrmSetup, periodId: string, leadId: string, answers: Record<string, string>): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, leadId);
      if (!lead || OVER.includes(lead.statusKind)) return [];
      const data: Prisma.CrmLeadUncheckedUpdateInput = {};
      const own = { ...(lead.answers as Record<string, unknown>) };
      const filled: string[] = [];
      for (const [key, value] of Object.entries(answers)) {
        if (key === 'need') {
          if (lead.need.trim()) continue;
          data.need = value;
        } else if (key === 'budget') {
          const amount = amountOf(value);
          if (lead.budget !== null || amount === null) continue;
          data.budget = amount;
        } else if (key === 'needed_by') {
          if (lead.neededBy || !DAY.test(value) || Number.isNaN(Date.parse(value))) continue;
          data.neededBy = new Date(value);
        } else {
          if ((BUILTIN_QUESTIONS as readonly string[]).includes(key) || !setup.questions.some((one) => one.key === key) || (own[key] !== undefined && own[key] !== null && own[key] !== '')) continue;
          // A field with a type may answer the question: what does not fit the type is not written.
          const typed = fitting(setup, key, value);
          if (typed === null) continue;
          own[key] = typed;
          data.answers = own as Prisma.InputJsonValue;
        }
        filled.push(key);
      }
      if (filled.length === 0) return [];
      const changed = await tx.crmLead.update({ where: { id: leadId }, data });
      const theirs = changed.answers as Record<string, string | number | boolean>;
      const asked = filled.filter((key) => !(BUILTIN_QUESTIONS as readonly string[]).includes(key));
      const wrote = {
        ...(filled.includes('need') ? { need: changed.need } : {}),
        ...(filled.includes('budget') ? { budget: changed.budget!.toString() } : {}),
        ...(filled.includes('needed_by') ? { neededBy: changed.neededBy!.toISOString().slice(0, 10) } : {}),
        ...(asked.length > 0 ? { answers: Object.fromEntries(asked.map((key) => [key, theirs[key]!])) } : {}),
      };
      await addEvent(tx, lead, 'CHANGED', null, { data: { fields: filled.map((key) => (key === 'needed_by' ? 'neededBy' : key)).join(', '), ai: true, undo: { filled: wrote } } });
      await tx.crmPeriod.update({ where: { id: periodId }, data: { aiFilled: { push: filled } } });
      await qualifyIfReady(tx, setup, changed, null);
      return filled;
    });
  }

  /** A person goes on: the chat waits again, and whoever holds it is told. */
  async handOver(periodId: string, note: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_periods WHERE id = ${periodId}::uuid FOR UPDATE`;
      const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
      if (period.aiState !== CrmAiState.ON) return;
      await tx.crmPeriod.update({ where: { id: periodId }, data: { aiState: CrmAiState.HANDED, aiNote: note.slice(0, 1000), aiDueAt: null, waitingSince: period.waitingSince ?? new Date() } });
      await this.arrivals.tell(tx, period.companyId, periodId, true);
    });
  }
}
