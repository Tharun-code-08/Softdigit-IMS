import { Injectable } from '@nestjs/common';
import { MailDirection } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export type SentReply = { companyId: string; threadId: string; from: string; to: string; subject: string; text: string; messageId: string | null; providerMessageId: string | null };

/** An answer the app sent to a received mail, kept in the mail's conversation so that their next one finds it. */
@Injectable()
export class MailRepliesService {
  constructor(private readonly prisma: PrismaService) {}

  async record({ companyId, threadId, from, to, subject, text, messageId, providerMessageId }: SentReply): Promise<void> {
    const now = new Date();
    await this.prisma.mailMessage.create({
      data: { companyId, threadId, direction: MailDirection.OUTBOUND, fromEmail: from, toEmails: [to], subject, textBody: text, messageIdHeader: messageId, providerMessageId, receivedAt: now, readAt: now },
    });
    await this.prisma.mailThread.update({ where: { id: threadId }, data: { messageCount: { increment: 1 }, lastMessageAt: now } });
  }
}
