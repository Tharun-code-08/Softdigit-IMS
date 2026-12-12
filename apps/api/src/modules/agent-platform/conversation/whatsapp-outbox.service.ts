import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ChatMessageStatus, MessageDirection, type Conversation, type Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import type { OutboundReply, QuickReply } from '../channels/channel-adapter.interface';

export type WhatsAppSendJob = { messageId: string };

/** WhatsApp's limits: 4096 characters in a text, 1024 in the body of a message with buttons. Kept a little under. */
export const TEXT_LIMIT = 4000;
export const BUTTON_BODY_LIMIT = 1000;
const DEFAULT_PROMPT = 'Choose an option:';

/**
 * Splits a long message into parts WhatsApp accepts, at line ends where it can (a list is never cut in the middle of
 * a line), at a space when one line is longer than the limit, and in the middle of a word only as a last resort.
 */
export function splitMessage(body: string, limit = TEXT_LIMIT): string[] {
  const text = body.trim();
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) parts.push(current.trimEnd());
    current = '';
  };
  for (const line of text.split('\n')) {
    let rest = line;
    while (rest.length > limit) {
      const cut = rest.lastIndexOf(' ', limit);
      const at = cut > limit / 2 ? cut : limit;
      flush();
      parts.push(rest.slice(0, at).trimEnd());
      rest = rest.slice(at).trimStart();
    }
    if (current.length + rest.length + 1 > limit) flush();
    current = current ? `${current}\n${rest}` : rest;
  }
  flush();
  return parts;
}

/**
 * Puts what we say on WhatsApp into the send queue: one message row per message (so a failed send can be seen and
 * retried), in order, split to WhatsApp's size limits. A reply with buttons whose body is too long for one message
 * goes as text first and then a short question with the buttons, so the buttons are never lost to a send error.
 */
@Injectable()
export class WhatsAppOutboxService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('whatsapp') private readonly queue: Queue<WhatsAppSendJob>,
  ) {}

  async queueReply(conversation: Conversation, reply: OutboundReply): Promise<void> {
    const payload = reply.payload;
    if (!reply.buttons?.length) {
      const parts = splitMessage(reply.body);
      for (const [index, part] of parts.entries()) await this.text(conversation, part, index === 0 ? payload : undefined);
      return;
    }
    if (reply.body.length <= BUTTON_BODY_LIMIT) {
      await this.interactive(conversation, reply.body, reply.buttons, payload);
      return;
    }
    const parts = splitMessage(reply.body);
    for (const [index, part] of parts.entries()) await this.text(conversation, part, index === 0 ? payload : undefined);
    await this.interactive(conversation, reply.prompt ?? DEFAULT_PROMPT, reply.buttons);
  }

  async queueText(conversation: Conversation, body: string): Promise<void> {
    await this.queueReply(conversation, { body });
  }

  private async text(conversation: Conversation, body: string, payload?: Record<string, unknown>): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'text',
        body,
        status: ChatMessageStatus.QUEUED,
        ...(payload ? { payload: payload as Prisma.InputJsonValue } : {}),
      },
    });
    await this.queue.add('send-text', { messageId: message.id });
  }

  private async interactive(conversation: Conversation, body: string, buttons: [QuickReply, ...QuickReply[]], payload?: Record<string, unknown>): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'interactive',
        body,
        payload: { ...(payload ?? {}), buttons } as unknown as Prisma.InputJsonValue,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.queue.add('send-interactive', { messageId: message.id });
  }
}
