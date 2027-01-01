/**
 * Support chat on the phone: the same conversation, endpoints and wording as the web app's
 * support panel. One conversation per person and workspace lives on the server; the phone keeps only what the open
 * screen needs, in memory, and drops it on sign-out and on a workspace switch.
 *
 * Pure rules only (no React Native imports), so they are unit tested.
 */

export type SupportStatus = 'BOT' | 'WAITING_HUMAN' | 'HUMAN' | 'PENDING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type SupportSender = 'USER' | 'BOT' | 'AGENT' | 'SYSTEM';

export type SupportConversation = {
  id: string;
  status: SupportStatus;
  createdAt: string;
  resolvedAt: string | null;
  rating: number | null;
  canReopen: boolean;
  typicalFirstResponseMinutes: number | null;
  /** The latest open hand-over ticket (SUP-<seq>), once the chat is with the team; null before. */
  ticketRef: string | null;
  /** The team the latest ticket is routed to, by name; null before routing. */
  teamName: string | null;
  /** Replies newer than the last one this person saw, on the phone or on the website. */
  unread: number;
};
export type SupportMessage = { id: string; sender: SupportSender; body: string; createdAt: string; clientKey: string | null; fromTeam: boolean; /** The 👍/👎 this bot reply got, when the reader gave one. */ helpful: boolean | null };
export type SupportUnread = { available: boolean; conversationId: string | null; status: SupportStatus | null; unread: number };

/** A message the phone has not yet seen stored. Retried with the same client key, so it is never stored twice. */
export type PendingMessage = { clientKey: string; body: string; state: 'sending' | 'failed' };

/** The server's limit (support-config MESSAGE_MAX). */
export const SUPPORT_MESSAGE_MAX = 4000;
/** The longest note kept with a "Not helpful". */
export const SUPPORT_NOTE_MAX = 500;
export const SUPPORT_NOTE_WORDS = {
  placeholder: 'What was wrong? (optional)',
  label: 'What was wrong with this reply',
  send: 'Send note',
  skip: 'Skip',
};
/** The open screen polls every 3 seconds, as the web panel does. */
export const OPEN_POLL_MS = 3_000;
/** The unread badge on the More tab, while the app is in front. */
export const BADGE_POLL_MS = 60_000;

export const ACTIVE_STATUSES: readonly SupportStatus[] = ['BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER'];

/** Shown before the first message, in the same words as the web app. */
export const SUPPORT_DISCLOSURE =
  'Replies may come from an AI assistant first, and a person from the SoftDigit team can join. Never share passwords, card numbers or one-time codes here. Conversations are kept to help you and to improve support.';

export function humanMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export function statusLine(conv: SupportConversation | null): string {
  switch (conv?.status) {
    case 'BOT':
      return 'You are chatting with the SoftDigit assistant, an AI. Ask for a person at any time.';
    case 'WAITING_HUMAN':
      return conv.typicalFirstResponseMinutes
        ? `Waiting for a person from the SoftDigit team. Replies usually take about ${humanMinutes(conv.typicalFirstResponseMinutes)}.`
        : 'Waiting for a person from the SoftDigit team. They will reply here as soon as they can.';
    case 'HUMAN':
      return 'A person from the SoftDigit team is handling this.';
    case 'PENDING_CUSTOMER':
      return 'The SoftDigit team has replied. Reply here if you need more help.';
    case 'RESOLVED':
      return 'This conversation is resolved.';
    default:
      return 'Ask a question. The SoftDigit assistant, an AI, answers first; a person can take over.';
  }
}

/** The request's number and team, to quote, once the chat is with the team. */
export function requestLine(conv: SupportConversation | null): string | null {
  if (!conv?.ticketRef) return null;
  return conv.teamName ? `Your request is ${conv.ticketRef} · ${conv.teamName}` : `Your request is ${conv.ticketRef}`;
}

/** A reply that arrived since `heardId` was the newest message, to be read aloud; the person's own lines are not. */
export function replyToSay(messages: SupportMessage[], heardId: string | null): SupportMessage | null {
  const newest = messages.at(-1);
  if (!newest || newest.id === heardId) return null;
  return newest.sender === 'BOT' || newest.sender === 'AGENT' ? newest : null;
}

