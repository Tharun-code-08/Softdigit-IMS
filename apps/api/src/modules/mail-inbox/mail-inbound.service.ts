import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailDirection, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import { MailService } from '../../common/mail/mail.service';
import { StorageService } from '../../common/storage/storage.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { SnsGateService } from '../email-senders/sns-gate.service';
import { WorkspaceMailService, workspaceMailDay } from '../email-senders/workspace-mail.service';
import { MailInboundStore, MailTooLargeError } from './mail-inbound-store';
import {
  capText,
  escapeHtml,
  isAutoSubmitted,
  isBlockedAttachment,
  MAIL_INBOUND_QUEUE,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENTS_TOTAL_BYTES,
  MAX_FORWARD_ATTACHMENT_BYTES,
  MAX_HTML_CHARS,
  MAX_TEXT_CHARS,
  replyReferences,
  safeAttachmentName,
  stripSubjectPrefixes,
  subjectKey,
  THREAD_SUBJECT_WINDOW_DAYS,
  WORKSPACE_MAIL_DAILY_RECEIVE_CAP,
} from './mail-inbound.rules';

/** What the webhook passes to the background job: where the message is and Amazon's checks on it. */
export type InboundMailJob = {
  providerMessageId: string;
  receivedAt: string;
  recipients: string[];
  bucket: string;
  key: string;
  verdicts: { spam?: string; virus?: string; spf?: string; dkim?: string; dmarc?: string };
  dmarcPolicy?: string;
};

/** The parts of Amazon's "Received" notification this service reads. */
type SesReceived = {
  notificationType?: string;
  mail?: { messageId?: string; timestamp?: string };
  receipt?: {
    recipients?: string[];
    spamVerdict?: { status?: string };
    virusVerdict?: { status?: string };
    spfVerdict?: { status?: string };
    dkimVerdict?: { status?: string };
    dmarcVerdict?: { status?: string };
    dmarcPolicy?: string;
    action?: { type?: string; bucketName?: string; objectKey?: string };
  };
};

type Workspace = { companyId: string; name: string; email: string; displayName: string; forwardToEmail: string };
type StoredAttachment = { filename: string; contentType: string; content: Buffer };
export type IngestOutcome = { stored: number; discarded?: string };

const FORWARDED_HEADER = 'X-Softdigit-Forwarded';
const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const addressesOf = (field: AddressObject | AddressObject[] | undefined): string[] =>
  [field ?? []].flat().flatMap((group) => group.value.map((entry) => String(entry.address ?? '').toLowerCase())).filter(Boolean).slice(0, 50);

/**
 * Mail received at workspace addresses. Amazon SES saves each message to a bucket and
 * announces it through SNS; the webhook checks the announcement and queues a job; the job
 * reads the message, finds the workspace it is for, and keeps it as part of a conversation,
 * linked to the document it answers when it answers one. A copy goes to the owner's own
 * inbox, so nothing waits unseen in the app.
 */
@Injectable()
export class MailInboundService {
  private readonly logger = new Logger(MailInboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly gate: SnsGateService,
    private readonly workspaceMail: WorkspaceMailService,
    private readonly store: MailInboundStore,
    private readonly storage: StorageService,
    private readonly mail: MailService,
    @InjectQueue(MAIL_INBOUND_QUEUE) private readonly queue: Pick<Queue<InboundMailJob>, 'add'>,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
  ) {}

  private topicArn(): string | null {
    return String(this.config.get<string>('SES_INBOUND_TOPIC_ARN') ?? process.env.SES_INBOUND_TOPIC_ARN ?? '').trim() || null;
  }

