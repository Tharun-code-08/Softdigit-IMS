import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AlertType, NotificationStatus, SupportSender, SupportStatus, type SupportConversation, type SupportMessage } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { TenantContext } from '@/common/tenant/tenant-context';
import { FeatureFlagsService } from '@/common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SupportBotService } from './support-bot.service';
import { MESSAGE_MAX, supportConfig } from './support-config';
import { SupportRoutingService } from './support-routing.service';
import { SupportAssignmentService } from './support-assignment.service';
import { SupportNotifierService } from './support-notifier.service';
import { ACTIVE_STATUSES, assertTransition } from './support-state';
import { addEvent, addMessage, lockConversation, openTicket, SYSTEM_TEXT, ticketRefOf, transition } from './support-store';

/** What a customer sees of a conversation: never notes, events, the assignee's identity or internal fields. */
export type CustomerConversation = {
  id: string;
  status: SupportStatus;
  createdAt: string;
  resolvedAt: string | null;
  rating: number | null;
  canReopen: boolean;
  /** Median minutes to a first reply from a person lately, or null when there is too little data to promise anything. */
  typicalFirstResponseMinutes: number | null;
  /** Replies (from the bot, the team or the system) newer than the last one this person saw on any device. */
  unread: number;
  /** The latest hand-over ticket (SUP-<seq>) while the chat is with the team; null when the chat has none open. */
  ticketRef: string | null;
  /** The team the latest ticket is routed to, by name; null before routing or once the chat leaves the team. */
  teamName: string | null;
};
export type CustomerMessage = { id: string; sender: SupportSender; body: string; createdAt: string; clientKey: string | null; fromTeam: boolean; /** The 👍/👎 this bot reply got from its reader, when given. */ helpful: boolean | null };

const toMessage = (m: SupportMessage): CustomerMessage => ({
  id: m.id,
  sender: m.sender,
  body: m.body,
  createdAt: m.createdAt.toISOString(),
  clientKey: m.clientKey,
  fromTeam: m.sender === SupportSender.AGENT,
  helpful: m.helpful,
});

const EXPECTATION_SAMPLE = 5;
const EXPECTATION_DAYS = 30;

/**
 * The customer's side of support chat (the web app's support panel). Runs in the customer's own tenant scope; on top
 * of row-level security, every read and write is limited to conversations the signed-in person started.
 */
