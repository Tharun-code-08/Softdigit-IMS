import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DocumentEmailStatus, DocumentEmailTrigger, Prisma } from '@prisma/client';
import type { DocumentEmailOutbox } from '@prisma/client';
import { Queue } from 'bullmq';
import { MailService } from '../../common/mail/mail.service';
import type { EmailDeliveryResult } from '../../common/mail/mail.service';
import { MailRefusedError, describeMailFailure, mailSenderOf } from '../../common/mail/mail-failure';
import type { MailFailure, MailFailureCode } from '../../common/mail/mail-failure';
import { PrismaService } from '../../prisma/prisma.service';
import type { SentVia } from '../email-senders/email-sender.constants';
import {
  CLAIM_TTL_MS,
  DOCUMENT_EMAIL_QUEUE,
  MAX_BACKGROUND_RETRIES,
  STUCK_AFTER_MS,
  SWEEP_BATCH,
  SWEEP_IDLE_MS,
  backgroundRetryDelayMs,
} from '../document-email/document-email.constants';

const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** The outbox columns that say how a mail went out (sender mode, From, Reply-To), from what the mail service answered. */
export function sentSenderColumns(delivery: EmailDeliveryResult) {
  return { senderMode: delivery.sentVia ?? null, fromEmail: delivery.from || null, fromName: delivery.fromName ?? null, replyTo: delivery.replyTo || null };
}

/**
 * The same columns for a send that failed, when the mail service knew who it was going out as (a failed relay send is
 * then still listed as the platform address's mail); nothing when it failed before a sender was chosen.
 */
export function failedSenderColumns(error: unknown) {
  const sender = mailSenderOf(error);
  return sender ? { senderMode: sender.sentVia, fromEmail: sender.fromEmail, fromName: sender.fromName, replyTo: sender.replyTo } : {};
}

export type TransientAttachment = { filename: string; content: Buffer | string; contentType?: string };

/** What the outbox keeps for mail that is written in full when it is queued. */
export type PreparedMailPayload = {
  kind: 'prepared';
  fromName?: string;
  /** Also record the send in the dedupe log (template, entity and recipient), as reminders do. */
  dedupe?: boolean | DedupeKey;
  /** The mail carried a file that is only kept while it is being sent, so it cannot be sent again from the log. */
  transientAttachments?: boolean;
};

/** The entity the dedupe log is keyed by, when it is not the one the log row is about. */
export type DedupeKey = { entityType: string; entityId: string };

export type BusinessMailInput = {
  companyId: string;
  shopId?: string | null;
  sentById?: string | null;
  /** What the mail is about: 'rfq', 'statement', 'payment-request', 'invoice-reminder', ... */
  entityType: string;
  entityId?: string | null;
  documentNumber?: string;
  templateId: string;
  trigger?: DocumentEmailTrigger;
  message: {
    to: string;
    cc?: string[];
    bcc?: string[];
    subject: string;
    text: string;
    html: string;
    fromName?: string;
    attachments?: TransientAttachment[];
  };
  dedupe?: boolean | DedupeKey;
  /** The same key for the same workspace gives one email; the second call returns the first one's outcome. */
  idempotencyKey?: string | null;
  /** With a key: a send that failed for good is tried again under it, instead of answering with that failure. */
  resendFailed?: boolean;
  /** 'inline' sends now and waits; 'queue' answers at once and sends in the background (no attachments). */
  mode?: 'inline' | 'queue';
};

export type BusinessMailResult = {
  outboxId: string;
  sent: boolean;
  queued: boolean;
  status: string;
  sentVia?: SentVia;
  failureCode?: MailFailureCode;
  error?: string;
  /** The same send had already been made; nothing new went out. */
  replayed?: boolean;
  /** A replay of a send whose first attempt has not ended: neither sent nor yet left to the retry queue. */
  inFlight?: boolean;
};

const SENT_STATES: DocumentEmailStatus[] = [DocumentEmailStatus.SENT, DocumentEmailStatus.DELIVERED];
const DONE_STATES: DocumentEmailStatus[] = [
  DocumentEmailStatus.SENT,
  DocumentEmailStatus.DELIVERED,
  DocumentEmailStatus.FAILED,
  DocumentEmailStatus.BOUNCED,
  DocumentEmailStatus.COMPLAINED,
];

/**
 * Sends and records the email a workspace sends to its customers and suppliers. Every such email
 * has one row in the outbox, claimed by one worker at a time, with the reason when it fails, so the
 * Email Activity page, retries and the Control Center all read the same log.
 */
@Injectable()
export class BusinessMailService {
  private readonly logger = new Logger(BusinessMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    @InjectQueue(DOCUMENT_EMAIL_QUEUE) private readonly queue: Queue<{ outboxId: string }>,
  ) {}