  /** Handles one webhook request body: believes it only through the SNS gate, then queues the message. */
  async handleWebhook(raw: unknown): Promise<{ ok: true; handled: string }> {
    const topicArn = this.topicArn();
    const bucket = this.store.bucket();
    if (!topicArn || !bucket) throw new NotFoundException();
    const receipt = await this.gate.receive(raw, topicArn);
    if (receipt.kind !== 'notification') return { ok: true, handled: receipt.kind };

    let received: SesReceived;
    try {
      received = JSON.parse(receipt.message.Message) as SesReceived;
    } catch {
      return { ok: true, handled: 'ignored' };
    }
    const action = received.receipt?.action;
    const providerMessageId = received.mail?.messageId;
    if (received.notificationType !== 'Received' || action?.type !== 'S3' || !providerMessageId || !action.objectKey) {
      return { ok: true, handled: 'ignored' };
    }
    // Only our own bucket is ever read, whatever the announcement names.
    if (action.bucketName !== bucket) {
      this.logger.warn(`Received mail announced in an unexpected bucket (${action.bucketName}); ignored`);
      return { ok: true, handled: 'ignored' };
    }
    const job: InboundMailJob = {
      providerMessageId,
      receivedAt: received.mail?.timestamp ?? new Date().toISOString(),
      recipients: (received.receipt?.recipients ?? []).slice(0, 50),
      bucket,
      key: action.objectKey,
      verdicts: {
        spam: received.receipt?.spamVerdict?.status,
        virus: received.receipt?.virusVerdict?.status,
        spf: received.receipt?.spfVerdict?.status,
        dkim: received.receipt?.dkimVerdict?.status,
        dmarc: received.receipt?.dmarcVerdict?.status,
      },
      dmarcPolicy: received.receipt?.dmarcPolicy,
    };
    await this.queue.add('ingest', job, { jobId: `inbound-${providerMessageId}` });
    return { ok: true, handled: 'queued' };
  }

  /**
   * Reads one received message and keeps it for every workspace it is addressed to. Runs with
   * system access to find the workspaces; each copy is then written as that workspace.
   * Throws only for failures worth retrying (the bucket or the database being unavailable).
   */
  async ingest(job: InboundMailJob): Promise<IngestOutcome> {
    if (job.bucket !== this.store.bucket()) return this.discard(job, 'unexpected bucket');
    if (job.verdicts.virus === 'FAIL') return this.discard(job, 'virus');
    if (job.verdicts.spam === 'FAIL') return this.discard(job, 'spam');
    // The sender's own domain asks for forged mail to be refused.
    if (job.verdicts.dmarc === 'FAIL' && String(job.dmarcPolicy ?? '').toLowerCase() === 'reject') return this.discard(job, 'forged sender');

    const workspaces = await TenantContext.runWithSystemAccess(() => this.workspaceMail.findByRecipients(job.recipients));
    if (!workspaces.length) return this.discard(job, 'no such address');

    let raw: Buffer;
    try {
      raw = await this.store.fetch(job.bucket, job.key);
    } catch (error) {
      if (error instanceof MailTooLargeError) return this.discard(job, 'too large');
      throw error;
    }
    const parsed = await simpleParser(raw);
    const sender = parsed.from?.value?.[0];
    if (!sender?.address) return this.discard(job, 'no sender');

    let stored = 0;
    for (const workspace of workspaces) {
      const kept = await TenantContext.run({ companyId: workspace.companyId, inRLSTx: false, systemAccess: false }, () =>
        this.keepForWorkspace(job, workspace, parsed),
      );
      if (kept) stored += 1;
    }
    return { stored };
  }

  private discard(job: InboundMailJob, reason: string): IngestOutcome {
    this.logger.warn(`Received mail ${job.providerMessageId} discarded: ${reason}`);
    return { stored: 0, discarded: reason };
  }

  /** Counts one more message for the workspace today; false once it is over the daily cap. */
  private async withinReceiveCap(companyId: string): Promise<boolean> {
    if (!this.redis) return true;
    try {
      const key = `workspace-mail:received:${companyId}:${workspaceMailDay()}`;
      const total = await this.redis.incr(key);
      if (total === 1) await this.redis.expire(key, 2 * 86_400);
      return total <= WORKSPACE_MAIL_DAILY_RECEIVE_CAP;
    } catch {
      return true;
    }
  }

