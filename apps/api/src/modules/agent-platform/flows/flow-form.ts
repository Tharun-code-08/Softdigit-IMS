import { Injectable } from '@nestjs/common';
import type { Conversation, UserChannelLink, WhatsAppFlowSession } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import type { OutboundReply } from '../channels/channel-adapter.interface';

/** Everything a form's handler is given for one finished form. The person is already known to be active. */
export type FormAnswer = {
  link: UserChannelLink;
  conversation: Conversation;
  /** The session the answer used up: who it was for, which form, and what was offered. */
  session: WhatsAppFlowSession;
  /** The values the person sent. Never trusted: a handler checks each one. */
  answer: Record<string, unknown>;
  user: RequestUser;
};

/**
 * One kind of WhatsApp form's answer. A handler checks the values (against what the form offered and against the database,
 * as that person), then returns the reply: a draft to approve in the chat, or what was wrong and the form again. It never
 * creates a record itself: the draft goes through the same approval and the same services as everything else.
 */
export interface FlowFormHandler {
  /** The form's key, as kept in its sessions (`add_product`, `edit_product`). */
  readonly key: string;
  handle(form: FormAnswer): Promise<OutboundReply>;
}

/** Opens a form for a person in a chat: the reply that carries it, or null when it cannot be offered (not set up, not allowed). */
export type FormOpener = (open: { link: UserChannelLink; user: RequestUser; conversationId: string }) => Promise<OutboundReply | null>;

/**
 * Handlers by form key, and the openers of the forms that need nothing but the person to open (the menu opens "Add a product" and
 * "New purchase order" by key, without knowing either). Each registers itself when the app starts, as tools do in the tool registry.
 */
@Injectable()
export class FlowFormRegistry {
  private readonly handlers = new Map<string, FlowFormHandler>();
  private readonly openers = new Map<string, FormOpener>();

  registerOpener(key: string, opener: FormOpener): void {
    if (this.openers.has(key)) throw new Error(`An opener for the form "${key}" is already registered`);
    this.openers.set(key, opener);
  }

  /** The form's reply, or null when the form is unknown or cannot be offered: the caller carries on in chat. */
  async open(key: string, open: Parameters<FormOpener>[0]): Promise<OutboundReply | null> {
    const opener = this.openers.get(key);
    return opener ? opener(open) : null;
  }

  register(handler: FlowFormHandler): void {
    if (this.handlers.has(handler.key)) throw new Error(`A handler for the form "${handler.key}" is already registered`);
    this.handlers.set(handler.key, handler);
  }

  get(key: string): FlowFormHandler | undefined {
    return this.handlers.get(key);
  }

  keys(): string[] {
    return [...this.handlers.keys()];
  }
}

export const INACTIVE_REPLY = 'Your ERP account linked to this number is no longer active. Please contact your administrator.';
export const SOMETHING_WRONG_REPLY = '⚠️ Sorry, I could not use that form just now. Please try again from the menu.';

/** A draft's summary with Approve and Cancel for that task: the one reply every form ends in. */
export function approvalReply(taskNumber: number, summary: string): OutboundReply {
  return {
    body: summary,
    buttons: [
      { id: `approve #${taskNumber}`, title: `✅ Approve #${taskNumber}`.slice(0, 20) },
      { id: `cancel #${taskNumber}`, title: '❌ Cancel' },
    ],
    prompt: `Task #${taskNumber}: approve it?`,
  };
}

/** What was wrong, one line each, for a form that is about to be opened again. */
export function problemList(problems: string[]): string {
  return problems.map((p) => `• ${p}`).join('\n');
}
