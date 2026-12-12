import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ChannelLinkStatus, ChatChannel } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { ConversationService } from '../conversation/conversation.service';
import { AssistantChatsService, WEB_MESSAGE_PREFIX } from './assistant-chats.service';

/**
 * A message typed on the website into one of the person's own WhatsApp chats. It is handled exactly as if they had
 * sent it on WhatsApp (the same assistant, drafts and buttons), and the answer goes to their phone, so the chat
 * carries on in both places. Meta only allows that answer within 24 hours of the person's last WhatsApp message, so
 * after that the website offers to continue in a new chat here instead.
 */
@Injectable()
export class WhatsAppWebMessageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chats: AssistantChatsService,
    private readonly conversations: ConversationService,
  ) {}

  async send(user: RequestUser, chatId: string, text: string): Promise<{ sent: true; replyUntil: string }> {
    const chat = await this.chats.readableChat(user, chatId);
    if (chat.source !== 'whatsapp') throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That WhatsApp chat was not found.' });
    const until = await this.chats.whatsAppReplyUntil(chat.id);
    if (!until) {
      throw new ConflictException({
        code: 'WHATSAPP_WINDOW_CLOSED',
        message: 'WhatsApp only lets us answer within 24 hours of your last WhatsApp message. Send any message on WhatsApp, or continue in a new chat here.',
      });
    }
    // readableChat already proved this is the person's own active link in their current company.
    const link = await this.prisma.userChannelLink.findFirst({
      where: { conversations: { some: { id: chat.id } }, userId: user.id, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE },
      select: { phoneNumber: true },
    });
    if (!link) throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That WhatsApp chat was not found.' });
    await this.conversations.handleInboundText({ waMessageId: `${WEB_MESSAGE_PREFIX}${randomUUID()}`, from: link.phoneNumber, text: text.trim() });
    return { sent: true, replyUntil: until.toISOString() };
  }
}
