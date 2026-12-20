import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import {
  ChannelLinkStatus,
  ChatChannel,
  ChatMessageStatus,
  ConversationStatus,
  MessageDirection,
  Prisma,
  type Conversation,
  type Message,
  type UserChannelLink,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import { AiOrchestratorService, REPLIES } from '../ai/ai-orchestrator.service';
import { FeedbackService, parseFeedback, ratingHint } from '../ai/feedback.service';
import { SummarizationService } from '../ai/summarization.service';
import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';
import { IntentService } from '../intent/intent.service';
import { LinkService } from '../link/link.service';
import { NotificationCommandService } from '../notifications/notification-command.service';
import { AgentTaskService } from '../tasks/agent-task.service';
import { TaskFlowService } from '../tasks/task-flow.service';

export type InboundText = {
  waMessageId: string;
  from: string;
  text: string;
  timestamp?: Date;
};

export type InboundMedia = {
  waMessageId: string;
  from: string;
  mediaType: string;
  timestamp?: Date;
};

export type WhatsAppSendJob = { messageId: string };

const LINKED_REPLY =
  '✅ WhatsApp linked successfully.\n\nWelcome! ' +
  'Ask me about stock, sales, low stock, top sellers, or what to reorder — in plain language.';

const MEDIA_REPLY =
  "🤖 I can only process text messages right now. Please type your question and I'll answer right away!";

const LINK_COMMAND_REGEX = /^LINK\s+((?:V1-)?[A-Z0-9]{6,12})$/i;

/**
 * A lost unique-constraint race means this exact message was already claimed
 * (inbound waMessageId) or an ACTIVE conversation already exists for the link
 * (partial unique index). Callers treat it as "already handled", not an error.
 */
function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * Lease window for inbound processing (PR-8): must comfortably outlive a
 * normal turn — provider rounds can take minutes (request-timeout × tool
 * rounds) — while still recovering crashed turns promptly.
 */
const INBOUND_LEASE_MS = 15 * 60_000;

/**
 * How long an outbound may stay SENDING before the sweeper reconciles it to
 * DELIVERY_UNKNOWN (PR9.1-2). A live send attempt is bounded by the adapter
 * timeout (15 s) + queue latency; 10 minutes is far beyond both.
 */
const OUTBOUND_SENDING_LEASE_MS = 10 * 60_000;

/** Expired-lease cutoff used by both handling and the recovery sweeper. */
function leaseCutoff(): Date {
  return new Date(Date.now() - INBOUND_LEASE_MS);
}

/** CAS-claim with a FENCING TOKEN (PR9.1-1): the lease clock (`leaseUntil`) and
 * the fence are SEPARATE — the fence is a fresh random token minted per
 * claim. Renewals and commits are conditional on
 * (fence == own AND leaseUntil > now), so a worker that merely exceeded its
 * lease loses commit rights even when no replacement has claimed the message.
 *
 * Exported for release-gate tests (PR9.1 priority 1).
 */
export async function claimInboundLease(prisma: PrismaService, messageId: string): Promise<string | null> {
  const fence = randomUUID();
  const { count } = await prisma.message.updateMany({
    where: {
      id: messageId,
      OR: [{ processingLeaseAt: null }, { processingLeaseAt: { lt: leaseCutoff() } }],
    },
    data: {
      status: ChatMessageStatus.PROCESSING,
      processingLeaseAt: new Date(Date.now() + INBOUND_LEASE_MS),
      processingFence: fence,
    },
  });
  return count === 1 ? fence : null;
}

/**
 * Heartbeat (PR9.1-1): renew the lease ONLY if the fence is still ours AND
 * the lease has not expired. An expired lease is never renewable — pause a
 * worker past its lease and it cannot resurrect its ownership.
 */
export async function renewFence(
  prisma: PrismaService,
  messageId: string,
  fence: string,
): Promise<boolean> {
  const { count } = await prisma.message.updateMany({
    where: {
      id: messageId,
      processingFence: fence,
      processingLeaseAt: { gt: new Date() },
    },
    data: { processingLeaseAt: new Date(Date.now() + INBOUND_LEASE_MS) },
  });
  return count === 1;
}

/**
 * Commit fence (PR9.1-1): true iff the worker still owns an UNEXPIRED lease.
 * Must be called immediately before every operation that creates or modifies
 * a draft and before queueing the reply.
 */
/**
 * Commit fence (PR9.1-1, hardened PR9.2): TRUE iff the worker still owns an
 * UNEXPIRED lease — verified with a single-statement CAS update, never a
 * read-then-act, so there is no gap between verification and the granted
 * window. On success the lease is renewed deep into the future (>= the rest
 * of the commit sequence: queue insert + PROCESSED mark are far inside the
 * granted window; no competing claim can pass until expiry). Must be called
 * immediately before every operation that creates or modifies a draft and
 * before queueing the reply.
 */
export async function ensureFenced(prisma: PrismaService, messageId: string, fence: string): Promise<boolean> {
  const { count } = await prisma.message.updateMany({
    where: {
      id: messageId,
      processingFence: fence,
      processingLeaseAt: { gt: new Date() },
      status: ChatMessageStatus.PROCESSING,
    },
    data: { processingLeaseAt: new Date(Date.now() + INBOUND_LEASE_MS) },
  });
  return count === 1;
}

// ── Context-aware button sets ──────────────────────────────────────────────

const SNAPSHOT_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'snapshot', title: '📊 Get latest' },
  { id: 'low_stock', title: '📦 Low stock' },
  { id: 'revenue', title: '💰 Revenue' },
];

