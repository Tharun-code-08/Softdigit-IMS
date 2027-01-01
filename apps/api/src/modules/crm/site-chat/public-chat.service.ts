import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type CrmSiteChat } from '@prisma/client';
import { verifyTurnstile } from '../../../common/security/turnstile';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { parseConsentKeyword } from '../../../common/workflow-engine/consent';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { typedEmail, typedPhone, typedText } from '../forms/form-content';
import { PublicFormsService, hashOf } from '../forms/public-forms.service';
import { ArrivalService } from '../inbox/arrival.service';
import { digitsOf, findOrMakePerson, lockPerson, personWith, pointsOf, reusable, type Point } from '../people/same-person';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { StartChatDto, VisitorMessageDto } from './site-chats.dto';

type Tx = Prisma.TransactionClient;
type Typed = { name: string; phone: string | null; email: string | null; text: string };
type Place = { companyId: string; conversationId: string; periodId: string; at: Date };
export type ShownMessage = { id: string; from: 'visitor' | 'shop'; text: string; at: Date };
export type Started = { error: string } | { token: string; messages: ShownMessage[] };
export type ChatView = { shop: string; colour: string; greeting: string; consent: string; origins: string[]; siteKey: string };

const LONGEST = 1_000;
/** New chats of one box, and messages of one visitor, in an hour. More is not a busy shop but a program. */
export const CHAT_LIMITS = { startsAnHour: 200, messagesAnHour: 60 };
/** How long a visitor finds their chat again after they wrote last. */
const KEPT_DAYS = 30;
const SHOWN = 100;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const notOpen = () => new NotFoundException('This chat is not open.');
const busy = () => new HttpException('Too many messages in a short time. Please try again in an hour.', 429);

/**
 * The chat box on a shop's own website (#1175). Nobody is signed in. Only the browser that started a chat has its token;
 * here only the hash of it is kept. The phone number or email a visitor types is not checked: staff are told so, it opens
 * nothing that was said before, and as with a form nothing is added to or changed on a person who is known already.
 */
