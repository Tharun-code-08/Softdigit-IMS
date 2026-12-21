import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { applyConsentAction, parseConsentKeyword, type ConsentAction, type ConsentState } from '../../common/workflow-engine/consent';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphClient } from './meta-graph.client';
import { WhatsAppBusinessService } from './whatsapp-business.service';
import { WHATSAPP_DOCUMENT_KIND_KEYS } from './whatsapp-business.constants';

/** A delivery report Meta sends for a message from the workspace's number. */
export type MetaStatusEvent = {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
};

/** A customer's message to the workspace's number (only text and button replies matter here). */
export type MetaInboundEvent = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string } };
};

export type WorkspaceNumberChange = {
  metadata?: { phone_number_id?: string };
  statuses?: MetaStatusEvent[];
  messages?: MetaInboundEvent[];
};

/** How far along a sent message is. A report never moves a message back (Meta may send them out of order). */
const PROGRESS: Record<string, number> = { QUEUED: 0, SENT: 1, DELIVERED: 2, READ: 3 };

/** The outbox statuses a Meta report may replace, by the status it reports. */
export function statusesBefore(next: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'): string[] {
  if (next === 'FAILED') return ['QUEUED', 'SENT'];
  return Object.keys(PROGRESS).filter((s) => PROGRESS[s] < PROGRESS[next]);
}

/** Meta's reason for a failed message, short enough to show. */
export function failureReason(event: MetaStatusEvent): string {
  const error = event.errors?.[0];
  const text = error?.error_data?.details || error?.message || error?.title || 'WhatsApp could not deliver the message.';
  return error?.code ? `${text} (${error.code})` : text;
}

/** The text of a message that could be a STOP/START keyword: typed text, or a quick-reply button. */
export function keywordText(message: MetaInboundEvent): string | null {
  if (message.type === 'text') return message.text?.body ?? null;
  if (message.type === 'button') return message.button?.text ?? message.button?.payload ?? null;
  if (message.type === 'interactive') return message.interactive?.button_reply?.title ?? null;
  return null;
}

/**
 * STOP or START typed to Softdigit's own number. Narrower than elsewhere: that number also runs
 * the assistant, where "yes", "cancel" and "end" answer its questions.
 */
export function platformConsentAction(message: MetaInboundEvent): ConsentAction | null {
  const word = message.type === 'text' ? (message.text?.body ?? '').trim().toUpperCase() : '';
  if (word === 'STOP' || word === 'UNSUBSCRIBE') return 'OPT_OUT';
  return word === 'START' || word === 'UNSTOP' ? 'OPT_IN' : null;
}

/** STOP or START, when that is what the message says. */
function consentAction(message: MetaInboundEvent): ConsentAction | null {
  const text = keywordText(message);
  return text ? parseConsentKeyword(text) : null;
}

export function consentReply(action: ConsentAction, businessName: string): string {
  const name = businessName || 'this business';
  return action === 'OPT_OUT'
    ? `You will no longer get messages from ${name} on WhatsApp. Reply START to get them again.`
    : `You will get invoices and receipts from ${name} on WhatsApp again. Reply STOP to stop them.`;
}

/**
 * Events Meta reports on workspaces' own numbers (the numbers customer documents go out from):
 * delivery reports tick the document's send, and a customer's STOP or START reply records
 * whether they want WhatsApp messages from that shop. A shared number sends for several shops,
 * so there each event is matched to the workspace it concerns. Softdigit's own number is shared
 * too, but its messages belong to the assistant unless they are a STOP or START about documents.
 */
@Injectable()
export class WhatsAppInboundService {
  private readonly logger = new Logger(WhatsAppInboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
  ) {}

  /** The workspace a connected number belongs to (null when none, or the lookup fails). */
  async workspaceOf(phoneNumberId: string): Promise<string | null> {
    return this.business.workspaceOfNumber(phoneNumberId).catch(() => null);
  }