export function senderLabel(sender: SupportSender): string {
  if (sender === 'USER') return 'You';
  if (sender === 'AGENT') return 'SoftDigit team';
  if (sender === 'BOT') return 'Assistant (AI)';
  return '';
}

export const isActive = (conv: SupportConversation | null): boolean => Boolean(conv && ACTIVE_STATUSES.includes(conv.status));
/** The assistant answers, and nobody has been asked for yet. */
export const isWithBot = (conv: SupportConversation | null): boolean => conv?.status === 'BOT';
/** It can be rated, and maybe opened again. A new message begins another one. */
export const isResolved = (conv: SupportConversation | null): boolean => conv?.status === 'RESOLVED';
/** A person can be asked for: in this conversation, or with the first message of a new one. */
export const mayAskForPerson = (conv: SupportConversation | null): boolean => conv === null || isWithBot(conv) || isResolved(conv);

/** Why a draft cannot be sent, or null. */
export function draftProblem(body: string): string | null {
  const text = body.trim();
  if (!text) return 'Write a message first.';
  if (text.length > SUPPORT_MESSAGE_MAX) return `A message can be up to ${SUPPORT_MESSAGE_MAX.toLocaleString('en-US')} characters.`;
  return null;
}

/**
 * Adds messages the phone has not seen, in order, without duplicates. `replace` starts over (a new conversation).
 * Returns the same array when nothing is new, so React skips a render.
 */
export function mergeMessages(base: SupportMessage[], incoming: SupportMessage[], replace = false): SupportMessage[] {
  const start = replace ? [] : base;
  const seen = new Set(start.map((m) => m.id));
  const added = incoming.filter((m) => !seen.has(m.id) && (seen.add(m.id), true));
  if (!added.length) return replace ? start : base;
  return [...start, ...added].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Drops pending messages the server has stored (matched by client key). */
export function settlePending(pending: PendingMessage[], stored: SupportMessage[]): PendingMessage[] {
  const keys = new Set(stored.map((m) => m.clientKey).filter((k): k is string => Boolean(k)));
  if (!keys.size) return pending;
  const left = pending.filter((p) => !keys.has(p.clientKey));
  return left.length === pending.length ? pending : left;
}

export const markPending = (pending: PendingMessage[], clientKey: string, state: PendingMessage['state']): PendingMessage[] =>
  pending.map((p) => (p.clientKey === clientKey ? { ...p, state } : p));

/** What to send again when the connection comes back: failed messages, oldest first. */
export const toRetry = (pending: PendingMessage[]): PendingMessage[] => pending.filter((p) => p.state === 'failed');

/**
 * The message to report as seen, or null when nothing needs marking: only while the screen shows the chat, only when
 * the server counts unread replies, and only once per newest message.
 */
export function messageToMarkRead(input: { visible: boolean; conversation: SupportConversation | null; messages: SupportMessage[]; alreadyMarked: string | null }): string | null {
  const newest = input.messages.at(-1)?.id ?? null;
  if (!input.visible || !input.conversation || !newest || input.conversation.unread === 0 || input.alreadyMarked === newest) return null;
  return newest;
}

/** The More-tab badge text: nothing, a count, or 9+. */
export function badgeText(unread: SupportUnread | undefined): string | null {
  if (!unread?.available || unread.unread <= 0) return null;
  return unread.unread > 9 ? '9+' : String(unread.unread);
}

/** "Assistant is writing" while the bot owes a reply to the person's last message. */
export const botIsWriting = (conv: SupportConversation | null, messages: SupportMessage[], pending: PendingMessage[]): boolean =>
  conv?.status === 'BOT' && messages.at(-1)?.sender === 'USER' && pending.length === 0;

/** The friendly text for an error from the support endpoints. */
export function supportErrorMessage(status: number | undefined, code: string | undefined, fallback: string): string {
  if (status === undefined) return 'You are offline or the server cannot be reached. Messages will be sent when you are back online.';
  if (code === 'SUPPORT_CHAT_OFF') return 'Support chat is not turned on for this workspace yet. Email support instead.';
  if (code === 'SUPPORT_REOPEN_CLOSED') return 'This conversation can no longer be reopened. Write a new message to start another.';
  if (status === 429) return 'Too many messages in a short time. Wait a minute and try again.';
  return fallback;
}
