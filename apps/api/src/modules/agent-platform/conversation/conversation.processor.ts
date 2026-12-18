import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { ChatMessageStatus, type Prisma, type UserChannelLink } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import type Redis from 'ioredis';
import { JobFailureService } from '@/common/queues/job-failure.service';
import { MetricsService } from '@/common/observability/metrics.service';
import { PrismaService } from '@/prisma/prisma.service';
import { DocumentPdfService } from '@/common/pdf/document-pdf.service';
import { runJobAsCompany } from '@/common/tenant/job-tenant';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import type { DocumentReply, FlowReply, ListChoice, QuickReply } from '../channels/channel-adapter.interface';
import { LinkService } from '../link/link.service';
import type { WhatsAppSendJob } from './conversation.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { isWindowOpen } from './whatsapp-window';

/** How long one worker's send of a message stays claimed, so two workers can never send it at once. */
const SEND_CLAIM_TTL_MS = 60_000;

type InteractivePayload = { buttons: QuickReply[] };
type ListPayload = { list?: Omit<ListChoice, 'prompt'> };
type DocumentPayload = { document?: DocumentReply };
type FlowPayload = { flow?: FlowReply };

/** Why a file could not be made for this person, in words they can act on; null when it is not a refusal to explain. */
function documentRefusal(err: unknown): string | null {
  const name = err instanceof Error ? err.constructor.name : '';
  if (name === 'ForbiddenException') return 'Your account may not open that document.';
  if (name === 'NotFoundException') return 'That document could not be found.';
  if (name === 'BadRequestException') return 'That document cannot be made as a PDF.';
  return null;
}

@Processor('whatsapp')
export class ConversationProcessor extends WorkerHost {
  private readonly logger = new Logger(ConversationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapter: WhatsAppAdapter,
    private readonly failures: JobFailureService,
    private readonly metrics: MetricsService,
    private readonly links: LinkService,
    private readonly pdfs: DocumentPdfService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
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
    if (!message || message.status === ChatMessageStatus.SENT) {
      return { sent: false };
    }

    // One send job can be run twice at once (a stalled worker is handed to another while the first
    // is still mid-send). The claim makes the second wait for a retry instead of racing it; it
    // expires on its own when the first worker dies. Redis down: send as before rather than stop.
    const claim = `wa-send-inflight:${job.data.messageId}`;
    let claimed = false;
    try {
      claimed = (await this.redis.set(claim, '1', 'PX', SEND_CLAIM_TTL_MS, 'NX')) === 'OK';
    } catch {
      claimed = true;
    }
    if (!claimed) throw new Error(`WhatsApp send for ${job.data.messageId} is still in flight`);
    try {
      return await this.send(message, job.name);
    } finally {
      this.redis.del(claim).catch(() => undefined);
    }
  }

