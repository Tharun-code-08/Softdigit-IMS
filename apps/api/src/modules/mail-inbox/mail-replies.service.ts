import { Injectable } from '@nestjs/common';
import { MailDirection } from '@prisma/client';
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

  async record({ companyId, threadId, from, to, subject, text, messageId, providerMessageId }: SentReply): Promise<void> {
    const now = new Date();
    await this.prisma.mailMessage.create({
      data: { companyId, threadId, direction: MailDirection.OUTBOUND, fromEmail: from, toEmails: [to], subject, textBody: text, messageIdHeader: messageId, providerMessageId, receivedAt: now, readAt: now },
    });
    await this.prisma.mailThread.update({ where: { id: threadId }, data: { messageCount: { increment: 1 }, lastMessageAt: now } });
  }
}