  /** Handles one webhook change for a number that is not the platform's. Never throws. */
  async handleChange(change: WorkspaceNumberChange): Promise<void> {
    const phoneNumberId = change.metadata?.phone_number_id;
    if (!phoneNumberId) return;
    try {
      if (this.business.isSharedNumber(phoneNumberId)) return await this.handleSharedSenderChange(phoneNumberId, change);
      const companyId = await this.business.workspaceOfNumber(phoneNumberId);
      if (!companyId) return;
      await this.inWorkspace(companyId, async () => {
        for (const event of change.statuses ?? []) await this.recordStatus(companyId, event);
        for (const message of change.messages ?? []) await this.handleMessage(companyId, message);
      });
    } catch (err) {
      this.logger.warn(`WhatsApp event for number ${phoneNumberId} failed: ${(err as Error).message}`);
    }
  }

  private inWorkspace<T>(companyId: string, fn: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, fn);
  }

  /** Delivery reports Meta sends for documents that went from Softdigit's own number. Never throws. */
  async recordPlatformStatuses(statuses: MetaStatusEvent[]): Promise<void> {
    if (!this.business.platformSender()) return;
    try {
      await this.recordSharedStatuses(statuses);
    } catch (err) {
      this.logger.warn(`WhatsApp delivery reports on the platform number failed: ${(err as Error).message}`);
    }
  }

  /**
   * Takes a STOP or START sent to Softdigit's number by someone who got documents from it. False for
   * every other message, which stays with the assistant. Never throws.
   */
  async claimPlatformConsent(message: MetaInboundEvent): Promise<boolean> {
    const platform = this.business.platformSender();
    const action = platformConsentAction(message);
    if (!platform || !action || !message.from) return false;
    try {
      return await this.recordSharedConsent(platform.phoneNumberId, message.from, action);
    } catch (err) {
      this.logger.warn(`A WhatsApp ${action} on the platform number failed: ${(err as Error).message}`);
      return false;
    }
  }

  /** A delivery report goes to the workspace that sent the message; a STOP or START to every shop that reached the person. */
  private async handleSharedSenderChange(phoneNumberId: string, change: WorkspaceNumberChange): Promise<void> {
    await this.recordSharedStatuses(change.statuses ?? []);
    for (const message of change.messages ?? []) {
      const action = consentAction(message);
      if (message.from && action) await this.recordSharedConsent(phoneNumberId, message.from, action);
    }
  }

  private async recordSharedStatuses(statuses: MetaStatusEvent[]): Promise<void> {
    for (const event of statuses) {
      if (!event.id) continue;
      const sent = await TenantContext.runWithSystemAccess(() =>
        this.prisma.documentWhatsAppOutbox.findFirst({ where: { providerMessageId: event.id }, select: { companyId: true } }),
      );
      if (sent) await this.inWorkspace(sent.companyId, () => this.recordStatus(sent.companyId, event));
      // PR9.2 port: also advance the agent-platform assistant/message rows by
      // provider id — strictly monotonic; a callback whose row is not known
      // yet (it raced the send worker's persist) is buffered briefly in Redis
      // and applied when the send worker stores the id.
      await this.advanceAssistantMessageStatus(event);
    }
  }

  /**
   * PR9.2 port: one Meta delivery event, applied to the assistant's
   * `messages` row. Monotonic: SENT → DELIVERED → READ; a `failed` callback
   * resolves even a DELIVERY_UNKNOWN row (Meta's failure is evidence); a
   * `sent` callback resolves a still-SENDING row (acceptance evidence).
   */
  private async advanceAssistantMessageStatus(event: MetaStatusEvent): Promise<void> {
    if (!event.id || !event.status) return;
    const target =
      event.status === 'read'
        ? { to: 'READ', from: ['DELIVERED', 'SENT'] }
        : event.status === 'delivered'
          ? { to: 'DELIVERED', from: ['SENT', 'DELIVERY_UNKNOWN'] }
          : event.status === 'failed'
            ? { to: 'FAILED', from: ['SENDING', 'QUEUED', 'SENT', 'DELIVERY_UNKNOWN'] }
            : event.status === 'sent'
              ? { to: 'SENT', from: ['SENDING'] }
              : null;
    if (!target) return;
    try {
      const advance = () =>
        this.prisma.message.updateMany({
          where: {
            waMessageId: event.id,
            status: { in: target.from as never },
          },
          data: { status: target.to as never },
        });
      const { count } = await TenantContext.runWithSystemAccess(advance);
      if (count === 0 && this.redis && event.status !== 'sent') {
        // Webhook race (PR9.2): the callback beat the send worker's
        // provider-id persist — hold it briefly; the send worker applies it
        // when it persists the id (takePendingDelivery).
        await this.redis
          .set(`wa:delivery-pending:${event.id}`, event.status, 'EX', 600)
          .catch((err: Error) => this.logger.warn(`Delivery buffer write failed: ${err.message}`));
      }
    } catch (err) {
      this.logger.warn(`Assistant delivery-status advance failed for ${event.id}: ${(err as Error).message}`);
    }
  }

  /** One choice, recorded for each shop that sent to this person from the number, and confirmed once. */
  private async recordSharedConsent(phoneNumberId: string, from: string, action: ConsentAction): Promise<boolean> {
    const recorded: string[] = [];
    for (const companyId of await this.workspacesSendingFrom(phoneNumberId, from)) {
      if (await this.inWorkspace(companyId, () => this.recordConsent(companyId, from, action))) recorded.push(companyId);
    }
    if (!recorded.length) return false;
    try {
      const creds = await this.business.sharedCredentials(phoneNumberId);
      if (!creds) return true;
      const shops = await TenantContext.runWithSystemAccess(() =>
        this.prisma.company.findMany({ where: { id: { in: recorded } }, select: { companyName: true } }),
      );
      await this.graph.sendText(creds.phoneNumberId, creds.accessToken, from, consentReply(action, shops.map((s) => s.companyName).join(', ')));
    } catch (err) {
      this.logger.warn(`Confirming a WhatsApp ${action} on a shared number failed: ${(err as Error).message}`);
    }
    return true;
  }

  /**
   * Workspaces that sent to this person from the number. A send from before the number was kept
   * counts when the workspace has no other number of its own (Softdigit's sent nothing then).
   */
  private workspacesSendingFrom(phoneNumberId: string, recipient: string): Promise<string[]> {
    return TenantContext.runWithSystemAccess(async () => {
      const sent = await this.prisma.documentWhatsAppOutbox.findMany({
        where: { recipient, status: { notIn: ['SKIPPED', 'FAILED'] } },
        select: { companyId: true, senderPhoneNumberId: true },
        distinct: ['companyId', 'senderPhoneNumberId'],
      });
      const known = new Set(sent.filter((row) => row.senderPhoneNumberId === phoneNumberId).map((row) => row.companyId));
      const older = sent.filter((row) => !row.senderPhoneNumberId && !known.has(row.companyId)).map((row) => row.companyId);
      if (!older.length || phoneNumberId === this.business.platformSender()?.phoneNumberId) return [...known];
      const own = await this.prisma.channelAccount.findMany({
        where: { companyId: { in: older }, channel: 'WHATSAPP', status: 'ACTIVE', accessToken: { not: null }, phoneNumberId: { not: phoneNumberId } },
        select: { companyId: true },
      });
      const elsewhere = new Set(own.map((row) => row.companyId));
      return [...known, ...older.filter((id) => !elsewhere.has(id))];
    });
  }

  /** Moves the matching send forward: sent, delivered, read, or failed with Meta's reason. */
  async recordStatus(companyId: string, event: MetaStatusEvent): Promise<void> {
    if (!event.id || !event.status) return;
    const at = event.timestamp ? new Date(Number(event.timestamp) * 1000) : new Date();
    const where = (next: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED') => ({
      companyId,
      providerMessageId: event.id,
      status: { in: statusesBefore(next) },
    });
    switch (event.status) {
      case 'sent':
        await this.prisma.documentWhatsAppOutbox.updateMany({ where: where('SENT'), data: { status: 'SENT', sentAt: at } });
        return;
      case 'delivered':
        await this.prisma.documentWhatsAppOutbox.updateMany({ where: where('DELIVERED'), data: { status: 'DELIVERED', deliveredAt: at } });
        return;
      case 'read':
        await this.prisma.documentWhatsAppOutbox.updateMany({ where: where('READ'), data: { status: 'READ', readAt: at } });
        return;
      case 'failed':
        await this.prisma.documentWhatsAppOutbox.updateMany({ where: where('FAILED'), data: { status: 'FAILED', lastError: failureReason(event) } });
        return;
    }
  }

  /** A STOP or START reply records the customer's choice for this shop and confirms it to them. */
  async handleMessage(companyId: string, message: MetaInboundEvent): Promise<void> {
    const action = consentAction(message);
    if (!message.from || !action) return;
    if (await this.recordConsent(companyId, message.from, action)) await this.confirm(companyId, message.from, action);
  }

  /** Records the choice for one shop; false when the shop never reached this number. */
  private async recordConsent(companyId: string, from: string, action: ConsentAction): Promise<boolean> {
    const customerIds = await this.customersWithNumber(companyId, from);
    // A walk-in buyer has no customer record of their own: only the number is known.
    const sentTo = customerIds.length > 0 || (await this.prisma.documentWhatsAppOutbox.count({ where: { companyId, recipient: from } })) > 0;
    if (!sentTo) return false;
    await this.recordNumber(companyId, from, action);
    const now = new Date();
    for (const customerId of customerIds) {
      const existing = await this.prisma.customerContactChannel.findUnique({
        where: { customerId_channel: { customerId, channel: 'WHATSAPP' } },
        select: { consentState: true },
      });
      const transition = applyConsentAction((existing?.consentState as ConsentState | undefined) ?? 'PENDING', action);
      await this.prisma.customerContactChannel.upsert({
        where: { customerId_channel: { customerId, channel: 'WHATSAPP' } },
        create: { companyId, customerId, channel: 'WHATSAPP', address: from, consentState: transition.next, consentAt: now, lastEngagedAt: now },
        update: { address: from, consentState: transition.next, lastEngagedAt: now, ...(transition.stampConsentAt ? { consentAt: now } : {}) },
      });
    }
    return true;
  }

  /** Keeps the numbers that said STOP, for walk-in buyers who have no customer record. */
  private async recordNumber(companyId: string, number: string, action: ConsentAction): Promise<void> {
    const row = await this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { optedOutNumbers: true } });
    const others = (row?.optedOutNumbers ?? []).filter((n) => n !== number);
    const optedOutNumbers = action === 'OPT_OUT' ? [...others, number] : others;
    await this.prisma.whatsAppDocumentSettings.upsert({
      where: { companyId },
      create: { companyId, optedOutNumbers },
      update: { optedOutNumbers },
    });
  }

  /** Customers this number belongs to: those sent a document on it, and those with it on record. */
  private async customersWithNumber(companyId: string, number: string): Promise<string[]> {
    const [sent, channels] = await Promise.all([
      this.prisma.documentWhatsAppOutbox.findMany({
        where: { companyId, recipient: number, customerId: { not: null }, entityType: { in: [...WHATSAPP_DOCUMENT_KIND_KEYS] } },
        select: { customerId: true },
        distinct: ['customerId'],
      }),
      this.prisma.customerContactChannel.findMany({ where: { companyId, channel: 'WHATSAPP', address: number }, select: { customerId: true } }),
    ]);
    return [...new Set([...sent.map((r) => r.customerId), ...channels.map((r) => r.customerId)].filter((id): id is string => Boolean(id)))];
  }

  private async confirm(companyId: string, to: string, action: ConsentAction): Promise<void> {
    try {
      const creds = await this.business.credentialsFor(companyId, 'invoice', { anyKind: true });
      if (!creds) return;
      const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
      await this.graph.sendText(creds.phoneNumberId, creds.accessToken, to, consentReply(action, company?.companyName ?? ''));
    } catch (err) {
      this.logger.warn(`Confirming a WhatsApp ${action} for company ${companyId} failed: ${(err as Error).message}`);
    }
  }
}