  private async keepForWorkspace(job: InboundMailJob, workspace: Workspace, parsed: ParsedMail): Promise<boolean> {
    const { companyId } = workspace;
    const where = { companyId_providerMessageId: { companyId, providerMessageId: job.providerMessageId } };
    const already = await this.prisma.mailMessage.findUnique({ where, select: { id: true, forwardedAt: true, threadId: true } });
    if (already) {
      // A retried job: the message is kept; only a copy that never went out is tried again.
      if (!already.forwardedAt) await this.forwardCopy(workspace, parsed, already.id, already.threadId, await this.keptAttachments(already.id));
      return false;
    }
    if (!(await this.withinReceiveCap(companyId))) {
      this.logger.warn(`Workspace ${companyId} is over its daily limit of received mail; ${job.providerMessageId} discarded`);
      return false;
    }

    const sender = parsed.from!.value[0];
    const fromEmail = String(sender.address).toLowerCase();
    const header = (name: string) => parsed.headers.get(name);
    const text = capText(parsed.text, MAX_TEXT_CHARS);
    const html = capText(parsed.html, MAX_HTML_CHARS);
    const receivedAt = new Date(job.receivedAt);
    const messageId = randomUUID();
    const subject = String(parsed.subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);

    let threadId: string;
    try {
      threadId = await this.prisma.$transaction(async (tx) => {
        const thread = await this.findOrCreateThread(tx, companyId, parsed, fromEmail, sender.name || null, subject, receivedAt);
        await tx.mailMessage.create({
          data: {
            id: messageId,
            threadId: thread,
            companyId,
            direction: MailDirection.INBOUND,
            fromEmail,
            fromName: sender.name?.slice(0, 200) || null,
            toEmails: addressesOf(parsed.to),
            ccEmails: addressesOf(parsed.cc),
            subject,
            textBody: text.text,
            htmlBody: html.text,
            bodyTruncated: text.truncated || html.truncated,
            messageIdHeader: parsed.messageId?.slice(0, 500) || null,
            inReplyTo: parsed.inReplyTo?.slice(0, 500) || null,
            providerMessageId: job.providerMessageId,
            rawObjectKey: job.key,
            authResults: { ...job.verdicts },
            autoSubmitted: isAutoSubmitted(header),
            receivedAt,
          },
        });
        await tx.mailThread.update({
          where: { id: thread },
          data: { messageCount: { increment: 1 }, unreadCount: { increment: 1 }, lastMessageAt: receivedAt },
        });
        return thread;
      });
    } catch (error) {
      // Two deliveries of the same message at once: the other one kept it.
      if (p2002(error)) return false;
      throw error;
    }

    const attachments = await this.keepAttachments(companyId, messageId, parsed);
    const forwardedByUs = Boolean(header(FORWARDED_HEADER.toLowerCase()));
    if (!forwardedByUs && fromEmail !== workspace.forwardToEmail.toLowerCase()) {
      await this.forwardCopy(workspace, parsed, messageId, threadId, attachments);
    }
    this.logger.log(`Mail from ${fromEmail} kept for ${workspace.email} (message ${messageId}, thread ${threadId})`);
    return true;
  }