@Injectable()
export class PublicChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly forms: PublicFormsService,
    private readonly arrivals: ArrivalService,
    private readonly permissions: ContactPermissionService,
    private readonly config: ConfigService,
  ) {}

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  /** The box, while it is open and everything it needs is switched on. */
  async open(publicKey: string): Promise<CrmSiteChat> {
    const box = publicKey.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmSiteChat.findUnique({ where: { publicKey } }));
    if (!box?.active || box.origins.length === 0 || this.forms.siteKey() === null) throw notOpen();
    for (const feature of ['siteChat', 'inbox'] as const) if (!(await this.forms.takes(box.companyId, box.shopId, feature))) throw notOpen();
    return box;
  }

  async view(publicKey: string): Promise<ChatView> {
    const { companyId, shopId, colour, greeting, consent, origins } = await this.open(publicKey);
    const shop = await this.in(companyId, () => this.prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { shopName: true, company: { select: { companyName: true } } } }));
    // The name of a branch alone may say nothing to a visitor.
    return { shop: shop.company?.companyName ?? shop.shopName, colour, greeting, consent, origins, siteKey: this.forms.siteKey()! };
  }

  async start(publicKey: string, dto: StartChatDto): Promise<Started> {
    const box = await this.open(publicKey);
    const token = randomBytes(32).toString('base64url');
    // A program that fills every field gets an answer like anybody, and nothing is kept.
    if (typedText(dto.website, 100)) return { token, messages: [] };
    const [name, phone, email, text] = [typedText(dto.name, 120), typedPhone(dto.phone), typedEmail(dto.email), typedText(dto.text, LONGEST)];
    if (!name) return { error: 'Please write your name.' };
    if (typedText(dto.phone, 60) && !phone) return { error: 'Please check the phone number.' };
    if (typedText(dto.email, 300) && !email) return { error: 'Please check the email address.' };
    if (!phone && !email) return { error: 'Please give a phone number or an email address, so that we can answer when you have left this page.' };
    if (!text) return { error: 'Please write your question.' };
    if (dto.consent !== 'yes') return { error: 'Please tick that you agree.' };
    try {
      await verifyTurnstile(this.config, dto.check);
    } catch (error) {
      if (error instanceof BadRequestException) return { error: 'Please complete the check that you are a person, then send again.' };
      throw error;
    }
    return this.in(box.companyId, async () => {
      const started = await this.prisma.crmConversation.count({ where: { companyId: box.companyId, channel: 'WEBSITE', account: box.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
      if (started >= CHAT_LIMITS.startsAnHour) throw busy();
      const { document: setup } = await this.setups.live(box.companyId);
      const id = await this.prisma.$transaction((tx) => this.first(tx, setup, box, { name, phone, email, text }, hashOf(token)), { timeout: 30_000 });
      return { token, messages: await this.messages(id) };
    });
  }

  private async first(tx: Tx, setup: CrmSetup, box: CrmSiteChat, typed: Typed, visitorHash: string): Promise<string> {
    const { companyId, shopId } = box;
    const at = new Date();
    const points = pointsOf(typed);
    const personId = (await personWith(tx, companyId, points)) ?? (await findOrMakePerson(tx, companyId, points));
    await lockPerson(tx, personId);
    // Only what is this person's already (all of it, for somebody new) goes on their contact and permissions.
    const have = await tx.crmContactPoint.findMany({ where: { companyId, personId }, select: { id: true, kind: true, value: true } });
    const theirs = have.filter((one) => points.some((point) => point.kind === one.kind && point.value === one.value));
    const conversation = await tx.crmConversation.create({ data: { companyId, channel: 'WEBSITE', account: box.id, address: randomUUID(), visitorHash, personId, profileName: typed.name, lastInboundAt: at } });
    const { id: contactId, made } = await this.contactFor(tx, setup, box, personId, typed, theirs);
    const period = await tx.crmPeriod.create({ data: { companyId, conversationId: conversation.id, shopId, contactId, startedAt: at, lastMessageAt: at } });
    const place = { companyId, conversationId: conversation.id, periodId: period.id, at };
    // For staff only: the contact may be somebody who is known already, under another name.
    await tx.crmMessage.create({ data: { ...place, direction: 'NOTE', status: 'READ', body: `From the chat box "${box.name}". They typed: ${[typed.name, typed.phone, typed.email].filter(Boolean).join(', ')}. Nobody has checked that it is theirs.` } });
    await this.agreed(tx, box, personId, conversation.id, theirs);
    await this.message(tx, setup, place, personId, typed.phone, typed.text, randomUUID(), true);
    // The chat went to an open lead with a contact of its own.
    if (made) await tx.crmContact.deleteMany({ where: { id: contactId, leads: { none: {} }, periods: { none: {} } } });
    return conversation.id;
  }

  /** As for a form: a kept contact is used as it is, and nothing a stranger typed is filled in on it. */
  private async contactFor(tx: Tx, setup: CrmSetup, { companyId, shopId }: CrmSiteChat, personId: string, typed: Typed, theirs: Point[]): Promise<{ id: string; made: boolean }> {
    const kept = await tx.crmContact.findFirst({ where: reusable({ companyId, shopId, personId, ownerId: null, shared: setup.shopSeesAll }), orderBy: { createdAt: 'asc' }, select: { id: true } });
    if (kept) return { id: kept.id, made: false };
    const phone = theirs.some((one) => one.kind === 'PHONE') ? typed.phone : null;
    const email = theirs.some((one) => one.kind === 'EMAIL') ? typed.email : null;
    return { id: (await tx.crmContact.create({ data: { companyId, shopId, personId, name: typed.name, phone, phoneDigits: digitsOf(phone), email }, select: { id: true } })).id, made: true };
  }

  /** They ticked that the shop may answer them. It counts for what they typed, and never takes back a stop. */
  private async agreed(tx: Tx, box: CrmSiteChat, personId: string, conversationId: string, points: (Point & { id: string })[]): Promise<void> {
    const stops = await this.permissions.stopped(tx, box.companyId, points);
    for (const point of points) {
      const channels = point.kind === 'EMAIL' ? (['EMAIL'] as const) : (['PHONE', 'WHATSAPP'] as const);
      const free = channels.filter((channel) => !stops.has(`${point.id}:${channel}`));
      await this.permissions.record(tx, { companyId: box.companyId, shopId: box.shopId, personId, actorId: null }, free.map((channel) => ({ channel, purpose: 'ENQUIRY' as const })), { given: true, basis: 'ENQUIRY', text: box.consent, source: `Chat box "${box.name}"`, proof: `chat ${conversationId}` }, point.id);
    }
  }

  /** One message of the visitor, into the part of the chat that is open now: a shop it was handed to answers it there. */
  private async message(tx: Tx, setup: CrmSetup, { companyId, conversationId, periodId, at }: Place, personId: string, phone: string | null, text: string, id: string, isNew: boolean): Promise<void> {
    const before = await tx.crmPeriod.findUniqueOrThrow({ where: { id: periodId } });
    await tx.crmMessage.create({ data: { companyId, conversationId, periodId, direction: 'IN', status: 'RECEIVED', externalId: `web:${conversationId}:${id}`, kind: 'text', body: text, at } });
    await tx.crmConversation.update({ where: { id: conversationId }, data: { lastInboundAt: at } });
    const quiet = parseConsentKeyword(text) !== null;
    const reopened = before.state === 'RESOLVED' && !quiet;
    const firstWaiting = !quiet && !before.waitingSince;
    const period = await tx.crmPeriod.update({ where: { id: periodId }, data: { lastMessageAt: at, ...(reopened ? { state: 'OPEN' } : {}), ...(firstWaiting ? { waitingSince: at } : {}) } });
    if (quiet) return;
    const told = await this.arrivals.leadFor(tx, setup, period, personId, { companyId, from: phone, at, message: { body: text } }, 'website');
    if (firstWaiting && !told) await this.arrivals.tell(tx, companyId, periodId, isNew || reopened);
  }

  /** The chat of this browser, or the answer that there is none: the page then starts anew. */
  private async mine(publicKey: string, token: string | undefined) {
    const box = await this.open(publicKey);
    if (!token || !TOKEN.test(token)) throw notOpen();
    const conversation = await this.in(box.companyId, () => this.prisma.crmConversation.findFirst({ where: { companyId: box.companyId, channel: 'WEBSITE', account: box.id, visitorHash: hashOf(token), lastInboundAt: { gte: new Date(Date.now() - KEPT_DAYS * 86_400_000) } } }));
    if (!conversation) throw notOpen();
    return { box, conversation };
  }

  async send(publicKey: string, token: string | undefined, dto: VisitorMessageDto): Promise<{ messages: ShownMessage[] }> {
    const { box, conversation } = await this.mine(publicKey, token);
    const { companyId } = box;
    const text = typedText(dto.text, LONGEST);
    return this.in(companyId, async () => {
      if (text) await this.add(companyId, conversation, text, dto.id);
      return { messages: await this.messages(conversation.id) };
    });
  }

  private async add(companyId: string, { id: conversationId, personId }: { id: string; personId: string }, text: string, id: string): Promise<void> {
    const lately = await this.prisma.crmMessage.count({ where: { conversationId, direction: 'IN', createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (lately >= CHAT_LIMITS.messagesAnHour) throw busy();
    const { document: setup } = await this.setups.live(companyId);
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockPerson(tx, personId);
        const period = await tx.crmPeriod.findFirst({ where: { conversationId, endedAt: null }, include: { contact: { select: { phone: true } } } });
        if (period) await this.message(tx, setup, { companyId, conversationId, periodId: period.id, at: new Date() }, personId, period.contact?.phone ?? null, text, id, false);
      }, { timeout: 30_000 });
    } catch (error) {
      // The same message sent twice, because the first answer got lost on the way.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }

  async read(publicKey: string, token: string | undefined): Promise<{ messages: ShownMessage[] }> {
    const { box, conversation } = await this.mine(publicKey, token);
    return this.in(box.companyId, async () => {
      // Staff see that it was on the visitor's screen.
      await this.prisma.crmMessage.updateMany({ where: { conversationId: conversation.id, direction: 'OUT', status: 'SENT' }, data: { status: 'DELIVERED' } });
      return { messages: await this.messages(conversation.id) };
    });
  }

  /** What both said. Never a note of staff, who of them wrote, or a message that did not go. */
  private async messages(conversationId: string): Promise<ShownMessage[]> {
    const rows = await this.prisma.crmMessage.findMany({ where: { conversationId, OR: [{ direction: 'IN' }, { direction: 'OUT', status: { in: ['SENT', 'DELIVERED', 'READ'] } }] }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: SHOWN, select: { id: true, direction: true, body: true, at: true } });
    return rows.reverse().map((one) => ({ id: one.id, from: one.direction === 'IN' ? 'visitor' : 'shop', text: one.body, at: one.at }));
  }
}
