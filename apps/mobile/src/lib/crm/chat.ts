import type { Blocked, Chat, ChatCounts, ChatMessage, ChatRow, MessageStatus, Template } from '@/lib/crm/types';

/** The rules of a chat on the phone, in the words of the website (features/crm/inbox). */

export const BLOCKED: Record<Blocked, string> = {
  HANDED_OVER: 'This chat was handed to another shop. You can read your part of it.',
  STOPPED: 'This person asked for no more messages. They can write START to allow them again.',
  WINDOW_OVER: 'The 24 hours are over. WhatsApp allows only an approved message now. When they write again you can answer freely.',
};

const TICKS: Partial<Record<MessageStatus, string>> = { SENDING: 'Sending…', SENT: 'Sent', DELIVERED: 'Delivered', READ: 'Read', FAILED: 'Not sent', UNKNOWN: 'Not known if it went' };
export const tickOf = ({ direction, status }: Pick<ChatMessage, 'direction' | 'status'>): string => (direction === 'OUT' ? (TICKS[status] ?? '') : '');
export const wentWrong = ({ status }: Pick<ChatMessage, 'status'>) => status === 'FAILED' || status === 'UNKNOWN';

/** "You can write freely for 3 h 20 min", or null when that time is over. */
export function timeLeft(until: string | null, now = Date.now()): string | null {
  const ms = until ? new Date(until).getTime() - now : 0;
  if (ms <= 0) return null;
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  return `You can write freely for ${hours > 0 ? `${hours} h ` : ''}${minutes % 60} min`;
}

const KINDS: Record<string, string> = { image: 'Photo', document: 'File', audio: 'Voice message', video: 'Video', sticker: 'Sticker', location: 'Location', contacts: 'Contact', template: 'Message' };
export const kindText = (kind: string) => KINDS[kind] ?? 'Message';

/** The last message of a chat in its row. */
export function lastText({ last }: Pick<ChatRow, 'last'>): string {
  if (!last) return 'Nothing said yet';
  const said = last.body.replace(/\s+/g, ' ').trim() || kindText(last.kind);
  return last.direction === 'IN' ? said : last.direction === 'NOTE' ? `Note: ${said}` : `You: ${said}`;
}

/** Whether the counts of the inbox tell of every new message. An older server does not: a second message in a chat that waits already changes none of them. */
export const tellsChatNews = (counts: ChatCounts | undefined): boolean => counts?.messagesThisMonth !== undefined;
/** Whether the chats have changed since the counts were read last. Not the first time: the list is read by itself then. */
export const hasChatNews = (before: ChatCounts | undefined, now: ChatCounts): boolean =>
  before !== undefined && (['mine', 'unassigned', 'waiting', 'messagesThisMonth'] as const).some((name) => before[name] !== now[name]);

/** The messages that may go to this person now: approved ones, and offers only when they agreed to offers. */
export const usableTemplates = (templates: readonly Template[], chat: Pick<Chat, 'permissions'>): Template[] => {
  const offers = chat.permissions.some((one) => one.purpose === 'PROMOTION' && one.state === 'YES');
  return templates.filter((one) => one.status === 'APPROVED' && (one.category === 'UTILITY' || offers));
};

/** A blank called "name" starts with theirs. */
export const startingValues = (template: Template, chat: Pick<Chat, 'name'>) => template.variables.map((label) => (label.toLowerCase() === 'name' ? (chat.name.split(' ')[0] ?? '') : ''));
export const isFilled = (template: Template, values: readonly string[]) => values.length === template.variables.length && values.every((value) => value.trim() !== '');

/** The message with its blanks filled, as the person will read it; an empty blank shows its name. */
export const filled = ({ body, variables }: Pick<Template, 'body' | 'variables'>, values: readonly string[]) =>
  body.replace(/\{\{(\d+)\}\}/g, (all, number: string) => values[Number(number) - 1]?.trim() || (variables[Number(number) - 1] ? `{{${variables[Number(number) - 1]}}}` : all));

/**
 * After a send: whether what was typed can go, and what to say. A message that did not go stays in the box. One that nobody
 * knows about is looked at first, as sending it again could make two.
 */
export function afterSend(answer: { status: MessageStatus; error: string | null }): { clear: boolean; problem: string | null; refused: boolean } {
  if (answer.status === 'FAILED') return { clear: false, problem: answer.error ?? 'The message was not accepted', refused: true };
  if (answer.status === 'UNKNOWN') return { clear: true, problem: 'There was no answer. Look whether it arrived before you send it again.', refused: false };
  return { clear: true, problem: null, refused: false };
}
