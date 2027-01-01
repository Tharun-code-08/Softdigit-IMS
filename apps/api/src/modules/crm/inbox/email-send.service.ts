import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { MailDirection, type Prisma } from '@prisma/client';
import { MailService } from '../../../common/mail/mail.service';
import { StorageService } from '../../../common/storage/storage.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceMailService } from '../../email-senders/workspace-mail.service';
import { stripSubjectPrefixes } from '../../mail-inbox/mail-inbound.rules';
import { MailRepliesService } from '../../mail-inbox/mail-replies.service';
import { MAIL_FILE } from './email-capture.service';

export const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type MailReply = { companyId: string; to: string; text: string; attachment?: { filename: string; content: Buffer; contentType: string } };

/** What stands under a mail that nobody wrote by hand: why it came and how to stop it. Not part of what staff read later. */
export type MailFooter = { text: string; html: string; headers: Record<string, string> };

/** Sends mail of the inbox from the company's own sender: an answer in the thread of what it answers, or a first mail. */
@Injectable()
export class EmailSendService {
  private readonly logger = new Logger(EmailSendService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly storage: StorageService,
    private readonly replies: MailRepliesService,
    private readonly addresses: WorkspaceMailService,
  ) {}

  /** A first mail, not an answer. Its conversation in Mail is made once it has gone, so that their answer finds it. */
  async start({ companyId, to, toName, subject, text, attachment, footer }: Pick<MailReply, 'companyId' | 'to' | 'text' | 'attachment'> & { toName: string; subject: string; footer?: MailFooter }): Promise<string | null> {
    const sent = await this.post(companyId, { to, subject, text, attachment, footer });
    await this.replies
      .start({ companyId, toName, from: sent.from, to, subject, text, messageId: sent.messageId ?? null, providerMessageId: sent.providerMessageId ?? null })
      .catch((error) => this.logger.warn(`A mail started by company ${companyId} was not filed in Mail: ${error instanceof Error ? error.message : String(error)}`));
    return sent.messageId ? `mailout:${sent.messageId}` : null;
  }

  /** From the company's own sender. Whatever that is, their answer has to come back into this inbox. */
  async post(companyId: string, { to, subject, text, headers, attachment, footer }: Pick<MailReply, 'to' | 'text' | 'attachment'> & { subject: string; headers?: Record<string, string>; footer?: MailFooter }) {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } });
    const replyTo = await this.addresses.receivingAddress(companyId);
    return this.mail.sendTenantMail(companyId, {
      ...(replyTo ? { replyTo } : {}),
      to,
      subject,
      text: `${text}${footer?.text ?? ''}`,
      html: `<div style="white-space:pre-wrap;font:14px sans-serif">${escape(text)}</div>${footer?.html ?? ''}`,
      fromName: company.companyName,
      ...(headers || footer ? { headers: { ...headers, ...footer?.headers } } : {}),
      ...(attachment ? { attachments: [attachment] } : {}),
    });
  }

  async reply({ companyId, to, text, attachment }: MailReply): Promise<string | null> {
    const address = to.toLowerCase();
    const newest = (where: Prisma.MailMessageWhereInput) => this.prisma.mailMessage.findFirst({ where: { companyId, ...where }, orderBy: { receivedAt: 'desc' }, select: { messageIdHeader: true, threadId: true, subject: true } });
    // Exactly this address: it is kept in small letters. A looser match reads "_" as "any letter".
    const last = (await newest({ direction: MailDirection.INBOUND, fromEmail: address }))
      // We wrote first and they have not answered yet: this one follows ours.
      ?? (await newest({ direction: MailDirection.OUTBOUND, toEmails: { has: address } }));
    if (!last) throw new ConflictException({ code: 'NO_MAIL', message: 'There is no mail of this person to answer' });
    // The subject of their own mail: a conversation can hold what others wrote.
    const subject = `Re: ${stripSubjectPrefixes(last.subject)}`.slice(0, 300);
    const header = last.messageIdHeader ? (last.messageIdHeader.startsWith('<') ? last.messageIdHeader : `<${last.messageIdHeader}>`) : null;
    const sent = await this.post(companyId, { to, subject, text, attachment, ...(header ? { headers: { 'In-Reply-To': header, References: header } } : {}) });
    // It has gone: a failure to file our copy must not look like a failure to send, or it is sent twice.
    await this.replies
      .record({ companyId, threadId: last.threadId, from: sent.from, to, subject, text, messageId: sent.messageId ?? null, providerMessageId: sent.providerMessageId ?? null })
      .catch((error) => this.logger.warn(`A sent reply of company ${companyId} was not filed in Mail: ${error instanceof Error ? error.message : String(error)}`));
    return sent.messageId ? `mailout:${sent.messageId}` : null;
  }

  /** A file of a received mail, from where mail keeps it. */
  async file(companyId: string, mediaId: string): Promise<Buffer | null> {
    const row = await this.prisma.mailAttachment.findFirst({ where: { id: mediaId.slice(MAIL_FILE.length), companyId }, select: { storageKey: true } });
    return row ? this.storage.readBuffer(row.storageKey) : null;
  }
}
