import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ChatMessageStatus, MessageDirection, type Conversation, type Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '@/prisma/prisma.service';
import type { DocumentReply, FlowReply, ListChoice, OutboundReply, QuickReply } from '../channels/channel-adapter.interface';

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
    await this.queueMain(conversation, reply);
    // After the reply itself, so a document that cannot be made or sent can never cost the person the message that says it worked.
    if (reply.attachment) {
      const { caption, ...document } = reply.attachment;
      await this.document(conversation, { body: caption ?? '', document: { ...document, optional: true } });
    }
  }

  private async queueMain(conversation: Conversation, reply: OutboundReply): Promise<void> {
    const payload = reply.payload;
    if (reply.flow) {
      await this.flow(conversation, reply.body, reply.flow, payload);
      return;
    }
    if (reply.document) {
      await this.document(conversation, reply, payload);
      return;
    }
    if (reply.list?.rows.length) {
      await this.list(conversation, reply.body, reply.list, payload);
      return;
    }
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

  /** A list message; a body too long for one goes as text first, then the list with a short question. */
  private async list(conversation: Conversation, body: string, list: ListChoice, payload?: Record<string, unknown>): Promise<void> {
    const rows = list.rows.slice(0, 10);
    const shown = { buttonText: list.buttonText, rows, ...(list.sectionTitle ? { sectionTitle: list.sectionTitle } : {}) };
    if (body.length <= BUTTON_BODY_LIMIT) {
      await this.listRow(conversation, body, shown, payload);
      return;
    }
    const parts = splitMessage(body);
    for (const [index, part] of parts.entries()) await this.text(conversation, part, index === 0 ? payload : undefined);
    await this.listRow(conversation, list.prompt ?? DEFAULT_PROMPT, shown);
  }

  private async listRow(conversation: Conversation, body: string, list: Omit<ListChoice, 'prompt'>, payload?: Record<string, unknown>): Promise<void> {
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'interactive-list',
        body,
        payload: { ...(payload ?? {}), list } as unknown as Prisma.InputJsonValue,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.queue.add('send-list', { messageId: message.id });
  }

  /**
   * A form. The message row holds what is needed to send it, including the token, until the send job finishes: it then
   * strips the token and the data from the row (the session keeps only the token's hash). A body too long for the message
   * goes as text first.
   */
  private async flow(conversation: Conversation, body: string, flow: FlowReply, payload?: Record<string, unknown>): Promise<void> {
    let text = body.trim();
    if (text.length > BUTTON_BODY_LIMIT) {
      const parts = splitMessage(text);
      for (const [index, part] of parts.entries()) await this.text(conversation, part, index === 0 ? payload : undefined);
      text = 'Open the form to continue.';
    }
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'flow',
        body: text,
        payload: { ...(payload ?? {}), flow } as unknown as Prisma.InputJsonValue,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.queue.add('send-flow', { messageId: message.id });
  }

  /**
   * The PDF of a record. Only which record is stored: the file is made when it is sent, as the person it goes to, so it
   * is never kept and access is checked at that moment. A caption that is too long goes as text first.
   */
  private async document(conversation: Conversation, reply: OutboundReply, payload?: Record<string, unknown>): Promise<void> {
    const document = reply.document as DocumentReply;
    let caption = reply.body.trim();
    if (caption.length > BUTTON_BODY_LIMIT) {
      const parts = splitMessage(caption);
      for (const [index, part] of parts.entries()) await this.text(conversation, part, index === 0 ? payload : undefined);
      caption = '';
    }
    const message = await this.prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.OUT,
        type: 'document',
        body: caption || null,
        payload: { ...(caption ? payload ?? {} : {}), document } as unknown as Prisma.InputJsonValue,
        status: ChatMessageStatus.QUEUED,
      },
    });
    await this.queue.add('send-document', { messageId: message.id });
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
