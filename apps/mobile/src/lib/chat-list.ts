/**
 * The list of saved chats (by day, as counted in India) and the older messages of a long chat. No React Native
 * imports: tested in chat-list.test.ts.
 */
import type { ChatMessage, ChatPage, ChatSummary } from '@/lib/assistant';
import { unwrapData } from '@/lib/envelope';
import type { ListPage } from '@/lib/paged';

export type ChatFilter = 'all' | 'app' | 'whatsapp';

export const CHAT_FILTERS: { value: ChatFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'app', label: 'App' },
  { value: 'whatsapp', label: 'WhatsApp' },
];

/** One page of saved chats, for the `read` of hooks/use-paged-list. */
export function readChatPage(body: unknown): ListPage<ChatSummary> {
  const page = unwrapData<Partial<ChatPage> | null>(body);
  return { items: Array.isArray(page?.chats) ? page.chats : [], next: page?.nextCursor || null, total: null };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const dayNumber = (at: number) => Math.floor((at + IST_OFFSET_MS) / DAY_MS);

/** "Today", "Yesterday" or the date. */
export function dayHeading(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return 'Earlier';
  const days = dayNumber(now) - dayNumber(at);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const day = new Date(at + IST_OFFSET_MS);
  const year = day.getUTCFullYear();
  const thisYear = new Date(now + IST_OFFSET_MS).getUTCFullYear();
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}${year === thisYear ? '' : ` ${year}`}`;
}

export type ChatListRow = { kind: 'day'; key: string; label: string } | { kind: 'chat'; key: string; chat: ChatSummary };

/** The chats in the server's order (newest first) with a heading where the day changes. A chat is listed once. */
export function chatListRows(chats: ChatSummary[], now: number): ChatListRow[] {
  const rows: ChatListRow[] = [];
  const seen = new Set<string>();
  let last = '';
  for (const chat of chats) {
    if (seen.has(chat.id)) continue;
    seen.add(chat.id);
    const label = dayHeading(chat.updatedAt, now);
    if (label !== last) {
      rows.push({ kind: 'day', key: `day-${label}-${chat.id}`, label });
      last = label;
    }
    rows.push({ kind: 'chat', key: chat.id, chat });
  }
  return rows;
}

/** The longest title the server keeps. */
export const CHAT_TITLE_MAX = 60;

/**
 * Messages loaded earlier and the newest page together, each once, the newest page's copy winning. A reply that was
 * asked again replaces the one shown before it.
 */
export function withOlder(older: ChatMessage[], latest: ChatMessage[]): ChatMessage[] {
  if (!older.length) return latest;
  const ids = new Set(latest.map((m) => m.id));
  const answered = new Set(latest.filter((m) => m.role === 'assistant' && m.turnId).map((m) => m.turnId));
  const kept = older.filter((m) => !ids.has(m.id) && !(m.role === 'assistant' && m.kind === 'text' && m.turnId && answered.has(m.turnId)));
  return kept.length ? [...kept, ...latest] : latest;
}

/** The older messages held for a chat, and where the page before them starts (null: nothing older). */
export type Older = { chatId: string; messages: ChatMessage[]; cursor: string | null };

/**
 * A page of older messages put in front of what is held. What is on screen now is held too, so that messages which
 * slide off the newest page later are not lost between the two.
 */
export function addOlder(held: Older | null, chatId: string, page: { messages: ChatMessage[]; olderCursor?: string | null }, latest: ChatMessage[]): Older {
  const shown = withOlder(held?.chatId === chatId ? held.messages : [], latest);
  return { chatId, messages: withOlder(page.messages, shown), cursor: page.olderCursor ?? null };
}
