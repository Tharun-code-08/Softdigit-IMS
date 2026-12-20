import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ChatMessageStatus } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { JobFailureService } from '@/common/queues/job-failure.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { PrismaService } from '@/prisma/prisma.service';
import { WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import type { QuickReply } from '../channels/channel-adapter.interface';
import type { WhatsAppSendJob } from './conversation.service';
import { ConversationService } from './conversation.service';
import { TenantContext } from '../../../common/tenant/tenant-context';

type InteractivePayload = { buttons: QuickReply[] };

/** Delivery states that already went out — the send must never be repeated. */
const TERMINAL_STATUSES = new Set<ChatMessageStatus>([
  ChatMessageStatus.SENT,
  ChatMessageStatus.DELIVERED,
  ChatMessageStatus.READ,
  // Unknown delivery outcome: never auto-resent; reconciled explicitly (PR-8).
  ChatMessageStatus.DELIVERY_UNKNOWN,
]);

/**
 * True when the send failed in a way that leaves the delivery outcome
 * unknown: client timeout (the request may have been delivered) or a
 * low-level network error (the request may have reached Meta). HTTP status
 * rejections from the adapter are definite failures instead.
 */
function isAmbiguousSendError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  // Node fetch network failures surface as TypeError("fetch failed").
  if (err instanceof TypeError) return true;
  return err.message.includes('fetch failed');
}

@Processor('whatsapp')
export class ConversationProcessor extends WorkerHost {
  private readonly logger = new Logger(ConversationProcessor.name);

  constructor(
    private readonly conversations: ConversationService,
    private readonly prisma: PrismaService,
    private readonly adapter: WhatsAppAdapter,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
  ) {
    super();
  }

  /**
   * Background job with no request: system access is explicit rather than the
   * implicit no-context fallback (#239).
   */
  process(job: Job<WhatsAppSendJob>,) {
    return TenantContext.runWithSystemAccess(() => this.handle(job));
  }