  /**
   * Takes a pending row for one worker. False when another worker (the live job, a retry or the
   * sweeper) holds it, so one email is never sent twice. A claim older than CLAIM_TTL_MS belongs
   * to a worker that died.
   */
  async claim(outboxId: string): Promise<boolean> {
    const stale = new Date(Date.now() - CLAIM_TTL_MS);
    const { count } = await this.prisma.documentEmailOutbox.updateMany({
      where: {
        id: outboxId,
        status: { in: [DocumentEmailStatus.PENDING_PDF, DocumentEmailStatus.PENDING_SEND] },
        OR: [{ processingAt: null }, { processingAt: { lt: stale } }],
      },
      data: { processingAt: new Date(), attempts: { increment: 1 } },
    });
    return count === 1;
  }

  async release(outboxId: string): Promise<void> {
    await this.prisma.documentEmailOutbox
      .updateMany({ where: { id: outboxId, processingAt: { not: null } }, data: { processingAt: null } })
      .catch((err) => this.logger.warn(`Could not release email ${outboxId}: ${String(err)}`));
  }

  /** Ends a row's life as failed, with the reason. Rows already sent are left alone. */
  async markFailed(outboxId: string, failure: Pick<MailFailure, 'code' | 'message'>): Promise<void> {
    await this.prisma.documentEmailOutbox.updateMany({
      where: { id: outboxId, status: { in: [DocumentEmailStatus.PENDING_PDF, DocumentEmailStatus.PENDING_SEND] } },
      data: {
        status: DocumentEmailStatus.FAILED,
        failureCode: failure.code,
        lastError: failure.message.slice(0, 500),
        nextRetryAt: null,
        processingAt: null,
      },
    });
  }