  /**
   * The conversation a message belongs to. First what it says it answers (a message already
   * in a conversation, or a document we sent); then a recent conversation with the same
   * sender and subject; otherwise a new one.
   */
  private async findOrCreateThread(
    tx: Prisma.TransactionClient,
    companyId: string,
    parsed: ParsedMail,
    fromEmail: string,
    fromName: string | null,
    subject: string,
    receivedAt: Date,
  ): Promise<string> {
    for (const reference of replyReferences(parsed.inReplyTo, parsed.references)) {
      const message = await tx.mailMessage.findFirst({
        where: { companyId, OR: [{ messageIdHeader: reference.header }, { providerMessageId: reference.id }] },
        select: { threadId: true },
      });
      if (message) return message.threadId;
      const sent = await tx.documentEmailOutbox.findFirst({
        where: { companyId, OR: [{ providerMessageId: reference.id }, { messageId: reference.header }] },
        select: { id: true, entityType: true, entityId: true, documentNumber: true },
      });
      if (!sent) continue;
      const existing = await tx.mailThread.findFirst({ where: { companyId, outboxId: sent.id, counterpartyEmail: fromEmail }, select: { id: true } });
      if (existing) return existing.id;
      const created = await tx.mailThread.create({
        data: {
          companyId, subject: stripSubjectPrefixes(subject) || `Re: ${sent.documentNumber}`, subjectKey: subjectKey(subject), counterpartyEmail: fromEmail, counterpartyName: fromName?.slice(0, 200) ?? null,
          outboxId: sent.id, entityType: sent.entityType, entityId: sent.entityId, documentNumber: sent.documentNumber, lastMessageAt: receivedAt,
        },
        select: { id: true },
      });
      return created.id;
    }

    const key = subjectKey(subject);
    if (key) {
      const recent = await tx.mailThread.findFirst({
        where: { companyId, counterpartyEmail: fromEmail, subjectKey: key, lastMessageAt: { gte: new Date(receivedAt.getTime() - THREAD_SUBJECT_WINDOW_DAYS * 86_400_000) } },
        orderBy: { lastMessageAt: 'desc' },
        select: { id: true },
      });
      if (recent) return recent.id;
    }
    const created = await tx.mailThread.create({
      data: { companyId, subject: stripSubjectPrefixes(subject) || '(no subject)', subjectKey: key, counterpartyEmail: fromEmail, counterpartyName: fromName?.slice(0, 200) ?? null, lastMessageAt: receivedAt },
      select: { id: true },
    });
    return created.id;
  }

  /** Keeps the attachments that may be kept, and counts the ones that are not. */
  private async keepAttachments(companyId: string, messageId: string, parsed: ParsedMail): Promise<StoredAttachment[]> {
    const kept: StoredAttachment[] = [];
    let skipped = 0;
    let total = 0;
    for (const [index, attachment] of (parsed.attachments ?? []).entries()) {
      const size = attachment.size ?? attachment.content?.length ?? 0;
      const contentType = String(attachment.contentType || 'application/octet-stream').slice(0, 200);
      if (
        kept.length >= MAX_ATTACHMENTS || !attachment.content?.length || size > MAX_ATTACHMENT_BYTES ||
        total + size > MAX_ATTACHMENTS_TOTAL_BYTES || isBlockedAttachment(attachment.filename, contentType)
      ) {
        skipped += 1;
        continue;
      }
      const filename = safeAttachmentName(attachment.filename, index);
      // "tenant-<company>/" is the folder file storage accepts as this workspace's own.
      const storageKey = `tenant-${companyId}/mail/${messageId}/${randomUUID()}-${filename}`;
      try {
        await this.storage.writeBuffer(storageKey, attachment.content, { companyId, contentType });
        await this.prisma.mailAttachment.create({
          data: { messageId, companyId, filename, contentType, sizeBytes: size, storageKey, contentId: attachment.cid?.slice(0, 300) || null, inline: attachment.contentDisposition === 'inline' },
        });
      } catch (error) {
        // Storage full or unavailable: the message is still worth keeping without the file.
        this.logger.warn(`Attachment ${filename} of message ${messageId} not kept: ${(error as Error).message}`);
        skipped += 1;
        continue;
      }
      total += size;
      kept.push({ filename, contentType, content: attachment.content });
    }
    if (kept.length || skipped) {
      await this.prisma.mailMessage.update({ where: { id: messageId }, data: { attachmentCount: kept.length, skippedAttachments: skipped } });
    }
    return kept;
  }