  private async handle(
    job: Job<WhatsAppSendJob>,
  ): Promise<{ sent: boolean; providerMessageId?: string | null }> {
    const message = await this.prisma.message.findUnique({
      where: { id: job.data.messageId },
      include: { conversation: { include: { userChannelLink: true } } },
    });
    // Terminal delivery statuses (READ implies prior SENT) are never re-sent.
    if (!message || TERMINAL_STATUSES.has(message.status)) {
      return { sent: false };
    }

    if (!this.adapter.isConfigured()) {
      const error = 'WhatsApp adapter not configured; message not sent';
      await this.markFailed(message.id, error);
      throw new UnrecoverableError(error);
    }

    // PR9.1-2 — persistent SENDING state machine:
    //   QUEUED → SENDING → SENT / FAILED / DELIVERY_UNKNOWN.
    // SENDING is persisted BEFORE contacting Meta. If a previous attempt died
    // mid-send (crash after Meta accepted, before SENT was persisted) this row
    // is still SENDING — the outcome is unknown, so it is reconciled to
    // DELIVERY_UNKNOWN instead of blind-resent by a BullMQ retry.
    if (message.status === ChatMessageStatus.SENDING) {
      const detail =
        'Abandoned SENDING state from a crashed send attempt — outcome unknown. Reconciled to DELIVERY_UNKNOWN; do not resend without checking Meta.';
      this.logger.warn(`${detail} (message ${message.id})`);
      await this.markUnknownOutcome(message.id, detail);
      throw new UnrecoverableError(detail);
    }
    if (message.status !== ChatMessageStatus.QUEUED) {
      // FAILED rows only resume through a reconcile-driven QUEUED transition.
      return { sent: false };
    }
    // Persist SENDING before the external call; the CAS makes double-workers
    // impossible — exactly one attempt claims a QUEUED row.
    const claimed = await this.prisma.message.updateMany({
      where: { id: message.id, status: ChatMessageStatus.QUEUED },
      data: { status: ChatMessageStatus.SENDING, processingLeaseAt: new Date() },
    });
    if (claimed.count === 0) {
      return { sent: false };
    }

    const phoneNumber = message.conversation.userChannelLink.phoneNumber;
    const body = message.body ?? '';
    let result: { providerMessageId: string | null };

    try {
      if (job.name === 'send-interactive' && message.type === 'interactive') {
        const payload = message.payload as InteractivePayload | null;
        const buttons = payload?.buttons ?? [];
        if (buttons.length === 0) {
          // Buttons missing — degrade to plain text gracefully.
          this.logger.warn(`Interactive message ${message.id} has no buttons; falling back to text`);
          result = await this.adapter.sendText({ to: phoneNumber, body });
        } else {
          result = await this.adapter.sendInteractive({
            to: phoneNumber,
            body,
            buttons: buttons as [QuickReply, ...QuickReply[]],
          });
        }
      } else {
        result = await this.adapter.sendText({ to: phoneNumber, body });
      }
    } catch (err) {
      // A timeout or network failure AFTER the request left this process may
      // still have been delivered (PR-8): the outcome is recorded EXPLICITLY
      // as DELIVERY_UNKNOWN — a terminal state that is never auto-resent and
      // is reconciled via the ops endpoint once Meta is consulted.
      if (isAmbiguousSendError(err)) {
        const detail = `Send outcome unknown: ${(err as Error).message}. Marked DELIVERY_UNKNOWN — reconcile with Meta before resending.`;
        this.logger.warn(`${detail} (message ${message.id})`);
        await this.markUnknownOutcome(message.id, detail);
        throw new UnrecoverableError(detail);
      }
      // Definite provider rejection (HTTP status error): return the row to
      // QUEUED so the next BullMQ attempt re-runs the SENDING claim; if all
      // attempts exhaust, onFailed records FAILED (terminal states excluded).
      await this.prisma.message.updateMany({
        where: { id: message.id, status: ChatMessageStatus.SENDING },
        data: { status: ChatMessageStatus.QUEUED, error: (err as Error).message },
      });
      throw err;
    }

    await this.prisma.message.update({
      where: { id: message.id },
      data: { status: ChatMessageStatus.SENT, waMessageId: result.providerMessageId, error: null },
    });
    // Webhook race (PR9.2): apply any delivery callback that arrived before
    // the provider id was persisted.
    await this.conversations
      .applyBufferedDeliveryOnSend(message.id, result.providerMessageId)
      .catch((err: Error) =>
        this.logger.warn(`Buffered delivery apply failed for ${message.id}: ${err.message}`),
      );
    return { sent: true, providerMessageId: result.providerMessageId };
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<WhatsAppSendJob>) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration
      .labels('whatsapp', String(job.name), 'completed')
      .observe(Math.max(0, durationSec));
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<WhatsAppSendJob>, err: Error) {
    const durationSec = (Date.now() - (job.processedOn ?? Date.now())) / 1000;
    this.metrics.bullJobDuration
      .labels('whatsapp', String(job.name), 'failed')
      .observe(Math.max(0, durationSec));
    await this.failures.record(job, err);
    // DELIVERY_UNKNOWN is a reconciled state, not a failure — a job's generic
    // failure marking (e.g. after the explicit unknown-outcome transition)
    // must never overwrite it.
    await this.markFailedGuarded(job.data.messageId, err.message).catch(() => undefined);
  }

  private async markFailed(messageId: string, error: string): Promise<void> {
    await this.prisma.message.update({
      where: { id: messageId },
      data: { status: ChatMessageStatus.FAILED, error },
    });
  }

  private async markUnknownOutcome(messageId: string, error: string): Promise<void> {
    await this.prisma.message.update({
      where: { id: messageId },
      data: { status: ChatMessageStatus.DELIVERY_UNKNOWN, error },
    });
  }

  /** FAILED marking that downgrades neither SENT-family nor DELIVERY_UNKNOWN. */
  private async markFailedGuarded(messageId: string, error: string): Promise<void> {
    await this.prisma.message.updateMany({
      where: {
        id: messageId,
        status: { notIn: [ChatMessageStatus.SENT, ChatMessageStatus.DELIVERED, ChatMessageStatus.READ, ChatMessageStatus.DELIVERY_UNKNOWN] },
      },
      data: { status: ChatMessageStatus.FAILED, error },
    });
  }
}
