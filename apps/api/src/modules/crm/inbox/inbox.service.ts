import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CrmStatusKind, Prisma, type CrmChannel, type CrmInboxChannel, type CrmMessage } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { classifyFile, safeFileName } from '../../../common/record-comments/file-rules';
import { SuppressedRecipientError } from '../../../common/mail/mail-failure';
import { ClamavScannerService } from '../../../common/scanning/clamav-scanner.service';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { assertCrmShop, managesShop, unownedPeriod, visibleLeads, visiblePeriods, type CrmScope } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { Assigner, assignees } from '../leads/lead-assignment';
import { applyFact, lockLead } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import { findOrMakeContact, lockPerson, personWith } from '../people/same-person';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { ArrivalService } from './arrival.service';
import { MAIL_FILE } from './email-capture.service';
import { TemplatesService } from './templates.service';
import { EmailSendService } from './email-send.service';
import type { HandOverDto, InboxListDto, QuickReplyDto, SendFileDto, SendTemplateDto, SendTextDto } from './inbox.dto';
import { filled } from './template-text';
import { WaCaptureService } from './wa-capture.service';
import { windowEnds, windowOpen } from './wa-payload';
import { assertFeature } from '../setup/crm-features';
import { visitorStopped } from '../site-chat/visitor-chat';

const ROW = {
  contact: { select: { id: true, name: true, phone: true, customerId: true } },
  owner: { select: { id: true, name: true, email: true } },
  shop: { select: { id: true, shopName: true } },
  lead: { select: { id: true, statusKey: true, statusKind: true, need: true, sourceKey: true, nextFollowUpAt: true } },
  conversation: { select: { id: true, address: true, profileName: true, lastInboundAt: true, personId: true, account: true, channel: true } },
} satisfies Prisma.CrmPeriodInclude;
type Row = Prisma.CrmPeriodGetPayload<{ include: typeof ROW }>;

