import { Injectable } from '@nestjs/common';
import { MailDirection, type Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { subjectKey } from './mail-inbound.rules';

export type SentReply = { companyId: string; threadId: string; from: string; to: string; subject: string; text: string; messageId: string | null; providerMessageId: string | null };

/** What the app sent from an inbox, kept in the mail's conversation so that their next one finds it. */
@Injectable()
export class MailRepliesService {
  constructor(private readonly prisma: PrismaService) {}

  /** A first mail: its conversation begins with it. */
  async start(mail: Omit<SentReply, 'threadId'> & { toName: string }): Promise<void> {
    const { toName, ...sent } = mail;
    const { id } = await this.prisma.mailThread.create({ data: { companyId: sent.companyId, subject: sent.subject, subjectKey: subjectKey(sent.subject), counterpartyEmail: sent.to, counterpartyName: toName, lastMessageAt: new Date() }, select: { id: true } });
    await this.record({ ...sent, threadId: id });
  }

  /** Mail from or to these addresses, which are in small letters as they are kept here. */
  async of(db: Prisma.TransactionClient, companyId: string, emails: string[]): Promise<{ id: string; threadId: string; files: string[] }[]> {
    if (emails.length === 0) return [];
    const rows = await db.mailMessage.findMany({ where: { companyId, OR: [{ fromEmail: { in: emails, mode: 'insensitive' } }, { toEmails: { hasSome: emails } }, { ccEmails: { hasSome: emails } }] }, select: { id: true, threadId: true, attachments: { select: { storageKey: true } } } });
    return rows.map(({ id, threadId, attachments }) => ({ id, threadId, files: attachments.map((one) => one.storageKey) }));
  }

  /** Removes mails that `of` found, and the conversations that are empty then. Their files are the caller's to remove. */
  async forget(tx: Prisma.TransactionClient, companyId: string, mails: { id: string; threadId: string }[]): Promise<void> {
    await tx.mailMessage.deleteMany({ where: { companyId, id: { in: mails.map((one) => one.id) } } });
    await tx.mailThread.deleteMany({ where: { companyId, id: { in: mails.map((one) => one.threadId) }, messages: { none: {} } } });
  }

  async record({ companyId, threadId, from, to, subject, text, messageId, providerMessageId }: SentReply): Promise<void> {
    const now = new Date();
    await this.prisma.mailMessage.create({
      data: { companyId, threadId, direction: MailDirection.OUTBOUND, fromEmail: from, toEmails: [to], subject, textBody: text, messageIdHeader: messageId, providerMessageId, receivedAt: now, readAt: now },
    });
    await this.prisma.mailThread.update({ where: { id: threadId }, data: { messageCount: { increment: 1 }, lastMessageAt: now } });
  }
}