const STOCK_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'low_stock', title: '📦 Low stock' },
  { id: 'create_po', title: '🛒 Create PO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const INVOICE_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'overdue', title: '⚠️ Overdue' },
  { id: 'create_so', title: '📝 Create SO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const SALES_BUTTONS: [QuickReply, QuickReply, QuickReply] = [
  { id: 'revenue', title: '💰 Revenue' },
  { id: 'create_so', title: '📝 Create SO' },
  { id: 'snapshot', title: '📊 Snapshot' },
];

const TASK_BUTTONS: [QuickReply, QuickReply] = [
  { id: 'approve', title: '✅ Approve' },
  { id: 'cancel', title: '❌ Cancel' },
];

/** Buttons bound to one task, so a stale tap can't decide a newer draft. */
function taskButtons(taskNumber?: number): [QuickReply, QuickReply] {
  if (taskNumber == null) return TASK_BUTTONS;
  return [
    { id: `approve #${taskNumber}`, title: '✅ Approve' },
    { id: `cancel #${taskNumber}`, title: '❌ Cancel' },
  ];
}

// ── Reply topic detection ──────────────────────────────────────────────────

const SNAPSHOT_RE =
  /(?:📊|business\s+snapshot|(?:orders?|revenue|low[\s-]?stock|overdue)(?:.{0,80})(?:orders?|revenue|low[\s-]?stock|overdue))/is;
const STOCK_RE =
  /\b(stock|inventory|units?|qty|quantity|reorder|minimum\s+stock|out\s+of\s+stock)\b/i;
const INVOICE_RE =
  /\b(invoice|invoiced|overdue|payment|billing|receivable|outstanding\s+amount)\b/i;
const SALES_RE =
  /\b(sales?\s+order|revenue|customer|selling|sold|top\s+sell)\b/i;

/**
 * True when the message is clearly asking to MODIFY a pending draft, not a
 * greeting or unrelated question (#18). Deliberately narrow: a wide list
 * ("with", "for", "use", "date", "item"…) routed almost every sentence into
 * the AI edit path, where a stray write-tool call would CANCEL the user's
 * pending draft ("superseded by task #…") without them realising. Genuine
 * modifications without a change verb ("use supplier X instead") still match
 * via the draft-specific nouns; anything else gets the safe approve/cancel
 * reminder.
 */
export function looksLikeTaskModification(text: string): boolean {
  return /\b(change|update|modify|edit|revise|replace|swap|instead|rather|wrong|incorrect|correct|fix|redraft|rewrite|make\s+it|reduce|increase|bump|quantity|qty|supplier|customer|amount|price|total)\b/i.test(
    text,
  );
}

@Injectable()
export class ConversationService {
  private readonly logger = new Logger(ConversationService.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis | null | undefined,
    private readonly prisma: PrismaService,
    private readonly links: LinkService,
    private readonly intents: IntentService,
    private readonly orchestrator: AiOrchestratorService,
    private readonly tasks: AgentTaskService,
    private readonly taskFlow: TaskFlowService,
    private readonly notifCommands: NotificationCommandService,
    private readonly summarization: SummarizationService,
    private readonly feedback: FeedbackService,
    @InjectQueue('whatsapp') private readonly whatsappQueue: Queue<WhatsAppSendJob>,
  ) {}

  async handleInboundText(inbound: InboundText): Promise<void> {
    const link = await this.prisma.userChannelLink.findUnique({
      where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } },
    });

    if (!link || link.status !== ChannelLinkStatus.ACTIVE) {
      await this.handleUnlinkedNumber(inbound);
      return;
    }

    const conversation = await this.getOrCreateActiveConversation(link);

    // Claim idempotently: the DB unique index on waMessageId rejects a
    // concurrent redelivery (Meta retries) before any downstream side effect.
    // The old findUnique-then-create pattern raced and could double-reply.
    let inboundMessage: Message;
    try {
      inboundMessage = await this.persistInbound(conversation, inbound);
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.debug(`Duplicate inbound message ending ${inbound.from.slice(-4)} — already claimed`);
        return;
      }
      throw err;
    }

    // Durable lifecycle (PR-8): take the processing lease BEFORE the reply
    // pipeline — the lease instant is this worker's FENCING token (PR-9).
    const fence = await claimInboundLease(this.prisma, inboundMessage.id);
    if (!fence) return;

    // Last-seen is cosmetic and independent: a failure here must never block
    // or abort the reply chain below.
    void this.links.touchLastSeen(link).catch((err: Error) =>
      this.logger.warn(`last-seen update skipped for link ${link.id}: ${err.message}`),
    );

    await this.runReplyPipeline(link, conversation, inbound.text, inboundMessage.id, fence);
  }

  /**
   * One inbound turn's reply pipeline, shared by live handling and crash
   * recovery. Fencing (PR9.1-1): the turn heartbeats by CAS on (own fence AND
   * unexpired lease) while it runs, re-verifies the fence immediately before
   * queuing the reply, and a worker whose lease expired — with or without a
   * takeover — fails every renewal and commit.
   */
  private async runReplyPipeline(
    link: UserChannelLink,
    conversation: Conversation,
    text: string,
    inboundMessageId: string,
    fence: string,
  ): Promise<void> {
    let owned = true;
    let committed = false;
    // Heartbeat: renew the lease while the turn runs; a rejected heartbeat
    // (expired lease or take-over) turns this worker stale.
    const heartbeat = setInterval(
      () =>
        void renewFence(this.prisma, inboundMessageId, fence)
          .then((ok: boolean) => {
            if (!ok) owned = false;
          })
          .catch(() => undefined),
      Math.floor(INBOUND_LEASE_MS / 3),
    );
    heartbeat.unref();

    try {
      const reply = await this.buildReply(link, conversation, text, inboundMessageId, { messageId: inboundMessageId, token: fence });
      // Fencing commit (PR9.1-1): only a worker with its OWN, UNEXPIRED fence
      // queues the reply.
      const stillFenced = await ensureFenced(this.prisma, inboundMessageId, fence);
      if (!owned || !stillFenced) {
        this.logger.warn(
          `Fence lost for message ${inboundMessageId} — lease expired or re-claimed; reply discarded`,
        );
        return;
      }
      committed = true;
      await this.queueReply(conversation, reply);
      void this.summarization
        .maybeSummarize(conversation.id, link.companyId)
        .catch((err: Error) =>
          this.logger.warn(`Summarization for conversation ${conversation.id} failed: ${err.message}`),
        );
    } catch (err: unknown) {
      // Leave PROCESSING under the current lease — the recovery sweeper
      // re-drives this turn after the lease expires.
      this.logger.error(`Conversation turn failed for link ${link.id}: ${(err as Error).message}`);
      return;
    } finally {
      clearInterval(heartbeat);
    }
    // Reaching here means the commit fence passed and the reply is queued.
    if (committed) {
      await this.markProcessed(inboundMessageId);
    }
  }

  /**
   * Abandoned outbound sends (PR9.1-2): a send worker that died between
   * persisting SENDING and persisting the outcome leaves the row stuck. The
   * send may or may not have been accepted by Meta — the outcome is UNKNOWN,
   * so the row is reconciled to DELIVERY_UNKNOWN and NEVER blind-resent.
   */
  async reconcileAbandonedSending(): Promise<number> {
    const cutoff = new Date(Date.now() - OUTBOUND_SENDING_LEASE_MS);
    const { count } = await this.prisma.message.updateMany({
      where: { status: ChatMessageStatus.SENDING, processingLeaseAt: { lt: cutoff } },
      data: {
        status: ChatMessageStatus.DELIVERY_UNKNOWN,
        error: 'Abandoned SENDING state — worker died during send; reconcile with Meta before resending',
      },
    });
    return count;
  }

  /**
   * Meta delivery-status webhooks (PR9.1-2; hardened PR9.2): advance outbound
   * rows by provider message id, strictly monotonic (SENT → DELIVERED → READ;
   * Meta-side sent/failed resolve in-flight and unknown states). A callback
   * whose wamid we do not know yet (send worker accepted the message but died
   * before persisting the id — the webhook race) is BUFFERED and applied when
   * the send worker persists the provider id (applyBufferedDeliveryOnSend).
   */
  async handleDeliveryStatuses(
    updates: Array<{ id: string; status: string; timestamp?: Date }>,
  ): Promise<void> {
    for (const u of updates) {
      if (!u.id) continue;
      const target = u.status === 'read'
        ? { to: ChatMessageStatus.READ, from: [ChatMessageStatus.DELIVERED, ChatMessageStatus.SENT] }
        : u.status === 'delivered'
          ? { to: ChatMessageStatus.DELIVERED, from: [ChatMessageStatus.SENT, ChatMessageStatus.DELIVERY_UNKNOWN] }
          : u.status === 'failed'
            ? {
                to: ChatMessageStatus.FAILED,
                from: [ChatMessageStatus.SENDING, ChatMessageStatus.QUEUED, ChatMessageStatus.SENT, ChatMessageStatus.DELIVERY_UNKNOWN],
                note: 'Meta delivery callback: failed',
              }
            : u.status === 'sent'
              ? { to: ChatMessageStatus.SENT, from: [ChatMessageStatus.SENDING], note: 'Meta delivery callback: sent' }
              : null;
      if (!target) continue;
      const { count } = await this.prisma.message.updateMany({
        where: { waMessageId: u.id, status: { in: target.from } },
        data: 'note' in (target as Record<string, unknown>)
          ? { status: target.to, error: (target as { note: string }).note }
          : { status: target.to },
      });
      // Webhook race (PR9.2): the callback beat the send worker's
      // provider-id persist — hold it briefly; the worker applies the event
      // when it persists the id.
      if (count === 0) await this.bufferUnmatchedDelivery(u.id, u.status);
    }
  }

  /**
   * Pending-delivery buffer (PR9.2): Redis-backed (cluster-wide) with 10 min
   * TTL; degrades to a small per-instance map only when Redis is absent —
   * bounded to 500 entries so memory cannot grow unbounded.
   */
  private static readonly DELIVERY_BUFFER_TTL_S = 600;
  private static readonly DELIVERY_BUFFER_CAP = 500;
  private readonly pendingDeliveriesFallback = new Map<string, { status: string; at: number }>();

  async bufferUnmatchedDelivery(wamid: string, status: string): Promise<void> {
    if (this.redis) {
      await this.redis
        .set(`ai:delivery:pending:${wamid}`, status, 'EX', ConversationService.DELIVERY_BUFFER_TTL_S)
        .catch((err: Error) =>
          this.logger.warn(`Delivery buffer (redis) failed for ${wamid}: ${err.message}`),
        );
      return;
    }
    if (this.pendingDeliveriesFallback.size >= ConversationService.DELIVERY_BUFFER_CAP) {
      const oldest = this.pendingDeliveriesFallback.keys().next().value;
      if (oldest) this.pendingDeliveriesFallback.delete(oldest);
    }
    this.pendingDeliveriesFallback.set(wamid, { status, at: Date.now() });
  }

  /** Pop a buffered delivery callback for a provider message id (if any). */
  async takePendingDelivery(wamid: string): Promise<string | null> {
    if (this.redis) {
      const status = await this.redis
        .get(`ai:delivery:pending:${wamid}`)
        .catch(() => null);
      if (!status) return null;
      await this.redis.del(`ai:delivery:pending:${wamid}`).catch(() => undefined);
      return status;
    }
    const e = this.pendingDeliveriesFallback.get(wamid);
    if (!e) return null;
    this.pendingDeliveriesFallback.delete(wamid);
    if (Date.now() - e.at > ConversationService.DELIVERY_BUFFER_TTL_S) return null;
    return e.status;
  }

  /**
   * Called by the send worker right after persisting SENT + the provider
   * message id: applies any delivery callback that raced ahead of us.
   */
  async applyBufferedDeliveryOnSend(messageId: string, providerMessageId: string | null): Promise<void> {
    if (!providerMessageId) return;
    const status = await this.takePendingDelivery(providerMessageId);
    if (!status) return;
    const target = status === 'read'
      ? { to: ChatMessageStatus.READ, from: [ChatMessageStatus.SENT, ChatMessageStatus.DELIVERED] }
      : status === 'delivered'
        ? { to: ChatMessageStatus.DELIVERED, from: [ChatMessageStatus.SENT] }
        : status === 'failed'
          ? { to: ChatMessageStatus.FAILED, from: [ChatMessageStatus.SENT] }
          : null;
    if (!target) return;
    await this.prisma.message.updateMany({
      where: { id: messageId, status: { in: target.from } },
      data: { status: target.to },
    });
  }

  private async markProcessed(messageId: string): Promise<void> {
    await this.prisma.message.update({
      where: { id: messageId },
      data: { status: ChatMessageStatus.PROCESSED, processingLeaseAt: null },
    }).catch((err: Error) =>
      this.logger.warn(`Could not mark message ${messageId} PROCESSED: ${err.message}`),
    );
  }

  /**
   * Crash recovery (PR-8): re-drive inbound turns that died between claiming
   * and replying. Called by the recovery sweeper (system access, no request).
   * Idempotent by construction: the processing lease is CAS-claimed, an
   * already-queued outbound reply reconciles the row without a re-run, and
   * the approval side is guarded by atomic task transitions even if the
   * decision pipeline replays.
   */
  async recoverStaleInbound(): Promise<number> {
    const stale = await this.prisma.message.findMany({
      where: {
        status: { in: [ChatMessageStatus.RECEIVED, ChatMessageStatus.PROCESSING] },
        createdAt: { lt: leaseCutoff() },
        OR: [{ processingLeaseAt: null }, { processingLeaseAt: { lt: leaseCutoff() } }],
        body: { not: { startsWith: '[' } }, // media placeholders are never re-driven
        type: 'text',
        direction: MessageDirection.IN,
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
      include: { conversation: { include: { userChannelLink: true } } },
    });

    let recovered = 0;
    for (const message of stale) {
      try {
        const lease = await claimInboundLease(this.prisma, message.id);
        if (!lease) continue;
        const link = message.conversation.userChannelLink;
        if (link.status !== ChannelLinkStatus.ACTIVE) continue;

        // Already answered before the crash? (reply row exists) — reconcile
        // only; the queued send job still delivers it.
        const answered = await this.prisma.message.findFirst({
          where: {
            conversationId: message.conversationId,
            direction: MessageDirection.OUT,
            id: { not: message.id },
            createdAt: { gte: message.createdAt },
          },
          select: { id: true, type: true, status: true },
        });
        if (answered) {
          // Queue/database consistency (PR-9-B): the reply row exists, but the
          // enqueued send job may have been lost to the same crash — re-enqueue
          // any still-QUEUED answer under a STABLE job id (BullMQ de-dupes
          // against the original), and mark the turn done.
          if (answered.status === ChatMessageStatus.QUEUED) {
            await this.whatsappQueue.add(
              answered.type === 'interactive' ? 'send-interactive' : 'send-text',
              { messageId: answered.id },
              { jobId: answered.id },
            );
          }
          await this.markProcessed(message.id);
          continue;
        }
        // `lease` here is the FENCE TOKEN returned by claimInboundLease.
        await this.runReplyPipeline(
          link,
          message.conversation,
          message.body ?? '',
          message.id,
          lease as string,
        );
        recovered++;
      } catch (err: unknown) {
        this.logger.warn(
          `Recovery of message ${message.id} failed: ${(err as Error).message} — will retry after the lease expires`,
        );
      }
    }
    return recovered;
  }

  /** Handle non-text messages (voice, image, document, etc.) with a friendly reply. */
  async handleInboundMedia(inbound: InboundMedia): Promise<void> {
    const link = await this.prisma.userChannelLink.findUnique({
      where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } },
    });
    if (!link || link.status !== ChannelLinkStatus.ACTIVE) return;

    const conversation = await this.getOrCreateActiveConversation(link);
    const inboundMediaId = await (async () => {
      try {
        const stored = await this.persistInbound(conversation, {
          waMessageId: inbound.waMessageId,
          from: inbound.from,
          text: `[${inbound.mediaType}]`,
          timestamp: inbound.timestamp,
        });
        return stored.id;
      } catch (err) {
        if (isUniqueViolation(err)) {
          this.logger.debug(`Duplicate inbound media message ending ${inbound.from.slice(-4)} — already claimed`);
          return null;
        }
        throw err;
      }
    })();
    if (!inboundMediaId) return;
    await claimInboundLease(this.prisma, inboundMediaId);
    await this.queueOutboundText(conversation, MEDIA_REPLY);
    await this.markProcessed(inboundMediaId);
  }

  private async buildReply(
    link: UserChannelLink,
    conversation: Conversation,
    rawText: string,
    inboundMessageId: string,
    fence?: { messageId: string; token: string },
  ): Promise<OutboundReply> {
    // 1. Notification preference commands — must execute before intent/AI.
    const notifCommand = this.notifCommands.detect(rawText);
    if (notifCommand) return this.notifCommands.execute(link, notifCommand);

    // 2. Task pending — approve/cancel takes priority.
    const pending = await this.tasks.findPending(conversation.id);
    if (pending) {
      const decision = await this.taskFlow.handleDecision(link, pending, rawText);
      if (decision) return { body: decision };
      // Only route to AI when the message looks like a modification ("change qty to 5",
      // "use supplier X instead"). Greetings, thanks, and unrelated messages get the
      // task reminder so approve/cancel buttons always appear on meaningful context —
      // never on a generic "Hello again!" that confuses the user into accidental approval.
      if (looksLikeTaskModification(rawText)) {
        const reply = await this.orchestrator.respond(link, conversation, rawText, inboundMessageId, pending, fence);
        const body = reply === REPLIES.notConfigured ? this.taskFlow.pendingReminder(pending) : reply;
        return { body, buttons: taskButtons(pending.taskNumber) };
      }
      return { body: this.taskFlow.pendingReminder(pending), buttons: taskButtons(pending.taskNumber) };
    }

    // 3. Feedback rating on the previous AI answer (PR-4). Deliberately after
    // the pending-task block: while a draft is pending, a bare 👍 is an
    // approval, never a rating — explicit approval wins.
    const requestedRating = parseFeedback(rawText);
    if (requestedRating) {
      const ratingReply = await this.feedback.rate(conversation.id, rawText);
      return { body: ratingReply.body };
    }

    // 4. Translate button IDs to natural-language queries before intent/AI routing.
    const text = this.intents.resolveButtonId(rawText);

    // 4. Intent tier (free, instant, no AI call).
    const intentReply = this.intents.match(text);
    if (intentReply) return intentReply;

    // 5. AI tier. Buttons are grounded in actual state, not reply prose
    // (#19): a pending draft after the turn decides task buttons — the old
    // draft-keyword sniffing attached Approve/Cancel to any reply containing
    // "cancel" ("you can cancel anytime").
    const aiText = await this.orchestrator.respond(link, conversation, text, inboundMessageId, undefined, fence);
    const pendingAfterTurn = await this.tasks.findPending(conversation.id);
    const out = this.postProcessAiReply(aiText, pendingAfterTurn?.taskNumber);
    // Remind the user they can rate, but never inside an approval context
    // where 👍 already means "approve".
    if (pendingAfterTurn == null) return { ...out, body: `${out.body}\n\n${ratingHint()}` };
    return out;
  }

  /**
   * Attach context-aware quick-reply buttons to an AI response based on the
   * topic of the reply, so the user can naturally continue the conversation.
   * A pending draft always wins: its decision is the most actionable next
   * step and buttons must match what the approval flow will accept.
   */
  private postProcessAiReply(text: string, taskNumber?: number): OutboundReply {
    if (taskNumber != null) return { body: text, buttons: taskButtons(taskNumber) };
    if (SNAPSHOT_RE.test(text)) return { body: text, buttons: SNAPSHOT_BUTTONS };
    if (INVOICE_RE.test(text))  return { body: text, buttons: INVOICE_BUTTONS };
    if (SALES_RE.test(text))    return { body: text, buttons: SALES_BUTTONS };
    if (STOCK_RE.test(text))    return { body: text, buttons: STOCK_BUTTONS };
    return { body: text };
  }

  async queueReply(conversation: Conversation, reply: OutboundReply): Promise<void> {
    if (reply.buttons?.length) {
      await this.queueOutboundInteractive(conversation, reply.body, reply.buttons);
    } else {
      await this.queueOutboundText(conversation, reply.body);
    }
  }

  /** @deprecated Use queueReply */
  async queueOutbound(conversation: Conversation, _to: string, body: string): Promise<void> {
    await this.queueOutboundText(conversation, body);
  }

  private async queueOutboundText(conversation: Conversation, body: string): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'text',
        body,
        status: ChatMessageStatus.QUEUED,
      },
    });
    // Stable job id (PR-9-B): enqueue retries and recovery re-enqueues
    // de-duplicate against the original job instead of double-sending.
    await this.whatsappQueue.add('send-text', { messageId: message.id }, { jobId: message.id });
  }

  private async queueOutboundInteractive(
    conversation: Conversation,
    body: string,
    buttons: [QuickReply, ...QuickReply[]],
  ): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'interactive',
        body,
        payload: { buttons } as object,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.whatsappQueue.add(
      'send-interactive',
      { messageId: message.id },
      { jobId: message.id },
    );
  }

  private async handleUnlinkedNumber(inbound: InboundText): Promise<void> {
    const match = LINK_COMMAND_REGEX.exec(inbound.text.trim());
    if (!match) {
      this.logger.debug(`Ignoring message from unlinked number ending ${inbound.from.slice(-4)}`);
      return;
    }
    const result = await this.links.redeemLinkToken(inbound.from, match[1]);
    if (!result) {
      this.logger.debug(`Rejected LINK attempt from number ending ${inbound.from.slice(-4)}`);
      return;
    }
    const conversation = await this.getOrCreateActiveConversation(result.link);
    let linkedMessageId: string | null = null;
    try {
      linkedMessageId = (await this.persistInbound(conversation, inbound)).id;
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.debug(`Duplicate LINK message ending ${inbound.from.slice(-4)} — already claimed`);
        return;
      }
      throw err;
    }
    await claimInboundLease(this.prisma, linkedMessageId);
    await this.queueOutboundText(conversation, LINKED_REPLY);
    await this.markProcessed(linkedMessageId);
  }

  private async getOrCreateActiveConversation(link: UserChannelLink): Promise<Conversation> {
    const existing = await this.prisma.conversation.findFirst({
      where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) return existing;
    try {
      return await this.prisma.conversation.create({
        data: { companyId: link.companyId, userChannelLinkId: link.id },
      });
    } catch (err) {
      // Two first messages racing: the partial unique index lets exactly one
      // insert through — the loser reuses the winner's row instead of
      // splitting the thread across two ACTIVE conversations.
      if (isUniqueViolation(err)) {
        const winner = await this.prisma.conversation.findFirst({
          where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
        });
        if (winner) return winner;
      }
      throw err;
    }
  }

  private async persistInbound(conversation: Conversation, inbound: InboundText) {
    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: MessageDirection.IN,
          waMessageId: inbound.waMessageId || null,
          body: inbound.text,
          status: ChatMessageStatus.RECEIVED,
        },
      }),
      this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: inbound.timestamp ?? new Date() },
      }),
    ]);
    return message;
  }
}