  private async keptAttachments(messageId: string): Promise<StoredAttachment[]> {
    const rows = await this.prisma.mailAttachment.findMany({ where: { messageId }, orderBy: { createdAt: 'asc' } });
    const out: StoredAttachment[] = [];
    for (const row of rows) {
      try {
        out.push({ filename: row.filename, contentType: row.contentType, content: await this.storage.readBuffer(row.storageKey) });
      } catch {
        // The copy goes without a file that cannot be read back.
      }
    }
    return out;
  }

  /**
   * Sends the owner a copy at the inbox they chose, so a reply is seen without opening the
   * app. It comes from the workspace's address (ours to send from), and answering it writes
   * straight to the customer. Never throws: a copy that fails is tried again if the job runs again.
   */
  private async forwardCopy(workspace: Workspace, parsed: ParsedMail, messageId: string, threadId: string, attachments: StoredAttachment[]): Promise<void> {
    const to = workspace.forwardToEmail.trim().toLowerCase();
    const domain = this.workspaceMail.domain();
    // A copy to an address on our own mail domain would come straight back in.
    if (!to || (domain && to.endsWith(`@${domain}`)) || !this.mail.isConfigured()) return;

    const sender = parsed.from!.value[0];
    const senderLabel = sender.name ? `${sender.name} <${sender.address}>` : String(sender.address);
    const replyTo = String(parsed.replyTo?.value?.[0]?.address || sender.address);
    const thread = await this.prisma.mailThread.findUnique({ where: { id: threadId }, select: { documentNumber: true } });
    const about = thread?.documentNumber ? ` about ${thread.documentNumber}` : '';
    const intro = `${senderLabel} wrote to ${workspace.email}${about}. Reply to this email to answer them.`;

    let size = 0;
    const included = attachments.filter((attachment) => (size += attachment.content.length) <= MAX_FORWARD_ATTACHMENT_BYTES);
    const left = attachments.length - included.length;
    const note = left > 0 ? ` ${left} larger attachment${left === 1 ? ' is' : 's are'} kept in the app and not included here.` : '';
    const body = parsed.text ?? '';
    const html = `<div style="margin:0 0 16px;padding:10px 12px;background:#f1f5f9;border-radius:6px;font:13px sans-serif;color:#334155">${escapeHtml(intro + note)}</div>${
      // The sender's own HTML is never passed on: it could carry scripts, tracking or look-alike links.
      // The plain-text part, made safe by the mail parser, goes in its place.
      parsed.textAsHtml || `<pre style="white-space:pre-wrap;font:14px sans-serif">${escapeHtml(body)}</pre>`
    }`;

    try {
      await this.mail.sendMail({
        to,
        subject: String(parsed.subject ?? '').trim().slice(0, 300) || '(no subject)',
        text: `${intro}${note}\n\n${body}`.slice(0, MAX_TEXT_CHARS),
        html: html.slice(0, MAX_HTML_CHARS + 2_000),
        fromName: `${(sender.name || sender.address || 'Customer').slice(0, 80)} via SoftdigitIMS`,
        fromEmail: workspace.email,
        replyTo,
        attachments: included.map((attachment) => ({ filename: attachment.filename, content: attachment.content, contentType: attachment.contentType })),
        platformBcc: false,
        // Its own kind and no company: a bounce of this copy says nothing about the platform's
        // list or the workspace's health, and must not suppress the owner's forwarding address.
        tags: { kind: 'forward' },
        // Marks the copy as forwarded by a program, and lets us recognise it if it ever comes back.
        headers: { 'Auto-Submitted': 'auto-forwarded', [FORWARDED_HEADER]: '1' },
      });
      await this.prisma.mailMessage.update({ where: { id: messageId }, data: { forwardedAt: new Date() } });
    } catch (error) {
      this.logger.warn(`Copy of message ${messageId} to the owner's inbox failed: ${(error as Error).message}`);
    }
  }
}