  /** The addresses (lowercased) among `addresses` that this workspace's own mail bounced to or was reported by. */
  async suppressedAmong(companyId: string, addresses: string[]): Promise<Set<string>> {
    const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))];
    if (wanted.length === 0) return new Set();
    const rows = await this.prisma.companyEmailSuppression.findMany({
      where: { companyId, email: { in: wanted } },
      select: { email: true },
    });
    return new Set(rows.map((r) => r.email));
  }

  /**
   * Refuses mail to an address that bounced or reported this workspace's mail as spam. Copies to
   * such addresses are dropped instead, so one bad address does not stop the mail to the others.
   */
  async screenRecipients(
    companyId: string,
    to: string,
    cc: string[] = [],
    bcc: string[] = [],
  ): Promise<{ cc: string[]; bcc: string[] }> {
    const suppressed = await this.suppressedAmong(companyId, [to, ...cc, ...bcc]);
    if (suppressed.has(to.trim().toLowerCase())) {
      throw new MailRefusedError(
        'SUPPRESSED',
        `${to} no longer receives email from your workspace: an earlier email to it bounced or was reported as spam. Check the address, or remove it from the blocked list in Email Activity.`,
      );
    }
    const keep = (a: string) => !suppressed.has(a.trim().toLowerCase());
    return { cc: cc.filter(keep), bcc: bcc.filter(keep) };
  }

  /**
   * Sends a row that holds its own content (subject and body), records the outcome on it, and
   * throws the failure for the caller to classify. The caller holds the claim.
   */
  async sendPrepared(row: DocumentEmailOutbox, attachments?: TransientAttachment[]): Promise<EmailDeliveryResult> {
    const payload = row.payloadJson as unknown as PreparedMailPayload;
    const { cc, bcc } = await this.screenRecipients(row.companyId, row.recipient, row.cc, row.bcc);
    let delivery: EmailDeliveryResult;
    try {
      delivery = await this.mail.sendTenantMail(
        row.companyId,
        {
          to: row.recipient,
          cc: cc.length ? cc : undefined,
          bcc: bcc.length ? bcc : undefined,
          subject: row.subject ?? '',
          text: row.bodyText ?? '',
          html: row.bodyHtml ?? '',
          fromName: payload?.fromName,
          attachments,
        },
        // This row is the log: the mail service writes no system row for it.
        { outboxLogged: true },
      );
    } catch (err) {
      await this.recordSender(row.id, err);
      throw err;
    }
    await this.recordSent(row, delivery);
    return delivery;
  }

  /** Notes on a row who a failed send was going out as, so a failed relay send still shows as the platform address's mail. */
  async recordSender(outboxId: string, error: unknown): Promise<void> {
    const columns = failedSenderColumns(error);
    if (!('senderMode' in columns)) return;
    await this.prisma.documentEmailOutbox
      .updateMany({ where: { id: outboxId }, data: columns })
      .catch((err) => this.logger.warn(`Could not note the sender of email ${outboxId}: ${String(err)}`));
  }

  /** Marks a row sent with what the provider answered, and writes the dedupe log when the mail asks for it. */
  async recordSent(row: DocumentEmailOutbox, delivery: EmailDeliveryResult): Promise<void> {
    await this.prisma.documentEmailOutbox.update({
      where: { id: row.id },
      data: {
        status: DocumentEmailStatus.SENT,
        sentAt: new Date(),
        messageId: delivery.messageId,
        providerMessageId: delivery.providerMessageId ?? null,
        ...sentSenderColumns(delivery),
        lastError: null,
        failureCode: null,
        nextRetryAt: null,
        processingAt: null,
      },
    });
    const payload = row.payloadJson as unknown as { dedupe?: boolean | DedupeKey } | null;
    const key = typeof payload?.dedupe === 'object' ? payload.dedupe : payload?.dedupe && row.entityId ? { entityType: row.entityType, entityId: row.entityId } : null;
    if (key) {
      await this.prisma.emailDeliveryLog.createMany({
        data: [
          {
            templateId: row.templateId,
            entityType: key.entityType,
            entityId: key.entityId,
            recipient: row.recipient.toLowerCase(),
            companyId: row.companyId,
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  /**
   * Writes the mail to the log and sends it. Never throws for a send that fails: the outcome says
   * what happened, so a caller sending to many people can report each one.
   */
  async deliver(input: BusinessMailInput): Promise<BusinessMailResult> {
    const message = input.message;
    const to = message.to.trim().toLowerCase();
    const attachments = message.attachments?.length ? message.attachments : undefined;
    const mode = attachments ? 'inline' : (input.mode ?? 'inline');
    const payload: PreparedMailPayload = {
      kind: 'prepared',
      fromName: message.fromName,
      dedupe: input.dedupe,
      transientAttachments: attachments ? true : undefined,
    };

    if (input.resendFailed && input.idempotencyKey) {
      // The failed mail stays in the log and only gives up its key, so that this send can take it.
      await this.prisma.documentEmailOutbox.updateMany({
        where: { companyId: input.companyId, idempotencyKey: input.idempotencyKey, status: DocumentEmailStatus.FAILED },
        data: { idempotencyKey: null },
      });
    }

    let row: DocumentEmailOutbox;
    try {
      row = await this.prisma.documentEmailOutbox.create({
        data: {
          entityType: input.entityType,
          entityId: input.entityId ?? null,
          documentNumber: input.documentNumber ?? '',
          templateId: input.templateId,
          companyId: input.companyId,
          shopId: input.shopId ?? null,
          recipient: to,
          cc: (message.cc ?? []).map((a) => a.trim().toLowerCase()),
          bcc: (message.bcc ?? []).map((a) => a.trim().toLowerCase()),
          subject: message.subject,
          bodyText: message.text,
          bodyHtml: message.html,
          attachmentFilename: attachments?.[0]?.filename ?? null,
          status: DocumentEmailStatus.PENDING_SEND,
          trigger: input.trigger ?? DocumentEmailTrigger.AUTO,
          payloadJson: payload as unknown as Prisma.InputJsonValue,
          sentById: input.sentById ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          // An inline send holds its own claim from the start, so nothing else picks the row up meanwhile.
          processingAt: mode === 'inline' ? new Date() : null,
          attempts: mode === 'inline' ? 1 : 0,
        },
      });
    } catch (err) {
      if (input.idempotencyKey && p2002(err)) {
        const existing = await this.prisma.documentEmailOutbox.findFirst({
          where: { companyId: input.companyId, idempotencyKey: input.idempotencyKey },
        });
        if (existing) {
          const outcome = this.resultOf(existing);
          return { ...outcome, replayed: true, ...(outcome.queued && existing.retryCount === 0 ? { inFlight: true } : {}) };
        }
      }
      throw err;
    }

    if (mode === 'queue') {
      await this.queue.add('retry', { outboxId: row.id }, { jobId: `document-email-${row.id}-0`, removeOnComplete: true, removeOnFail: false });
      return { outboxId: row.id, sent: false, queued: true, status: 'pending_send' };
    }

    try {
      const delivery = await this.sendPrepared(row, attachments);
      return { outboxId: row.id, sent: true, queued: false, status: 'sent', sentVia: delivery.sentVia };
    } catch (err) {
      const failure = describeMailFailure(err);
      if (failure.retry && !attachments) {
        await this.scheduleRetry(row.id, failure.message);
        return { outboxId: row.id, sent: false, queued: true, status: 'pending_send', error: failure.message };
      }
      await this.markFailed(row.id, failure);
      this.logger.warn(`Email ${row.id} to ${to} failed (${failure.code}): ${failure.message}`);
      return { outboxId: row.id, sent: false, queued: false, status: 'failed', failureCode: failure.code, error: failure.message };
    } finally {
      await this.release(row.id);
    }
  }

  /**
   * Finds emails that are waiting but that nothing is working on (the job that was to send them or
   * retry them was lost: a restart, a Redis flush) and hands each to the queue again; one that could
   * not be sent for a day, or that carried a file that is not kept, is ended as failed with the
   * reason. The claim makes a second worker harmless, so this may run as often as it likes.
   */
  async sweep(now = new Date()): Promise<{ redispatched: number; failed: number }> {
    const rows = await this.prisma.documentEmailOutbox.findMany({
      where: {
        status: { in: [DocumentEmailStatus.PENDING_PDF, DocumentEmailStatus.PENDING_SEND] },
        updatedAt: { lt: new Date(now.getTime() - SWEEP_IDLE_MS) },
        AND: [
          { OR: [{ processingAt: null }, { processingAt: { lt: new Date(now.getTime() - CLAIM_TTL_MS) } }] },
          { OR: [{ nextRetryAt: null }, { nextRetryAt: { lt: now } }] },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: SWEEP_BATCH,
    });
    let redispatched = 0;
    let failed = 0;
    const slot = Math.floor(now.getTime() / SWEEP_IDLE_MS);
    for (const row of rows) {
      const payload = row.payloadJson as unknown as PreparedMailPayload | null;
      if (now.getTime() - row.createdAt.getTime() > STUCK_AFTER_MS) {
        await this.markFailed(row.id, { code: 'STUCK', message: 'This email could not be sent for 24 hours, so it was stopped. Send it again from the document.' });
        failed += 1;
      } else if (payload?.kind === 'prepared' && payload.transientAttachments) {
        await this.markFailed(row.id, { code: 'STUCK', message: 'This email carried a file that is not kept, so it cannot be sent again from here. Send it again from where it came from.' });
        failed += 1;
      } else {
        await this.queue.add('retry', { outboxId: row.id }, { jobId: `document-email-${row.id}-sweep-${slot}`, removeOnComplete: true, removeOnFail: false });
        redispatched += 1;
      }
    }
    if (redispatched || failed) this.logger.warn(`Email sweeper: ${redispatched} sent to the queue again, ${failed} ended as failed`);
    return { redispatched, failed };
  }

  /** The outcome a row stands for, for a caller that asked for the same send again. */
  resultOf(row: Pick<DocumentEmailOutbox, 'id' | 'status' | 'senderMode' | 'failureCode' | 'lastError'>): BusinessMailResult {
    const sent = SENT_STATES.includes(row.status);
    const done = DONE_STATES.includes(row.status);
    return {
      outboxId: row.id,
      sent,
      queued: !done,
      status: row.status.toLowerCase(),
      sentVia: (row.senderMode as SentVia | null) ?? undefined,
      failureCode: (row.failureCode as MailFailureCode | null) ?? undefined,
      error: row.lastError ?? undefined,
    };
  }

  /**
   * Plans another attempt with a growing delay, or fails the row for good after the last one. The
   * row keeps its pending status, so the next worker to claim it carries on where it stopped.
   */
  async scheduleRetry(outboxId: string, lastError: string): Promise<void> {
    const row = await this.prisma.documentEmailOutbox.findUnique({ where: { id: outboxId } });
    if (!row || row.status === DocumentEmailStatus.FAILED || SENT_STATES.includes(row.status)) return;

    const nextRetryCount = row.retryCount + 1;
    if (nextRetryCount > MAX_BACKGROUND_RETRIES) {
      await this.prisma.documentEmailOutbox.update({
        where: { id: outboxId },
        data: {
          status: DocumentEmailStatus.FAILED,
          failureCode: row.status === DocumentEmailStatus.PENDING_PDF ? 'PDF_FAILED' : 'TRANSIENT',
          retryCount: nextRetryCount,
          lastError: lastError.slice(0, 500),
          nextRetryAt: null,
          processingAt: null,
        },
      });
      this.logger.warn(`Email ${outboxId} failed permanently after ${nextRetryCount} retries`);
      return;
    }

    const delayMs = backgroundRetryDelayMs(nextRetryCount);
    await this.prisma.documentEmailOutbox.update({
      where: { id: outboxId },
      data: {
        retryCount: nextRetryCount,
        lastError: lastError.slice(0, 500),
        nextRetryAt: new Date(Date.now() + delayMs),
        status: row.status === DocumentEmailStatus.PENDING_SEND ? DocumentEmailStatus.PENDING_SEND : DocumentEmailStatus.PENDING_PDF,
      },
    });
    await this.queue.add(
      'retry',
      { outboxId },
      { jobId: `document-email-${outboxId}-${nextRetryCount}`, delay: delayMs, removeOnComplete: true, removeOnFail: false },
    );
    this.logger.log(`Queued email retry ${outboxId} in ${Math.round(delayMs / 1000)}s (attempt ${nextRetryCount})`);
  }
}