const PAGE = 30;
const SENT_AS_IMAGE = new Set(['image/jpeg', 'image/png']);
const BY_ENDING: Record<string, string> = {
  txt: 'text/plain',
  csv: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
/** What a lead made from a chat of this channel came from. */
const SOURCE: Record<CrmInboxChannel, string> = { WHATSAPP: 'whatsapp', EMAIL: 'email', WEBSITE: 'website' };
/** Which permission counts for an answer. Who wrote on the website can be phoned; what is said there needs no other yes. */
const asked = (channel: CrmInboxChannel): CrmChannel => (channel === 'WEBSITE' ? 'PHONE' : channel);
const notFound = () => new NotFoundException('Chat not found');
const person = (one: { id: string; name: string | null; email: string } | null) => one && { id: one.id, name: one.name ?? one.email };

function rowJson(row: Row, last?: CrmMessage) {
  return {
    id: row.id,
    name: row.contact?.name ?? row.conversation.profileName ?? row.conversation.address,
    // A website chat has no address that says anything.
    phone: row.conversation.channel === 'WEBSITE' ? (row.contact?.phone ?? '') : row.conversation.address,
    channel: row.conversation.channel,
    state: row.state,
    labels: row.labels,
    owner: person(row.owner),
    shop: row.shop && { id: row.shop.id, name: row.shop.shopName },
    waitingSince: row.waitingSince,
    lastMessageAt: row.lastMessageAt,
    handedOver: row.endedAt !== null,
    lead: row.lead,
    isCustomer: Boolean(row.contact?.customerId),
    last: last ? { direction: last.direction, kind: last.kind, body: last.body.slice(0, 120) } : null,
  };
}

function messageJson(message: CrmMessage & { sentBy?: string | null }) {
  return {
    id: message.id,
    direction: message.direction,
    kind: message.kind,
    body: message.body,
    status: message.status,
    error: message.error,
    at: message.at,
    by: message.sentBy ?? null,
    /** Written by the AI. */
    byAi: message.byAi,
    file: message.mediaId || message.storageKey ? { name: message.fileName, type: message.mediaType, size: message.sizeBytes } : null,
  };
}

/** The team inbox (#1092). Which chats a person reaches is decided in `access/crm-access.ts`. */
/** A mail server that answered with a refusal: nothing went. No answer at all is another matter. */
const mailRefused = (error: unknown): boolean => {
  const { responseCode, code, message } = (error ?? {}) as { responseCode?: number; code?: unknown; message?: string };
  return (responseCode ?? 0) >= 400 || code === 'EAUTH' || code === 'EENVELOPE' || /rejected recipient/i.test(message ?? '');
};

/** The newest message; of those that came at the same instant (a mail and its files), the one with words. */
const preview = <T extends { at: Date; body: string }>(newest: T[]): T | undefined => newest.find((one) => one.body && one.at.getTime() === newest[0].at.getTime()) ?? newest[0];

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly arrivals: ArrivalService,
    private readonly capture: WaCaptureService,
    private readonly permissions: ContactPermissionService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly storage: AttachmentStorage,
    private readonly scanner: ClamavScannerService,
    private readonly email: EmailSendService,
    private readonly templates: TemplatesService,
  ) {}

  /** As for comments: what customers and staff say to each other is not for another system, nor for support. */
  private async open(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('The inbox is not for API keys or support access');
    return this.leads.open(user);
  }

  /** The chats as this person may see them: a lead they may not see is left out of its chat. */
  private async withOwnLeads<T extends Row>(scope: CrmScope, rows: T[]): Promise<T[]> {
    const ids = rows.flatMap((row) => row.leadId ?? []);
    const seen = new Set((await this.prisma.crmLead.findMany({ where: { AND: [visibleLeads(scope), { id: { in: ids } }] }, select: { id: true } })).map((one) => one.id));
    return rows.map((row) => (row.leadId && !seen.has(row.leadId) ? { ...row, leadId: null, lead: null } : row));
  }

  private async visible(user: RequestUser, id: string): Promise<{ scope: CrmScope; setup: CrmSetup; row: Row; hidden: ReadonlySet<string> }> {
    const { scope, setup, hidden } = await this.open(user);
    const row = await this.prisma.crmPeriod.findFirst({ where: { AND: [visiblePeriods(scope), { id }] }, include: ROW });
    if (!row) throw notFound();
    return { scope, setup, hidden, row: (await this.withOwnLeads(scope, [row]))[0] };
  }

  /** A chat that is still this shop's: nothing is added to one that was handed over. */
  private async current(user: RequestUser, id: string) {
    const found = await this.visible(user, id);
    if (found.row.endedAt) throw new ConflictException({ code: 'HANDED_OVER', message: 'This chat was handed to another shop' });
    return found;
  }

  private filter(scope: CrmScope, query: InboxListDto): Prisma.CrmPeriodWhereInput {
    const and: Prisma.CrmPeriodWhereInput[] = [visiblePeriods(scope), { endedAt: null }];
    if (query.view === 'mine') and.push({ ownerId: scope.userId });
    if (query.view === 'unassigned') and.push(unownedPeriod(scope.companyId));
    if (query.state) and.push({ state: query.state });
    if (query.label) and.push({ labels: { has: query.label } });
    if (query.shopId) and.push({ shopId: query.shopId });
    if (query.q) {
      const has = { contains: query.q, mode: 'insensitive' as const };
      const digits = query.q.replace(/\D/g, '');
      // Only the words of parts this person may see: a search does not tell what was said before a handover.
      and.push({ OR: [{ contact: { name: has } }, { conversation: { profileName: has } }, ...(digits.length >= 5 ? [{ conversation: { address: { contains: digits } } }] : []), { messages: { some: { body: has } } }] });
    }
    return { AND: and };
  }

  async list(user: RequestUser, query: InboxListDto) {
    const { scope } = await this.open(user);
    const [page, limit] = [query.page ?? 1, query.limit ?? PAGE];
    const where = this.filter(scope, query);
    const [rows, total] = await Promise.all([
      this.prisma.crmPeriod.findMany({ where, include: { ...ROW, messages: { orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: 11 } }, orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      this.prisma.crmPeriod.count({ where }),
    ]);
    return { items: (await this.withOwnLeads(scope, rows)).map((row) => rowJson(row, preview(row.messages))), total, page, limit };
  }

  /**
   * The counts beside the filters, and how many messages went out this month, because Meta charges for them. `messagesThisMonth` has the
   * incoming ones and the notes too: it tells that there is something new in the list, as another message in a chat that waits already changes nothing else here.
   */
  async summary(user: RequestUser) {
    const { scope } = await this.open(user);
    const open = { AND: [visiblePeriods(scope), { endedAt: null, state: { not: 'RESOLVED' as const } }] };
    const zone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const month = startOfDayIn(`${toDateOnly(calendarDateIn(new Date(), zone)).toISOString().slice(0, 7)}-01`, zone);
    const said = { companyId: scope.companyId, at: { gte: month }, period: visiblePeriods(scope) };
    const [mine, unassigned, waiting, sent, messages] = await Promise.all([
      this.prisma.crmPeriod.count({ where: { AND: [open, { ownerId: scope.userId }] } }),
      this.prisma.crmPeriod.count({ where: { AND: [open, unownedPeriod(scope.companyId)] } }),
      this.prisma.crmPeriod.count({ where: { AND: [open, { waitingSince: { not: null } }] } }),
      this.prisma.crmMessage.count({ where: { ...said, direction: 'OUT', status: { not: 'FAILED' } } }),
      this.prisma.crmMessage.count({ where: said }),
    ]);
    return { mine, unassigned, waiting, sentThisMonth: sent, messagesThisMonth: messages };
  }

  /** A chat's words as this person may read them, oldest first, for the AI's help beside the chat. */
  async words(user: RequestUser, id: string, messageId?: string) {
    const { scope, setup, row } = await this.visible(user, id);
    const [messages, shop] = await Promise.all([
      this.prisma.crmMessage.findMany({ where: { companyId: scope.companyId, direction: { not: 'NOTE' }, status: { not: 'FAILED' }, ...this.shown(row) }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: 60, select: { id: true, direction: true, body: true } }),
      row.shopId ? this.prisma.shop.findUnique({ where: { id: row.shopId }, select: { shopName: true } }) : null,
    ]);
    // The one to translate may be older than these.
    const picked = messageId ? await this.prisma.crmMessage.findFirst({ where: { companyId: scope.companyId, id: messageId, direction: { not: 'NOTE' }, ...this.shown(row) }, select: { body: true } }) : null;
    return { picked, setup, companyId: scope.companyId, shopId: row.shopId, ended: row.endedAt !== null, shopName: shop?.shopName ?? '', messages: messages.reverse() };
  }

  /** The messages of this part, and of the parts before it when a manager shared them. */
  private shown(row: Row): Prisma.CrmMessageWhereInput {
    if (!row.sharesEarlier) return { periodId: row.id };
    return { conversationId: row.conversationId, period: { startedAt: { lte: row.startedAt } } };
  }

  async get(user: RequestUser, id: string) {
    const { scope, setup, row, hidden } = await this.visible(user, id);
    const companyId = scope.companyId;
    const { channel } = row.conversation;
    const website = channel === 'WEBSITE';
    const [messages, earlier, permissions, left] = await Promise.all([
      this.prisma.crmMessage.findMany({ where: { companyId, ...this.shown(row) }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: 200 }),
      this.prisma.crmPeriod.findMany({ where: { companyId, conversationId: row.conversationId, startedAt: { lt: row.startedAt } }, select: { shopId: true } }),
      this.permissions.mayContact(companyId, row.shopId, row.conversation.personId, [{ channel: asked(channel), purpose: 'ENQUIRY' }, { channel: asked(channel), purpose: 'PROMOTION' }], row.conversation.lastInboundAt),
      website ? visitorStopped(this.prisma, row.conversationId) : false,
    ]);
    const authors = new Map((await this.prisma.user.findMany({ where: { id: { in: messages.flatMap((one) => one.sentById ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    // Order totals are the sales pages': whoever may not open those does not see them here.
    const orders = row.contact?.customerId && row.shopId && holdsPermission(user.permissions, 'shop:read')
      ? await this.prisma.salesOrderHeader.findMany({ where: { customerId: row.contact.customerId, shopId: row.shopId }, orderBy: { orderDate: 'desc' }, take: 3, select: { id: true, soNumber: true, orderDate: true, status: true, totalValue: true } })
      : [];
    const stopped = website ? left : permissions[0].state === 'NO';
    return {
      ...rowJson(row),
      messages: messages.reverse().map((one) => messageJson({ ...one, sentBy: one.sentById ? (authors.get(one.sentById) ?? null) : null })),
      permissions,
      // Not after a handover: it would tell when the person last wrote to the other shop.
      windowEndsAt: row.endedAt || channel !== 'WHATSAPP' ? null : windowEnds(row.conversation.lastInboundAt),
      /** Why a free message cannot go now, or null. */
      // Mail and the website have no 24 hours: that is a rule of WhatsApp.
      blocked: row.endedAt ? 'HANDED_OVER' : stopped ? 'STOPPED' : channel !== 'WHATSAPP' || windowOpen(row.conversation.lastInboundAt) ? null : 'WINDOW_OVER',
      manages: managesShop(scope, row.shopId),
      earlier: earlier.length === 0 ? null : { shared: row.sharesEarlier, mayShare: scope.company || earlier.every((one) => managesShop(scope, one.shopId)) },
      orders: orders.map((one) => ({ ...one, totalValue: one.totalValue?.toString() ?? null })),
      // The note repeats the lead's answers: not for somebody who may not see the lead.
      ai: row.aiState ? { state: row.aiState, note: row.leadId && hidden.size === 0 ? row.aiNote : null } : null,
      statusName: row.lead ? (setup.statuses.find((one) => one.key === row.lead!.statusKey)?.name ?? row.lead.statusKey) : null,
    };
  }

  /** Asked for whoever has the number now, so that no correction of a lead takes a stop away. */
  private async may(scope: CrmScope, row: Row, purposes: ('ENQUIRY' | 'PROMOTION' | 'SERVICE')[]) {
    const { channel, address } = row.conversation;
    const personId = (await personWith(this.prisma, scope.companyId, [{ kind: channel === 'EMAIL' ? 'EMAIL' : 'PHONE', value: address }])) ?? row.conversation.personId;
    return this.permissions.mayContact(scope.companyId, row.shopId, personId, purposes.map((purpose) => ({ channel: asked(channel), purpose })), row.conversation.lastInboundAt);
  }

  private async account(scope: CrmScope, row: Row) {
    const account = await this.business.senderAccount(row.conversation.account);
    if (!account || account.ownerCompanyId !== scope.companyId) throw new ConflictException({ code: 'NOT_CONNECTED', message: 'This WhatsApp number is not connected any more' });
    return account;
  }

  /** Before anything free goes out: the chat is this shop's, the number is ours, no stop, within 24 hours. */
  private async sending(user: RequestUser, id: string) {
    const found = await this.current(user, id);
    const { scope, row } = found;
    if (row.conversation.channel === 'WEBSITE') {
      if (await visitorStopped(this.prisma, row.conversationId)) throw new ConflictException({ code: 'STOPPED', message: 'This person asked for no more messages' });
      return { ...found, account: null };
    }
    if (row.conversation.channel === 'EMAIL') {
      const [mail] = await this.may(scope, row, ['ENQUIRY']);
      if (mail.state === 'NO') throw new ConflictException({ code: 'STOPPED', message: 'This person asked for no more messages' });
      return { ...found, account: null };
    }
    if (!windowOpen(row.conversation.lastInboundAt)) throw new ConflictException({ code: 'WINDOW_OVER', message: 'The 24 hours are over. Only an approved message can go now' });
    const [allowed] = await this.may(scope, row, ['ENQUIRY']);
    if (allowed.state === 'NO') throw new ConflictException({ code: 'STOPPED', message: 'This person asked for no more messages' });
    return { ...found, account: await this.account(scope, row) };
  }

  /** Writes the message down, sends it once, and notes what came of it. */
  private async deliver(user: RequestUser, row: Row, setup: CrmSetup, data: { key: string; kind: string; body: string; mediaType?: string; fileName?: string }, send: () => Promise<string | null>): Promise<CrmMessage> {
    const companyId = row.companyId;
    const before = await this.prisma.crmMessage.findFirst({ where: { companyId, clientKey: data.key } });
    if (before) return before;
    let message: CrmMessage;
    try {
      message = await this.prisma.crmMessage.create({ data: { companyId, conversationId: row.conversationId, periodId: row.id, direction: 'OUT', status: 'SENDING', clientKey: data.key, kind: data.kind, body: data.body, mediaType: data.mediaType ?? null, fileName: data.fileName ?? null, sentById: user.id, at: new Date() } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      return this.prisma.crmMessage.findFirstOrThrow({ where: { companyId, clientKey: data.key } });
    }
    let result: { status: 'SENT' | 'FAILED' | 'UNKNOWN'; externalId?: string | null; error?: string };
    try {
      result = { status: 'SENT', externalId: await send() };
    } catch (error) {
      // No answer is not a refusal: the message may be on its way.
      const refused = (error instanceof MetaGraphError && error.status < 500) || (error instanceof HttpException && error.getStatus() < 500) || error instanceof SuppressedRecipientError || mailRefused(error);
      const server = row.conversation.channel === 'EMAIL' ? 'The mail server' : 'WhatsApp';
      result = refused ? { status: 'FAILED', error: (error as Error).message.slice(0, 300) } : { status: 'UNKNOWN', error: `${server} did not answer: it may or may not have gone` };
    }
    message = await this.prisma.crmMessage.update({ where: { id: message.id }, data: result });
    if (result.status !== 'FAILED') await this.answered(user, row, setup);
    return message;
  }

  /** We wrote: nobody waits, the chat has an owner, and the lead was tried. */
  private async answered(user: RequestUser, row: Row, setup: CrmSetup): Promise<void> {
    const mine = !row.ownerId && row.shopId && (await assignees(this.prisma, row.companyId, row.shopId)).some((one) => one.id === user.id);
    // Staff answered: the AI is quiet from here on.
    const quiet = row.aiState === 'ON' || row.aiState === 'HANDED' ? { aiState: 'OFF' as const, aiDueAt: null } : {};
    await this.prisma.crmPeriod.update({ where: { id: row.id }, data: { waitingSince: null, lastMessageAt: new Date(), ...quiet, ...(mine ? { ownerId: user.id } : {}) } });
    if (!row.leadId) return;
    await this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, row.leadId!);
      if (lead && lead.statusKind !== CrmStatusKind.CLOSED && lead.statusKind !== CrmStatusKind.CONVERTED) await applyFact(tx, setup, lead, 'tried', user.id);
    });
  }

  /** A mail that staff start: the caller has found the chat and asked whether it may go. */
  async sendOwn(user: RequestUser, setup: CrmSetup, periodId: string, { key, body }: { key: string; body: string }, post: () => Promise<string | null>) {
    const row = await this.prisma.crmPeriod.findUniqueOrThrow({ where: { id: periodId }, include: ROW });
    return messageJson(await this.deliver(user, row, setup, { key, kind: 'email', body }, post));
  }

  async send(user: RequestUser, id: string, { text, key }: SendTextDto) {
    const { setup, row, account } = await this.sending(user, id);
    const to = row.conversation.address;
    const website = row.conversation.channel === 'WEBSITE';
    const post = account
      ? () => this.graph.sendText(account.phoneNumberId, account.accessToken(), to.replace(/\D/g, ''), text)
      // The page of the visitor asks for it: being written down is being sent.
      : website ? async () => null : () => this.email.reply({ companyId: row.companyId, to, text });
    return messageJson(await this.deliver(user, row, setup, { key, kind: account || website ? 'text' : 'email', body: text }, post));
  }

  async sendFile(user: RequestUser, id: string, { key, caption }: SendFileDto, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException({ code: 'NO_FILE', message: 'Choose a file to send.' });
    if (!this.storage.configured()) throw new BadRequestException({ code: 'ATTACHMENTS_NOT_SET_UP', message: 'Files cannot be sent yet.' });
    const { setup, row, account } = await this.sending(user, id);
    if (row.conversation.channel === 'WEBSITE') throw new BadRequestException('Files cannot be sent in a website chat yet. Send a link, or ask for an email address');
    const name = safeFileName(file.originalname);
    const sniffed = classifyFile(file.buffer, name).contentType;
    // WhatsApp refuses a file of no kind: office and text files are named by their ending.
    const contentType = sniffed === 'application/octet-stream' ? (BY_ENDING[name.split('.').pop()!.toLowerCase()] ?? sniffed) : sniffed;
    await this.scanner.scan(file.buffer, 'CRM chat file');
    const type = SENT_AS_IMAGE.has(contentType) ? ('image' as const) : ('document' as const);
    const to = row.conversation.address.replace(/\D/g, '');
    const message = await this.deliver(user, row, setup, { key, kind: type, body: caption ?? '', mediaType: contentType, fileName: name }, async () => {
      if (!account) return this.email.reply({ companyId: row.companyId, to: row.conversation.address, text: caption || name, attachment: { filename: name, content: file.buffer, contentType } });
      const mediaId = await this.graph.uploadMedia(account.phoneNumberId, account.accessToken(), file.buffer, name, contentType);
      return this.graph.sendMedia(account.phoneNumberId, account.accessToken(), to, type, mediaId, { caption, filename: name });
    });
    // It has gone: a failure to keep our copy must not look like a failure to send, or it is sent twice.
    if (!message.storageKey && message.status !== 'FAILED') {
      await this.capture.keep(row.companyId, message.id, file.buffer, contentType).catch((error) => this.logger.warn(`A sent file of message ${message.id} was not kept: ${error instanceof Error ? error.message : String(error)}`));
    }
    return messageJson(await this.prisma.crmMessage.findUniqueOrThrow({ where: { id: message.id } }));
  }

  /**
   * An approved message: what goes after the 24 hours. A stop refuses every one; offers go only to people who
   * agreed to offers.
   */
  async sendTemplate(user: RequestUser, id: string, { templateId, values, key }: SendTemplateDto) {
    const { scope, setup, row } = await this.current(user, id);
    const template = await this.prisma.crmWaTemplate.findFirst({ where: { id: templateId, companyId: scope.companyId } });
    if (!template) throw new NotFoundException('Message not found');
    if (row.conversation.channel !== 'WHATSAPP') throw new BadRequestException('Approved messages are for WhatsApp');
    if (template.status !== 'APPROVED') throw new ConflictException({ code: 'NOT_APPROVED', message: 'WhatsApp has not approved this message' });
    if (values.length !== template.variables.length) throw new BadRequestException('Fill every blank of the message');
    const account = await this.account(scope, row);
    if (account.businessAccountId !== template.wabaId) throw new ConflictException({ code: 'NOT_APPROVED', message: 'This message was approved for another number' });
    const now = await this.templates.asOfNow(template, account.accessToken());
    if (now.status !== 'APPROVED') throw new ConflictException({ code: 'NOT_APPROVED', message: 'WhatsApp has not approved this message' });
    const [answering, offers, service] = await this.may(scope, row, ['ENQUIRY', 'PROMOTION', 'SERVICE']);
    // Anything Meta does not call a service message is treated as an offer.
    const offer = now.category !== 'UTILITY';
    if (answering.state === 'NO' || (!offer && service.state === 'NO')) throw new ConflictException({ code: 'STOPPED', message: 'This person asked for no more messages' });
    if (offer && offers.state !== 'YES') throw new ConflictException({ code: 'NO_PERMISSION', message: 'This person has not agreed to get offers' });
    const to = row.conversation.address.replace(/\D/g, '');
    const components = values.length ? [{ type: 'body', parameters: values.map((text) => ({ type: 'text', text })) }] : [];
    return messageJson(await this.deliver(user, row, setup, { key, kind: 'template', body: filled(template.body, values) }, () => this.graph.sendTemplate(account.phoneNumberId, account.accessToken(), to, template.name, template.language, components)));
  }

  /** A note for staff: stored beside the messages, never sent. */
  async note(user: RequestUser, id: string, note: string) {
    const { row } = await this.current(user, id);
    return messageJson(await this.prisma.crmMessage.create({ data: { companyId: row.companyId, conversationId: row.conversationId, periodId: row.id, direction: 'NOTE', status: 'READ', body: note, sentById: user.id, at: new Date() } }));
  }

  async file(user: RequestUser, id: string, messageId: string): Promise<{ name: string; contentType: string; content: Buffer }> {
    const { row } = await this.visible(user, id);
    const where = { id: messageId, companyId: row.companyId, ...this.shown(row) };
    let message = await this.prisma.crmMessage.findFirst({ where });
    if (!message) throw new NotFoundException('File not found');
    const name = message.fileName ?? `${message.kind}-${message.id.slice(0, 8)}`;
    const contentType = message.mediaType ?? 'application/octet-stream';
    if (message.mediaId?.startsWith(MAIL_FILE)) {
      const content = await this.email.file(row.companyId, message.mediaId);
      if (!content) throw new NotFoundException('File not found');
      // A mailed file gets the same look as any other before somebody opens it.
      classifyFile(content, safeFileName(name));
      await this.scanner.scan(content, `CRM mail file ${message.id}`);
      return { name: safeFileName(name), contentType, content };
    }
    // Not fetched when it arrived: tried again now.
    if (!message.storageKey && message.mediaId) {
      await this.capture.fetchMedia(row.companyId, message.id);
      message = await this.prisma.crmMessage.findFirstOrThrow({ where: { id: messageId, companyId: row.companyId } });
    }
    if (!message.storageKey) throw new NotFoundException('File not found');
    return { name, contentType: message.mediaType ?? contentType, content: await this.storage.read(message.storageKey) };
  }

  async give(user: RequestUser, id: string, ownerId: string | null) {
    const { scope, setup, row } = await this.current(user, id);
    const colleagues = row.ownerId !== null && row.ownerId !== scope.userId;
    if (colleagues && !managesShop(scope, row.shopId)) throw new ForbiddenException('Only a manager takes a chat away');
    if (ownerId) {
      if (!row.shopId) throw new BadRequestException('Give the chat to a shop first');
      if (ownerId !== scope.userId && !managesShop(scope, row.shopId)) throw new ForbiddenException('Only a manager gives chats to others');
      if (!(await assignees(this.prisma, scope.companyId, row.shopId)).some((one) => one.id === ownerId)) throw new BadRequestException('This person cannot work chats of this shop');
    }
    // The open lead goes along only when this person may hand it on as on the lead's own page.
    const open = row.lead && row.lead.statusKind !== CrmStatusKind.CLOSED && row.lead.statusKind !== CrmStatusKind.CONVERTED ? row.lead : null;
    const holder = open ? (await this.prisma.crmLead.findUniqueOrThrow({ where: { id: open.id }, select: { ownerId: true } })).ownerId : null;
    const lead = open && (holder === null || holder === scope.userId || managesShop(scope, row.shopId)) ? open : null;
    await this.prisma.$transaction(async (tx) => {
      await tx.crmPeriod.update({ where: { id }, data: { ownerId } });
      // The open lead of the chat goes with it.
      if (lead) {
        // Deleted this moment: only the chat is handed on.
        const locked = await lockLead(tx, lead.id);
        if (locked && locked.ownerId !== ownerId) await this.leads.giveIn(tx, setup, locked, ownerId, user.id);
      }
    });
    return { id };
  }

  /** A person takes the chat over from the AI, or gives it back. */
  async ai(user: RequestUser, id: string, on: boolean) {
    const { setup, row } = await this.current(user, id);
    assertFeature(setup, 'aiChat');
    const open = row.lead && row.lead.statusKind !== CrmStatusKind.CLOSED && row.lead.statusKind !== CrmStatusKind.CONVERTED;
    if (on && (row.conversation.channel !== 'WHATSAPP' || !row.shopId || !open)) throw new BadRequestException('The AI answers open enquiries on WhatsApp only');
    const now = new Date();
    await this.prisma.crmPeriod.update({ where: { id }, data: on ? { aiState: 'ON', aiSince: now, aiDueAt: now, aiNote: null, aiAsked: 0 } : { aiState: 'OFF', aiDueAt: null } });
    return { id };
  }

  async setState(user: RequestUser, id: string, state: 'OPEN' | 'PENDING' | 'RESOLVED') {
    await this.current(user, id);
    await this.prisma.crmPeriod.update({ where: { id }, data: { state, ...(state === 'RESOLVED' ? { waitingSince: null } : {}) } });
    return { id };
  }

  async labels(user: RequestUser, id: string, labels: string[]) {
    await this.current(user, id);
    await this.prisma.crmPeriod.update({ where: { id }, data: { labels: [...new Set(labels.map((one) => one.trim()).filter(Boolean))] } });
    return { id };
  }

  /** The chat goes on with another shop, as a new part: what was said before stays with this one. */
  async handOver(user: RequestUser, id: string, { shopId, note }: HandOverDto) {
    const { scope, setup, row } = await this.current(user, id);
    if (!managesShop(scope, row.shopId)) throw new ForbiddenException('Only a manager hands a chat to another shop');
    if (shopId === row.shopId) throw new BadRequestException('The chat is with this shop already');
    if ((await this.prisma.shop.count({ where: { id: shopId, companyId: scope.companyId, isActive: true } })) === 0) throw new BadRequestException('This shop does not exist');
    await this.prisma.$transaction(async (tx) => {
      const personId = row.conversation.personId;
      await lockPerson(tx, personId);
      // Nobody had it yet: nothing to keep apart, it just gets its shop.
      if (!row.shopId) {
        await this.arrivals.place(tx, setup, await tx.crmPeriod.findUniqueOrThrow({ where: { id } }), personId, shopId, user.id);
        return;
      }
      const ended = await tx.crmPeriod.updateMany({ where: { id, endedAt: null }, data: { endedAt: new Date(), state: 'RESOLVED', waitingSince: null } });
      if (ended.count === 0) throw new ConflictException({ code: 'HANDED_OVER', message: 'This chat was handed to another shop' });
      const owner = await new Assigner(tx, scope.companyId, setup).ownerFor({ shopId, sourceKey: row.conversation.channel === 'EMAIL' ? 'email' : 'whatsapp' });
      const { channel, address } = row.conversation;
      const typed = channel === 'WEBSITE' && row.contactId ? await tx.crmContact.findUnique({ where: { id: row.contactId }, select: { phone: true, email: true } }) : null;
      const at = channel === 'EMAIL' ? { email: address } : channel === 'WEBSITE' ? { phone: typed?.phone, email: typed?.email } : { phone: address };
      const contact = await findOrMakeContact(tx, { companyId: scope.companyId, shopId, personId, ownerId: owner?.userId ?? null, shared: setup.shopSeesAll }, { name: row.conversation.profileName || (channel === 'WEBSITE' ? 'Visitor' : address), ...at });
      const next = await tx.crmPeriod.create({ data: { companyId: scope.companyId, conversationId: row.conversationId, shopId, contactId: contact.id, ownerId: owner?.userId ?? null, startedAt: new Date(), lastMessageAt: new Date() } });
      if (row.leadId) await this.arrivals.makeLead(tx, setup, next, personId, { sourceKey: SOURCE[row.conversation.channel], need: note ?? '', at: new Date(), actorId: user.id });
    });
    return { id };
  }

  async shareEarlier(user: RequestUser, id: string, share: boolean) {
    const { scope, row } = await this.current(user, id);
    const earlier = await this.prisma.crmPeriod.findMany({ where: { companyId: scope.companyId, conversationId: row.conversationId, startedAt: { lt: row.startedAt } }, select: { shopId: true } });
    if (!scope.company && !earlier.every((one) => managesShop(scope, one.shopId))) throw new ForbiddenException('Only somebody who manages the earlier shop shares what was said there');
    await this.prisma.crmPeriod.update({ where: { id }, data: { sharesEarlier: share } });
    return { id };
  }

  /** "Make it a lead": for a customer, or somebody whose earlier lead is closed. */
  async makeLead(user: RequestUser, id: string) {
    const { scope, setup, row } = await this.current(user, id);
    if (!row.shopId) throw new BadRequestException('Give the chat to a shop first');
    assertCrmShop(scope, row.shopId);
    await this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, row.conversation.personId);
      const period = await tx.crmPeriod.findUniqueOrThrow({ where: { id } });
      const open = await tx.crmLead.count({ where: { id: period.leadId ?? undefined, companyId: scope.companyId, deletedAt: null, statusKind: { notIn: [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED] } } });
      if (period.leadId && open > 0) return;
      const last = await tx.crmMessage.findFirst({ where: { periodId: id, direction: 'IN', body: { not: '' } }, orderBy: { at: 'desc' }, select: { body: true } });
      await this.arrivals.makeLead(tx, setup, period, row.conversation.personId, { sourceKey: SOURCE[row.conversation.channel], need: last?.body ?? '', at: new Date(), actorId: user.id });
    });
    return { id };
  }

  // ── quick replies ─────────────────────────────────────────────────────────

  async quickReplies(user: RequestUser) {
    const { scope } = await this.open(user);
    return this.prisma.crmQuickReply.findMany({ where: { companyId: scope.companyId, ...(scope.company ? {} : { OR: [{ shopId: null }, { shopId: { in: scope.shopIds } }] }) }, orderBy: { title: 'asc' }, take: 100 });
  }

  async addQuickReply(user: RequestUser, { title, body, shopId }: QuickReplyDto) {
    const { scope } = await this.open(user);
    if (shopId) assertCrmShop(scope, shopId);
    if (!managesShop(scope, shopId ?? null)) throw new ForbiddenException('Quick replies for all shops need the right for all shops');
    return this.prisma.crmQuickReply.create({ data: { companyId: scope.companyId, shopId: shopId ?? null, title, body } });
  }

  async removeQuickReply(user: RequestUser, id: string) {
    const { scope } = await this.open(user);
    const reply = await this.prisma.crmQuickReply.findFirst({ where: { id, companyId: scope.companyId } });
    if (!reply) throw new NotFoundException('Quick reply not found');
    if (!managesShop(scope, reply.shopId)) throw new ForbiddenException('Only a manager removes this quick reply');
    await this.prisma.crmQuickReply.delete({ where: { id } });
    return { id };
  }
}