  /** The body of one send, from the already-read message row to Meta's answer. */
  private async send(
    message: Prisma.MessageGetPayload<{ include: { conversation: { include: { userChannelLink: true } } } }>,
    jobName: string,
  ): Promise<{ sent: boolean; providerMessageId?: string | null }> {
    if (!this.adapter.isConfigured()) {
      const error = 'WhatsApp adapter not configured; message not sent';
      await this.markFailed(message.id, error);
      throw new UnrecoverableError(error);
    }

    const phoneNumber = message.conversation.userChannelLink.phoneNumber;
    const body = message.body ?? '';
    let result: { providerMessageId: string | null };

    if (jobName === 'send-interactive' && message.type === 'interactive') {
      const payload = message.payload as InteractivePayload | null;
      const buttons = payload?.buttons ?? [];
      // Free-form like a list: Meta refuses anything outside the 24-hour window, and that refusal is
      // a clear failure rather than five retries against a closed door.
      if (!(await isWindowOpen(this.prisma, message.conversation.userChannelLink.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; buttons cannot be sent');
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
    } else if (jobName === 'send-list' && message.type === 'interactive-list') {
      const list = (message.payload as ListPayload | null)?.list;
      if (!list?.rows?.length) {
        this.logger.warn(`List message ${message.id} has no rows; falling back to text`);
        if (!(await isWindowOpen(this.prisma, message.conversation.userChannelLink.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; the message cannot be sent');
        result = await this.adapter.sendText({ to: phoneNumber, body });
      } else {
        // Free-form messages need Meta's 24-hour window: a closed one is a clear failure, not a retry loop.
        if (!(await isWindowOpen(this.prisma, message.conversation.userChannelLink.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; a list cannot be sent');
        result = await this.adapter.sendList({ to: phoneNumber, body, buttonText: list.buttonText, rows: list.rows, sectionTitle: list.sectionTitle });
      }
    } else if (jobName === 'send-flow' && message.type === 'flow') {
      const flow = (message.payload as FlowPayload | null)?.flow;
      if (!flow) throw new UnrecoverableError('Form message has nothing to send');
      if (!(await isWindowOpen(this.prisma, message.conversation.userChannelLink.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; a form cannot be sent');
      result = await this.adapter.sendFlow({ ...flow, to: phoneNumber, body });
    } else if (jobName === 'send-document' && message.type === 'document') {
      const document = (message.payload as DocumentPayload | null)?.document;
      if (!document) throw new UnrecoverableError('Document message has no document to send');
      result = await this.sendDocument(message.conversation.userChannelLink, phoneNumber, body, document);
    } else {
      if (!(await isWindowOpen(this.prisma, message.conversation.userChannelLink.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; the message cannot be sent');
      result = await this.adapter.sendText({ to: phoneNumber, body });
    }

    await this.prisma.message.update({
      where: { id: message.id },
      data: {
        status: ChatMessageStatus.SENT,
        waMessageId: result.providerMessageId,
        error: null,
        // A form's token and data have done their job: only which form it was stays.
        ...(message.type === 'flow' ? { payload: this.withoutFlowSecrets(message.payload) } : {}),
      },
    });
    return { sent: true, providerMessageId: result.providerMessageId };
  }

  /**
   * The PDF of a record, made now as the person it is for (so their permissions and shop scope apply at this moment, and
   * nothing is stored), uploaded and sent. When the person may not have it, or it is gone, they are told in a line instead
   * of getting silence, and the job is not retried.
   */
  private async sendDocument(
    link: UserChannelLink,
    to: string,
    caption: string,
    document: DocumentReply,
  ): Promise<{ providerMessageId: string | null }> {
    if (!(await isWindowOpen(this.prisma, link.id))) throw new UnrecoverableError('WhatsApp 24-hour window is closed; a document cannot be sent');
    const rendered = await runJobAsCompany(
      'whatsapp document',
      () => link.companyId,
      async () => {
        const user = await this.links.buildRequestUser(link);
        if (!user) return { refusal: 'Your account is not active, so I cannot send that.' } as const;
        try {
          return { file: await this.pdfs.renderPdf(user, document.kind, document.id) } as const;
        } catch (err) {
          const refusal = documentRefusal(err);
          if (refusal) return { refusal } as const;
          throw err;
        }
      },
      this.logger,
    );
    if ('refusal' in rendered) {
      // A copy offered after a success is dropped without a word; one the person asked for is explained.
      if (!document.optional) await this.adapter.sendText({ to, body: `⚠️ ${rendered.refusal}` });
      throw new UnrecoverableError(`Document not sent: ${rendered.refusal}`);
    }
    return this.adapter.sendDocument({
      to,
      buffer: rendered.file.buffer,
      filename: document.filename ?? rendered.file.filename,
      mimeType: rendered.file.contentType,
      ...(caption ? { caption } : {}),
    });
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
    // Every failed attempt raises this event, and there are still attempts to come. Marking the
    // message FAILED (and discarding a form's token) now would break the retries that follow —
    // a form whose token was scrubbed can never be sent by a later attempt. So only the last
    // attempt, or a send that will never be retried, is allowed to say FAILED.
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < attempts && !(err instanceof UnrecoverableError)) return;
    await this.markFailed(job.data.messageId, err.message).catch(() => undefined);
  }

  /** The saved form message without its token and data (the session keeps only the token's hash). */
  private withoutFlowSecrets(payload: unknown): Prisma.InputJsonValue {
    const flow = (payload as FlowPayload | null)?.flow;
    const { flow: _flow, ...rest } = (payload ?? {}) as Record<string, unknown>;
    return { ...rest, ...(flow ? { flow: { flowKey: flow.flowKey, flowId: flow.flowId, screen: flow.screen } } : {}) } as Prisma.InputJsonValue;
  }

  private async markFailed(messageId: string, error: string): Promise<void> {
    const message = await this.prisma.message.findUnique({ where: { id: messageId }, select: { type: true, payload: true } });
    await this.prisma.message.update({
      where: { id: messageId },
      data: {
        status: ChatMessageStatus.FAILED,
        error,
        // A form that could not be sent will not be answered: its token is no use, so it is not kept.
        ...(message?.type === 'flow' ? { payload: this.withoutFlowSecrets(message.payload) } : {}),
      },
    });
  }
}