@Injectable()
export class SupportChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly flags: FeatureFlagsService,
    private readonly bot: SupportBotService,
    private readonly notifier: SupportNotifierService,
    private readonly routing: SupportRoutingService,
    private readonly assignment: SupportAssignmentService,
  ) {}

  async enabled(user: RequestUser): Promise<boolean> {
    return Boolean(user.companyId) && (await this.flags.isEnabled(user.companyId!, 'support-chat'));
  }

  async requireEnabled(user: RequestUser): Promise<string> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use support chat.');
    if (user.supportSessionId) throw new ForbiddenException('Support chat is not available during a support access session.');
    if (!(await this.flags.isEnabled(user.companyId, 'support-chat'))) {
      throw new ForbiddenException({ code: 'SUPPORT_CHAT_OFF', message: 'Support chat is not turned on for this workspace yet. Email support instead.' });
    }
    return user.companyId;
  }

  /** The person's latest conversation that is not closed, with its messages; null when there is none. */
  async current(user: RequestUser) {
    await this.requireEnabled(user);
    const conv = await this.prisma.supportConversation.findFirst({
      where: { userId: user.id, status: { not: SupportStatus.CLOSED } },
      orderBy: { createdAt: 'desc' },
    });
    if (!conv) return { conversation: null, messages: [] as CustomerMessage[] };
    const messages = await this.prisma.supportMessage.findMany({ where: { conversationId: conv.id }, orderBy: { createdAt: 'asc' }, take: 500 });
    return { conversation: await this.view(conv), messages: messages.map(toMessage) };
  }

  /** Messages after a cursor (the id of the last message the panel has), for polling. */
  async messagesAfter(user: RequestUser, id: string, after?: string) {
    await this.requireEnabled(user);
    const conv = await this.own(user, id);
    let since: Date | undefined;
    if (after) {
      const cursor = await this.prisma.supportMessage.findFirst({ where: { id: after, conversationId: conv.id }, select: { createdAt: true } });
      since = cursor?.createdAt;
    }
    const messages = await this.prisma.supportMessage.findMany({
      where: { conversationId: conv.id, ...(since ? { createdAt: { gt: since } } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    return { conversation: await this.view(conv), messages: messages.map(toMessage) };
  }

  /**
   * Sends a message: to the open conversation, or a new one if there is none. The same client key twice gives one
   * message (a retry). On a chat the bot owns, the bot starts its reply in the background.
   */
  async send(user: RequestUser, input: { body: string; clientKey: string }) {
    const companyId = await this.requireEnabled(user);
    const body = input.body.trim();
    if (!body) throw new ConflictException('Write a message first.');
    if (body.length > MESSAGE_MAX) throw new ConflictException(`A message can be up to ${MESSAGE_MAX} characters.`);
    const cfg = supportConfig(this.config);

    const result = await this.prisma.$transaction(async (tx) => {
      const open = await tx.supportConversation.findFirst({
        where: { userId: user.id, status: { in: [...ACTIVE_STATUSES, SupportStatus.RESOLVED] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      let conv: SupportConversation | null = null;
      if (open) {
        const locked = await lockConversation(tx, open.id);
        if (locked.status === SupportStatus.RESOLVED) {
          // A retry of a message saved before the chat was resolved returns that message; anything else starts a new
          // conversation (the resolved one can still be reopened explicitly until it closes).
          const prior = await tx.supportMessage.findUnique({ where: { conversationId_clientKey: { conversationId: locked.id, clientKey: input.clientKey } } });
          if (prior) return { conv: locked, message: prior, duplicate: true };
        } else {
          conv = locked;
        }
      }
      if (!conv) {
        conv = await tx.supportConversation.create({ data: { companyId, userId: user.id, subject: body.slice(0, 160) } });
        await addEvent(tx, conv, 'created', user.id);
      }
      const { message, duplicate } = await addMessage(tx, conv, { sender: SupportSender.USER, body, authorId: user.id, clientKey: input.clientKey });
      if (!duplicate) {
        // Writing a message means the person has seen everything before it, on whichever device they wrote from.
        conv = await tx.supportConversation.update({ where: { id: conv.id }, data: { customerReadAt: message.createdAt } });
      }
      if (!duplicate && conv.status === SupportStatus.PENDING_CUSTOMER) {
        conv = await transition(tx, conv, SupportStatus.HUMAN, 'customer', user.id, cfg);
      }
      return { conv, message, duplicate };
    });

    if (!result.duplicate) await this.clearReplyNotice(user.id, result.conv.id);
    if (!result.duplicate && result.conv.status === SupportStatus.BOT) this.bot.schedule(result.conv.id);
    return { conversation: await this.view(result.conv), message: toMessage(result.message) };
  }

  /** "Talk to a person": the bot stops answering, a ticket is opened, and the team is alerted. */
  async askForHuman(user: RequestUser, id: string) {
    await this.requireEnabled(user);
    await this.own(user, id);
    const cfg = supportConfig(this.config);
    // Routing reads team tables that fail closed for tenants, so it runs (cached) before the tenant-scoped transaction.
    const route = await this.routing.route({ category: null, reason: 'the customer asked for a person' });
    const conv = await this.prisma.$transaction(async (tx) => {
      const locked = await lockConversation(tx, id);
      if (locked.status !== SupportStatus.BOT) return locked;
      const moved = await transition(tx, locked, SupportStatus.WAITING_HUMAN, 'customer', user.id, cfg, {}, { reason: 'customer_asked' });
      const ticket = await openTicket(tx, moved, {
        teamId: route.team?.id ?? null,
        category: moved.category,
        reason: 'The customer asked for a person',
        priority: route.priority,
      });
      await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.ticket(ticketRefOf(ticket.seq), route.team?.name ?? null) });
      return moved;
    });
    this.bot.cancel(id);
    if (conv.status === SupportStatus.WAITING_HUMAN) {
      const ticket = await this.prisma.supportEscalation.findFirst({ where: { conversationId: id }, orderBy: { seq: 'desc' }, select: { seq: true } });
      await this.notifier.handover(conv, 'the customer asked for a person', ticket ? { ref: ticketRefOf(ticket.seq), team: route.team?.name ?? null } : undefined);
      await this.assignment.onHandover(conv);
    }
    return { conversation: await this.view(conv) };
  }

  /**
   * Marks replies as seen up to the given message. The marker only moves forward, so a slower device reporting an older
   * message cannot make read replies unread again. It does not touch `version`: reading never races the bot.
   */
  async markRead(user: RequestUser, id: string, messageId: string) {
    await this.requireEnabled(user);
    const conv = await this.own(user, id);
    const message = await this.prisma.supportMessage.findFirst({ where: { id: messageId, conversationId: conv.id }, select: { createdAt: true } });
    if (!message) throw new NotFoundException('That message is not in this conversation.');
    await this.prisma.supportConversation.updateMany({
      where: { id: conv.id, userId: user.id, OR: [{ customerReadAt: null }, { customerReadAt: { lt: message.createdAt } }] },
      data: { customerReadAt: message.createdAt },
    });
    await this.clearReplyNotice(user.id, conv.id);
    return { unread: await this.unreadIn(conv.id) };
  }

  /** The "support replied" notification goes when the chat is read, so the bell and the phone's inbox agree with it. */
  private async clearReplyNotice(userId: string, conversationId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { userId, type: AlertType.SUPPORT_REPLY, referenceId: conversationId, isRead: false },
      data: { isRead: true, readAt: new Date(), status: NotificationStatus.READ },
    });
  }

  /**
   * For the launcher badge on web and mobile: whether chat is on, and the unread replies in the person's current
   * conversation. Cheap enough to poll; returns no message text.
   */
  async unreadSummary(user: RequestUser) {
    if (!user.companyId || user.supportSessionId || !(await this.enabled(user))) return { available: false, conversationId: null, status: null, unread: 0 };
    const conv = await this.prisma.supportConversation.findFirst({
      where: { userId: user.id, status: { not: SupportStatus.CLOSED } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, customerReadAt: true },
    });
    if (!conv) return { available: true, conversationId: null, status: null, unread: 0 };
    return { available: true, conversationId: conv.id, status: conv.status, unread: await this.unreadIn(conv.id, conv.customerReadAt) };
  }

  /** The customer says their question is answered. */
  async resolve(user: RequestUser, id: string) {
    await this.requireEnabled(user);
    await this.own(user, id);
    const cfg = supportConfig(this.config);
    const conv = await this.prisma.$transaction(async (tx) => {
      const locked = await lockConversation(tx, id);
      const moved = await transition(tx, locked, SupportStatus.RESOLVED, 'customer', user.id, cfg, {}, { reason: 'customer_resolved' });
      await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.resolved });
      return moved;
    });
    this.bot.cancel(id);
    return { conversation: await this.view(conv) };
  }

  /** Reopens a resolved conversation within the reopen window: back to a person if one handled it, else the bot. */
  async reopen(user: RequestUser, id: string) {
    await this.requireEnabled(user);
    await this.own(user, id);
    const cfg = supportConfig(this.config);
    const conv = await this.prisma.$transaction(async (tx) => {
      const locked = await lockConversation(tx, id);
      // An open chat is not reopened (409 invalid move); a resolved one only within the reopen window.
      if (locked.status !== SupportStatus.RESOLVED) assertTransition(locked.status, locked.everHuman ? SupportStatus.WAITING_HUMAN : SupportStatus.BOT, 'customer');
      if (!this.canReopen(locked)) {
        throw new ConflictException({ code: 'SUPPORT_REOPEN_CLOSED', message: 'This conversation can no longer be reopened. Start a new one.' });
      }
      const to = locked.everHuman ? SupportStatus.WAITING_HUMAN : SupportStatus.BOT;
      assertTransition(locked.status, to, 'customer');
      const moved = await transition(tx, locked, to, 'customer', user.id, cfg, {}, { reason: 'customer_reopened' });
      await addMessage(tx, moved, { sender: SupportSender.SYSTEM, body: SYSTEM_TEXT.reopened });
      return moved;
    });
    if (conv.status === SupportStatus.WAITING_HUMAN) await this.notifier.handover(conv, 'the customer reopened it');
    return { conversation: await this.view(conv) };
  }

  /** A 1 to 5 rating once the conversation is resolved; can be changed until it closes. */
  async rate(user: RequestUser, id: string, rating: number, comment?: string) {
    await this.requireEnabled(user);
    const conv = await this.own(user, id);
    if (conv.status !== SupportStatus.RESOLVED) throw new ConflictException('You can rate a conversation once it is resolved.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.supportConversation.update({ where: { id }, data: { rating, ratingComment: comment?.trim().slice(0, 500) || null } });
      await addEvent(tx, row, 'rated', user.id, { rating });
      return row;
    });
    return { conversation: await this.view(updated) };
  }

  /**
   * 👍/👎 on one bot reply: the conversation's owner rates a BOT message. A retry with the same value answers the same
   * row (idempotent); changing the rating rewrites it, with the note. A 👎 with a note is a wrong-answer report the
   * admin dashboard reads; the conversation's own rating stays the final word on the chat as a whole.
   */
  async rateHelpful(user: RequestUser, id: string, messageId: string, helpful: boolean, note?: string) {
    await this.requireEnabled(user);
    await this.own(user, id);
    const message = await this.prisma.supportMessage.findFirst({ where: { id: messageId, conversationId: id, sender: SupportSender.BOT }, select: { id: true, sender: true } });
    if (!message) throw new NotFoundException('That reply was not found in this conversation.');
    const cleanNote = note?.trim().slice(0, 500) || null;
    const updated = await this.prisma.supportMessage.update({
      where: { id: message.id },
      data: { helpful, feedbackNote: cleanNote },
    });
    return { id: updated.id, helpful: updated.helpful };
  }

  private canReopen(conv: SupportConversation): boolean {
    const days = supportConfig(this.config).reopenDays;
    return conv.status === SupportStatus.RESOLVED && Boolean(conv.resolvedAt) && Date.now() - conv.resolvedAt!.getTime() < days * 86_400_000;
  }

  /** The conversation if this person started it; otherwise 404 (not 403: whether it exists is not theirs to know). */
  private async own(user: RequestUser, id: string): Promise<SupportConversation> {
    const conv = await this.prisma.supportConversation.findFirst({ where: { id, userId: user.id } });
    if (!conv) throw new NotFoundException('That support conversation does not exist.');
    return conv;
  }

  private async unreadIn(conversationId: string, readAt?: Date | null): Promise<number> {
    if (readAt === undefined) {
      readAt = (await this.prisma.supportConversation.findUnique({ where: { id: conversationId }, select: { customerReadAt: true } }))?.customerReadAt ?? null;
    }
    return this.prisma.supportMessage.count({
      where: { conversationId, sender: { not: SupportSender.USER }, ...(readAt ? { createdAt: { gt: readAt } } : {}) },
    });
  }

  private async view(conv: SupportConversation): Promise<CustomerConversation> {
    // The latest ticket names the request (SUP-<seq>) while its chat is with the team; its team's name too.
    const latestTicket = await this.prisma.supportEscalation.findFirst({
      where: { conversationId: conv.id },
      orderBy: { seq: 'desc' },
      select: { seq: true, teamId: true, resolvedAt: true },
    });
    const withTeam = latestTicket && !latestTicket.resolvedAt;
    return {
      unread: await this.unreadIn(conv.id, conv.customerReadAt),
      id: conv.id,
      status: conv.status,
      createdAt: conv.createdAt.toISOString(),
      resolvedAt: conv.resolvedAt?.toISOString() ?? null,
      rating: conv.rating,
      canReopen: this.canReopen(conv),
      typicalFirstResponseMinutes: await this.typicalFirstResponse(),
      ticketRef: withTeam ? ticketRefOf(latestTicket!.seq) : null,
      teamName: withTeam ? await this.routing.teamName(latestTicket!.teamId) : null,
    };
  }

  private expectation: { value: number | null; at: number } | null = null;

  /**
   * Median minutes from hand-over to a person's first reply over the last 30 days, across all customers. Cached for 5
   * minutes in this process: open panels poll every few seconds, and the figure moves slowly.
   */
  private async typicalFirstResponse(): Promise<number | null> {
    if (this.expectation && Date.now() - this.expectation.at < 300_000) return this.expectation.value;
    const value = await this.computeTypicalFirstResponse();
    this.expectation = { value, at: Date.now() };
    return value;
  }

  private async computeTypicalFirstResponse(): Promise<number | null> {
    const since = new Date(Date.now() - EXPECTATION_DAYS * 86_400_000);
    const rows = await TenantContext.runWithSystemAccess(() =>
      this.prisma.$queryRaw<Array<{ median: number | null; n: bigint }>>`
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (first_human_response_at - waiting_since)) / 60) AS median,
               count(*) AS n
        FROM support_conversations
        WHERE first_human_response_at IS NOT NULL AND waiting_since IS NOT NULL
          AND first_human_response_at >= waiting_since AND first_human_response_at >= ${since}`,
    );
    const row = rows[0];
    if (!row || Number(row.n) < EXPECTATION_SAMPLE || row.median === null) return null;
    return Math.max(1, Math.round(Number(row.median)));
  }
}
