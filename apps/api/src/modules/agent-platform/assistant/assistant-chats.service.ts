import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import {
  AgentTaskStatus,
  AssistantMessageKind,
  AssistantOutcome,
  ChatMessageStatus,
  ChannelLinkStatus,
  ChatChannel,
  ConversationStatus,
  MessageDirection,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import type { AiHistoryTurn } from '../ai/provider/ai-provider.interface';
import { IN_APP_HISTORY_LIMIT } from '../ai/ai-orchestrator.service';
import { savedRecords, type AnswerRecord } from '../ai/answer-records';
import { AssistantFilesService } from './assistant-files.service';
import { InAppDraftsService, type WaitingDraftRef } from './in-app-drafts.service';
import { keptPaper, type KeptPaper } from './kept-paper';
import { PaperPagesService } from './paper-pages.service';
import { toFeedbackView, type FeedbackView } from './assistant-feedback.service';
import { readingsIn } from '../reading/reading-render';
import { ReadingStoreService } from '../reading/reading-store.service';
import { savedRecord, type TaskRecord } from '../tasks/task-records';

export const CHAT_TITLE_LENGTH = 60;
export const CHAT_PAGE_SIZE = 30;
/** Most messages a chat sends to the app when opened (the newest ones). */
export const CHAT_MESSAGES_LIMIT = 200;
/** A question still PENDING after this long belongs to a turn that died with its server: it may be asked again. */
export const STALE_TURN_MS = 10 * 60_000;
/** What a scrubbed draft of a deleted chat says instead of its content. */
export const REMOVED_WITH_CHAT = 'Removed with the chat';

/** `whatsapp`: a chat held on WhatsApp, listed here to read (and continue in a new chat), never written to. */
export type ChatSource = 'app' | 'whatsapp';
export type ChatSummary = { id: string; title: string; updatedAt: string; source?: ChatSource };
export type ChatPage = { chats: ChatSummary[]; nextCursor: string | null; /** The draft waiting in any of the chats. */ waitingDraft: WaitingDraftRef | null };
/** Which chats a list shows: all of them, the ones made here, or the ones held on WhatsApp. */
export type ChatFilter = 'all' | 'app' | 'whatsapp';

/** Meta lets a business answer in free text only within 24 hours of the person's last WhatsApp message; we stop an hour early. */
export const WHATSAPP_REPLY_WINDOW_MS = 23 * 3_600_000;
/** Messages typed on the website into a WhatsApp chat: kept as the person's, but they never open Meta's window. */
export const WEB_MESSAGE_PREFIX = 'web:';
export type ChatMessageView = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'attachment' | 'decision';
  text: string;
  /** How the turn ended; only `complete` turns are history the model sees. */
  outcome: 'pending' | 'complete' | 'blocked' | 'failed' | 'stopped';
  turnId: string | null;
  createdAt: string;
  /** A question that was asked again: when the latest attempt began. Whether it is still being answered counts from here. */
  askedAt?: string;
  /** The person's thumbs up or down on an assistant reply. */
  feedback?: FeedbackView | null;
  /** On the line an approval left: what was made, so its Done link is still there after a reload. */
  record?: TaskRecord;
  /** On an answer: the records it names, for the app to open. */
  records?: AnswerRecord[];
  /** Photos the reply read: the reading number and how many photos are still kept (30 days). */
  photos?: Array<{ reading: number; count: number }>;
  /** A photo or file the person sent on WhatsApp (only its place in the chat is kept in the message). */
  attachment?: 'image' | 'document';
  /** A reply answered without a model call: nothing was taken from the allowance. */
  instant?: boolean;
  /** WhatsApp chats only: a reply that did not reach the phone. */
  delivery?: 'failed';
  /** WhatsApp chats only: a message the assistant sent by itself (the daily summary, a low stock alert...). */
  scheduled?: string;
  /** WhatsApp chats only: the person typed this on the website. */
  fromWeb?: boolean;
};

/** A chat this user owns, as the checks found it. */
export type OwnChat = { id: string; title: string; linkId: string; deletedAt: Date | null };

/** Where a question stands when it is (re)submitted with its key. */
export type BegunTurn =
  | { state: 'new' | 'retry'; chat: OwnChat; turnId: string; userMessage: ChatMessageView; /** The page it was first asked on, if any. */ page?: string }
  | { state: 'done'; chat: OwnChat; turnId: string; userMessage: ChatMessageView; reply: ChatMessageView | null }
  | { state: 'in_progress'; chat: OwnChat; turnId: string; userMessage: ChatMessageView; page?: string; /** Set while the queue has it, or is about to. */ paper?: KeptPaper };

/** How a turn ends: what is said, and what stays beside it. `onlyIfPending`: nothing is written when it has ended already. */
type TurnEnding = { chatId: string; turnId: string; text: string; outcome: AssistantOutcome; payload?: Prisma.InputJsonValue; onlyIfPending?: boolean };

/** Where the question of a key stands, in the words of the chat. */
export type TurnPlace = { id: string; chatId: string; outcome: ChatMessageView['outcome'] };

export const MESSAGE_SELECT = {
  id: true,
  direction: true,
  kind: true,
  body: true,
  outcome: true,
  turnId: true,
  createdAt: true,
  payload: true,
  feedback: { select: { value: true, reason: true } },
} satisfies Prisma.MessageSelect;
type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_SELECT }>;

/** Control and text-direction characters never belong in a title (they can disguise what it says). */
// eslint-disable-next-line no-control-regex
const UNSAFE_TITLE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** A chat's name: one line, no control characters, at most 60 characters; "New chat" when nothing is left. */
export function chatTitle(text: string): string {
  const clean = text.replace(UNSAFE_TITLE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  const chars = Array.from(clean);
  return chars.length > CHAT_TITLE_LENGTH ? `${chars.slice(0, CHAT_TITLE_LENGTH - 1).join('').trimEnd()}…` : clean;
}

/** Escapes LIKE wildcards so a search for "50%" finds "50%", not "500". */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** When a question's latest attempt began (`payload.askedAt`), if it was asked again. */
export function askedAtOf(payload: unknown): Date | null {
  const value = payload && typeof payload === 'object' ? (payload as { askedAt?: unknown }).askedAt : null;
  const at = typeof value === 'string' ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/** The page a question was asked on, as it was kept with it (`payload.page`). */
export function pageOf(payload: unknown): string | undefined {
  const page = payload && typeof payload === 'object' ? (payload as { page?: unknown }).page : undefined;
  return typeof page === 'string' ? page : undefined;
}

/** What stays beside a question that is asked again. The pages of an earlier try do not: a job that still has them finds nothing to do. */
function keptForAgain(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  return Object.fromEntries(Object.entries(payload).filter(([name]) => name !== 'paper'));
}

const outcomeWord = (outcome: AssistantOutcome | null) => (outcome ?? AssistantOutcome.COMPLETE).toLowerCase() as ChatMessageView['outcome'];

export function toMessageView(row: MessageRow): ChatMessageView {
  const askedAt = row.direction === MessageDirection.IN ? askedAtOf(row.payload) : null;
  const record = row.kind === AssistantMessageKind.DECISION ? savedRecord((row.payload as { record?: unknown } | null)?.record) : null;
  const records = row.direction === MessageDirection.OUT ? savedRecords((row.payload as { records?: unknown } | null)?.records) : [];
  return {
    id: row.id,
    role: row.direction === MessageDirection.IN ? 'user' : 'assistant',
    kind: (row.kind ?? AssistantMessageKind.TEXT).toLowerCase() as ChatMessageView['kind'],
    text: row.body ?? '',
    outcome: outcomeWord(row.outcome),
    turnId: row.turnId,
    createdAt: row.createdAt.toISOString(),
    ...(askedAt ? { askedAt: askedAt.toISOString() } : {}),
    ...(row.direction === MessageDirection.OUT ? { feedback: toFeedbackView(row.feedback) } : {}),
    ...(record ? { record } : {}),
    ...(records.length ? { records } : {}),
  };
}

export { readingsIn };

/** Most messages of a WhatsApp chat copied into a new app chat. */
const CONTINUE_MESSAGES = 12;

/** Whether a saved reply was answered without a model call (`payload.instant`). */
function isInstant(payload: unknown): boolean {
  return !!payload && typeof payload === 'object' && (payload as { instant?: unknown }).instant === true;
}

/** The reading numbers a message payload carries (`payload.readings[].number`). */
export function readingNumbers(payload: unknown): number[] {
  return readingList(payload)
    .map((r) => (r as { number?: unknown }).number)
    .filter((n): n is number => typeof n === 'number' && Number.isInteger(n));
}

/** What a message the assistant sent by itself was ("daily_summary"), from its payload or its template name. */
export function scheduledKind(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const kind = (payload as { scheduled?: unknown }).scheduled;
  return typeof kind === 'string' && /^[a-z_]{1,40}$/.test(kind) ? kind : null;
}

function readingList(payload: unknown): unknown[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const list = (payload as { readings?: unknown }).readings;
  return Array.isArray(list) ? list.filter((r) => r && typeof r === 'object') : [];
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string, message = 'That page of chats could not be found. Reload the list.'): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new BadRequestException({ code: 'INVALID_CURSOR', message });
  }
  return { at, id };
}

/**
 * The assistant's chats, saved on the server so they are there after signing out and on every device (Assistant v2,
 * phase 1). A chat is a conversation under the person's in-app channel link for their current company, with a title.
 *
 * Every read and write checks that the chat is this user's, in their current company, and not deleted; anything else
 * is "not found", so nobody can tell whether someone else's chat exists. Chat text never goes to logs.
 */
@Injectable()
export class AssistantChatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: InAppDraftsService,
    private readonly files: AssistantFilesService,
    @Optional() private readonly readings?: ReadingStoreService,
    @Optional() private readonly pages?: PaperPagesService,
  ) {}

  /** The chats of this person's own WhatsApp link(s) in their current company (read-only here). */
  private whatsAppChats(user: RequestUser): Prisma.ConversationWhereInput {
    return { userChannelLink: { userId: user.id, companyId: user.companyId ?? undefined, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE } };
  }

  /**
   * The user's chats, most recent first, a page at a time; `q` searches titles (and, for WhatsApp chats, what was
   * said). Chats held on WhatsApp are listed too, marked `source: 'whatsapp'`, named after their first message.
   */
  async list(user: RequestUser, options: { cursor?: string; q?: string; source?: ChatFilter } = {}): Promise<ChatPage> {
    const linkId = await this.drafts.linkFor(user);
    const after = options.cursor ? decodeCursor(options.cursor) : null;
    const q = options.q?.replace(UNSAFE_TITLE_CHARS, ' ').trim().slice(0, 100);
    const rows = await this.prisma.conversation.findMany({
      where: {
        deletedAt: null,
        lastMessageAt: { not: null },
        AND: [
          options.source === 'app'
            ? { userChannelLinkId: linkId, title: { not: null } }
            : options.source === 'whatsapp'
              ? this.whatsAppChats(user)
              : { OR: [{ userChannelLinkId: linkId, title: { not: null } }, this.whatsAppChats(user)] },
          ...(q ? [{ id: { in: await this.searchIds(user, linkId, q) } }] : []),
          ...(after ? [{ OR: [{ lastMessageAt: { lt: after.at } }, { lastMessageAt: after.at, id: { lt: after.id } }] }] : []),
        ],
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: CHAT_PAGE_SIZE + 1,
      select: { id: true, title: true, lastMessageAt: true, userChannelLinkId: true },
    });
    const page = rows.slice(0, CHAT_PAGE_SIZE);
    const last = page[page.length - 1];
    const untitled = page.filter((row) => row.userChannelLinkId !== linkId).map((row) => row.id);
    const names = await this.whatsAppTitles(untitled);
    return {
      chats: page.map((row) =>
        row.userChannelLinkId === linkId
          ? { id: row.id, title: row.title ?? 'New chat', updatedAt: row.lastMessageAt!.toISOString(), source: 'app' as const }
          : { id: row.id, title: names.get(row.id) ?? 'WhatsApp chat', updatedAt: row.lastMessageAt!.toISOString(), source: 'whatsapp' as const },
      ),
      nextCursor: rows.length > CHAT_PAGE_SIZE && last ? encodeCursor(last.lastMessageAt!, last.id) : null,
      waitingDraft: await this.drafts.waiting(user),
    };
  }

  /** A WhatsApp chat's name: its first message, as one clean line. */
  private async whatsAppTitles(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const firsts = await this.prisma.message.findMany({
      where: { conversationId: { in: ids }, direction: MessageDirection.IN, body: { not: null } },
      orderBy: [{ conversationId: 'asc' }, { createdAt: 'asc' }],
      distinct: ['conversationId'],
      select: { conversationId: true, body: true },
    });
    return new Map(firsts.map((m) => [m.conversationId, chatTitle((m.body ?? '').replace(/^\[(photo|file[^\]]*)\]\s*/i, '📷 '))]));
  }

  /** Ids of the user's chats whose title contains `q` (case-insensitive, wildcards taken literally), or that say it on WhatsApp. */
  private async searchIds(user: RequestUser, linkId: string, q: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM conversations
      WHERE user_channel_link_id = ${linkId}::uuid AND deleted_at IS NULL AND title ILIKE ${likePattern(q)} ESCAPE '\\'
      ORDER BY last_message_at DESC NULLS LAST, id DESC
      LIMIT 500`;
    const spoken = await this.prisma.message.findMany({
      where: { body: { contains: q, mode: 'insensitive' }, conversation: { deletedAt: null, ...this.whatsAppChats(user) } },
      distinct: ['conversationId'],
      select: { conversationId: true },
      take: 500,
    });
    return [...rows.map((r) => r.id), ...spoken.map((m) => m.conversationId)];
  }

  /**
   * A chat with its newest messages and the draft waiting in it, if any. A WhatsApp chat comes back read-only.
   * `before` (the `olderCursor` of an earlier answer) gives the messages older than that one instead.
   */
  async get(user: RequestUser, chatId: string, options: { before?: string } = {}) {
    const chat = await this.readableChat(user, chatId);
    const before = options.before ? decodeCursor(options.before, 'Those older messages could not be found. Reload the chat.') : null;
    // One more than a page is read, to know whether there is anything older.
    const found = await this.prisma.message.findMany({
      where: { conversationId: chat.id, ...(before ? { OR: [{ createdAt: { lt: before.at } }, { createdAt: before.at, id: { lt: before.id } }] } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CHAT_MESSAGES_LIMIT + 1,
      select: { ...MESSAGE_SELECT, type: true, status: true, waMessageId: true },
    });
    const rows = found.slice(0, CHAT_MESSAGES_LIMIT);
    const oldest = found.length > CHAT_MESSAGES_LIMIT ? rows[rows.length - 1] : undefined;
    const olderCursor = oldest ? encodeCursor(oldest.createdAt, oldest.id) : null;
    const kept = await this.keptPhotos(user, rows.map((r) => r.payload));
    const wa = chat.source === 'whatsapp';
    const messages = rows.reverse().map((row) => {
      const view = toMessageView(row);
      const numbers = readingNumbers(row.payload).filter((n) => kept.has(n));
      const attachment = row.direction === MessageDirection.IN && (row.type === 'image' || row.type === 'document') ? (row.type as 'image' | 'document') : undefined;
      const scheduled = wa ? scheduledKind(row.payload) : null;
      return {
        ...view,
        ...(isInstant(row.payload) ? { instant: true } : {}),
        ...(numbers.length ? { photos: numbers.map((n) => ({ reading: n, count: kept.get(n)! })) } : {}),
        ...(attachment ? { attachment } : {}),
        ...(wa && row.direction === MessageDirection.OUT && row.status === ChatMessageStatus.FAILED ? { delivery: 'failed' as const } : {}),
        ...(scheduled ? { scheduled } : {}),
        ...(wa && row.waMessageId?.startsWith(WEB_MESSAGE_PREFIX) ? { fromWeb: true } : {}),
      };
    });
    return {
      chat: { id: chat.id, title: chat.title, source: chat.source, readOnly: chat.source === 'whatsapp' },
      messages,
      hasMore: olderCursor !== null,
      olderCursor,
      ...(wa ? { whatsapp: { replyUntil: (await this.whatsAppReplyUntil(chat.id))?.toISOString() ?? null } } : {}),
      draft: await this.drafts.pending(user, chat.id),
      waitingDraft: await this.drafts.waiting(user),
    };
  }

  /**
   * Until when a message typed here can be answered on the person's WhatsApp: 23 hours after their last real WhatsApp
   * message (one typed on the website does not count). Null when that time has passed.
   */
  async whatsAppReplyUntil(chatId: string, now = new Date()): Promise<Date | null> {
    const last = await this.prisma.message.findFirst({
      where: { conversationId: chatId, direction: MessageDirection.IN, NOT: { waMessageId: { startsWith: WEB_MESSAGE_PREFIX } } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const until = last ? new Date(last.createdAt.getTime() + WHATSAPP_REPLY_WINDOW_MS) : null;
    return until && until > now ? until : null;
  }

  /** Photos still kept for the readings these messages carry (the person's own, in their current company). */
  private async keptPhotos(user: RequestUser, payloads: unknown[]): Promise<Map<number, number>> {
    const numbers = [...new Set(payloads.flatMap(readingNumbers))];
    if (!numbers.length || !user.companyId) return new Map();
    const rows = await this.prisma.documentReading.findMany({
      where: { companyId: user.companyId, userId: user.id, number: { in: numbers }, imagesDeletedAt: null },
      select: { number: true, imageKeys: true },
    });
    return new Map(rows.filter((r) => r.imageKeys.length > 0).map((r) => [r.number, r.imageKeys.length]));
  }

  /** One kept photo of a reading of this person's: bytes and type, or 404 when it is gone or not theirs. */
  async photo(user: RequestUser, reading: number, index: number): Promise<{ buffer: Buffer; contentType: string }> {
    const found = user.companyId && this.readings ? await this.readings.photo(user.companyId, user.id, reading, index) : null;
    if (!found) throw new NotFoundException({ code: 'PHOTO_NOT_FOUND', message: 'That photo is no longer kept.' });
    return found;
  }

  /**
   * A chat this person can read: one of their app chats, or one of their own WhatsApp chats in the company they are in
   * now. Only `ownChat` (app chats) is used to rename, delete or send, so a WhatsApp chat can never be written to here.
   */
  async readableChat(user: RequestUser, chatId: string): Promise<{ id: string; title: string; source: ChatSource }> {
    try {
      const own = await this.ownChat(user, chatId);
      return { id: own.id, title: own.title, source: 'app' };
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
    const wa = await this.prisma.conversation.findFirst({ where: { id: chatId, deletedAt: null, companyId: user.companyId ?? undefined, ...this.whatsAppChats(user) }, select: { id: true } });
    if (!wa) throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That chat was not found.' });
    const names = await this.whatsAppTitles([wa.id]);
    return { id: wa.id, title: names.get(wa.id) ?? 'WhatsApp chat', source: 'whatsapp' };
  }

  /**
   * "Continue in a new chat": a new app chat that starts with the latest messages of a WhatsApp chat (and what was
   * read from its photos), so the person can carry on with the assistant on the web. The WhatsApp chat is not changed.
   */
  async continueInNewChat(user: RequestUser, chatId: string): Promise<{ id: string; title: string }> {
    const source = await this.readableChat(user, chatId);
    if (source.source !== 'whatsapp') throw new BadRequestException({ code: 'NOT_A_WHATSAPP_CHAT', message: 'Only a WhatsApp chat is continued this way.' });
    const linkId = await this.drafts.linkFor(user);
    const recent = await this.prisma.message.findMany({
      where: { conversationId: source.id, body: { not: null }, type: { in: ['text', 'image', 'document', 'note', 'interactive'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: CONTINUE_MESSAGES,
      select: { direction: true, body: true, payload: true, createdAt: true },
    });
    const copy = recent.reverse();
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const chat = await tx.conversation.create({
        data: { companyId: user.companyId!, userChannelLinkId: linkId, title: chatTitle(`From WhatsApp: ${source.title}`), lastMessageAt: now },
        select: { id: true, title: true },
      });
      // One turn per message: the model reads them as an earlier conversation, with the photo readings alongside.
      let at = now.getTime() - copy.length * 1000;
      for (const m of copy) {
        at += 1000;
        await tx.message.create({
          data: {
            conversationId: chat.id,
            direction: m.direction,
            type: 'text',
            body: m.body,
            status: m.direction === MessageDirection.IN ? ChatMessageStatus.RECEIVED : ChatMessageStatus.SENT,
            kind: AssistantMessageKind.TEXT,
            outcome: AssistantOutcome.COMPLETE,
            turnId: randomUUID(),
            createdAt: new Date(at),
            ...(m.direction === MessageDirection.OUT && m.payload ? { payload: { readings: readingList(m.payload) } as Prisma.InputJsonValue } : {}),
          },
        });
      }
      return { id: chat.id, title: chat.title ?? 'New chat' };
    });
  }

  async rename(user: RequestUser, chatId: string, title: string): Promise<ChatSummary> {
    const chat = await this.ownChat(user, chatId);
    const updated = await this.prisma.conversation.update({
      where: { id: chat.id },
      data: { title: chatTitle(title) },
      select: { id: true, title: true, lastMessageAt: true },
    });
    return { id: updated.id, title: updated.title ?? 'New chat', updatedAt: (updated.lastMessageAt ?? new Date()).toISOString() };
  }

  /**
   * Deletes a chat now (the app asks first). In order:
   * 1. An approved action still running in it: refused (409), try again in a moment.
   * 2. The chat is marked deleted, so no new turn can land in it, and drafts still waiting are cancelled; their
   *    import slots are given back.
   * 3. Cancelled and failed drafts lose their content. Completed drafts stay as they are: they are the audit record of
   *    a real change, which exists in the app anyway.
   * 4. Every message goes (feedback with them).
   * Data import jobs are business records with their own page and stay. Photos read in the chat, and their readings, are deleted,
   * and so are the pages of a paper that still waits to be read.
   * Deleting a chat that is already deleted finishes steps 3 and 4, so a failed delete can be repeated.
   */
  async softDelete(user: RequestUser, chatId: string): Promise<void> {
    const chat = await this.ownChat(user, chatId, { allowDeleted: true });
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversations WHERE id = ${chat.id}::uuid FOR UPDATE`;
      const running = await tx.agentTask.count({ where: { conversationId: chat.id, status: AgentTaskStatus.RUNNING } });
      if (running) {
        throw new ConflictException({ code: 'ACTION_RUNNING', message: 'An approved action is still running; try again in a moment.' });
      }
      await tx.conversation.update({
        where: { id: chat.id },
        data: {
          deletedAt: chat.deletedAt ?? new Date(),
          title: null,
          status: ConversationStatus.CLOSED,
          summary: null,
          summaryProvenance: Prisma.DbNull,
          summaryVersion: { increment: 1 },
        },
      });
      await tx.agentTask.updateMany({
        where: { conversationId: chat.id, status: AgentTaskStatus.WAITING_APPROVAL },
        data: { status: AgentTaskStatus.CANCELLED, failureReason: REMOVED_WITH_CHAT },
      });
    });
    // Before the drafts lose their content: the import ids are in it.
    await this.files.releaseAbandoned(user);
    // Before the messages go: they name the pages.
    const waiting = this.pages ? await this.prisma.message.findMany({ where: { conversationId: chat.id, direction: MessageDirection.IN, outcome: AssistantOutcome.PENDING }, select: { payload: true } }) : [];
    await this.scrub(chat.id);
    await this.pages?.remove(waiting.flatMap(({ payload }) => keptPaper(payload)?.keys ?? []));
    // The photos of papers sent in it, and what was read from them, go with the chat.
    if (user.companyId) await this.readings?.deleteForConversation(user.companyId, chat.id);
  }

  private async scrub(conversationId: string): Promise<void> {
    const ended = { conversationId, status: { in: [AgentTaskStatus.CANCELLED, AgentTaskStatus.FAILED] } };
    await this.prisma.$transaction([
      this.prisma.agentTaskStep.updateMany({ where: { task: ended }, data: { result: Prisma.DbNull, error: null } }),
      this.prisma.agentTask.updateMany({
        where: ended,
        data: { payload: {}, summary: REMOVED_WITH_CHAT, result: Prisma.DbNull, failureReason: REMOVED_WITH_CHAT },
      }),
      this.prisma.message.deleteMany({ where: { conversationId } }),
    ]);
  }

  /** The chat if it is this user's, in their current company (and not deleted, unless asked); otherwise 404. */
  async ownChat(user: RequestUser, chatId: string, options: { allowDeleted?: boolean } = {}): Promise<OwnChat> {
    const linkId = await this.drafts.linkFor(user);
    const chat = await this.prisma.conversation.findFirst({
      where: {
        id: chatId,
        userChannelLinkId: linkId,
        companyId: user.companyId ?? undefined,
        ...(options.allowDeleted ? {} : { deletedAt: null, title: { not: null } }),
      },
      select: { id: true, title: true, deletedAt: true },
    });
    if (!chat) throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That chat was not found.' });
    return { id: chat.id, title: chat.title ?? 'New chat', linkId, deletedAt: chat.deletedAt };
  }

  /**
   * The earlier turns the model gets: the latest complete questions and replies of this chat, read from the database
   * (the app never sends history to these endpoints, so it cannot put words in the assistant's mouth).
   */
  async history(chatId: string, before: Date): Promise<AiHistoryTurn[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId: chatId, outcome: AssistantOutcome.COMPLETE, createdAt: { lt: before }, body: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: IN_APP_HISTORY_LIMIT,
      select: { direction: true, body: true, payload: true },
    });
    return rows.reverse().map((row) => ({
      role: row.direction === MessageDirection.IN ? 'user' : 'assistant',
      // A reply that came with a photo reading carries what was read, so the next question can be about it.
      text: `${row.body ?? ''}${readingsIn(row.payload)}`,
    }));
  }

  /** Where the question stands that a key started, for the person who sent it; null before it is saved, and once its chat is deleted. */
  async turnOf(user: RequestUser, clientKey: string): Promise<TurnPlace | null> {
    const linkId = await this.drafts.linkFor(user);
    const message = await this.prisma.message.findFirst({
      where: { clientKey, direction: MessageDirection.IN, conversation: { userChannelLinkId: linkId, deletedAt: null } },
      select: { turnId: true, conversationId: true, outcome: true },
    });
    return message?.turnId ? { id: message.turnId, chatId: message.conversationId, outcome: outcomeWord(message.outcome) } : null;
  }

  /**
   * Saves a question before it is answered, exactly once per key: a retry of the same key finds the turn it started.
   * A new chat is made when `chatId` is absent, named after the question. `page` stays with the question: asked again, it is
   * about the page it was first asked on, whatever is open by then.
   */
  async beginTurn(
    user: RequestUser,
    input: { chatId?: string; clientKey: string; text: string; kind?: AssistantMessageKind; title?: string; page?: string },
  ): Promise<BegunTurn> {
    const linkId = await this.drafts.linkFor(user);
    const chat = input.chatId ? await this.ownChat(user, input.chatId) : null;
    return this.prisma.$transaction(async (tx) => {
      // Two submissions of one key at once (a double click, a retry racing the first try) queue here.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assistant-turn:${user.id}:${input.clientKey}`}))`;
      const existing = await tx.message.findFirst({
        where: { clientKey: input.clientKey, direction: MessageDirection.IN, conversation: { userChannelLinkId: linkId } },
        select: { ...MESSAGE_SELECT, conversation: { select: { id: true, title: true, deletedAt: true } } },
      });
      if (existing) {
        const where = existing.conversation;
        if (where.deletedAt || !where.title) throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That chat was not found.' });
        const own: OwnChat = { id: where.id, title: where.title, linkId, deletedAt: null };
        const turnId = existing.turnId ?? randomUUID();
        const page = pageOf(existing.payload);
        const stale = Date.now() - (askedAtOf(existing.payload) ?? existing.createdAt).getTime() > STALE_TURN_MS;
        if (existing.outcome === AssistantOutcome.PENDING && !stale) {
          const paper = keptPaper(existing.payload);
          return { state: 'in_progress', chat: own, turnId, userMessage: toMessageView(existing), ...(page ? { page } : {}), ...(paper ? { paper } : {}) };
        }
        if (existing.outcome === AssistantOutcome.PENDING || existing.outcome === AssistantOutcome.FAILED) {
          // Asked again: the failed reply goes, the question waits for a new one under the same turn.
          await tx.message.deleteMany({ where: { conversationId: own.id, turnId, direction: MessageDirection.OUT } });
          // This attempt's time goes beside the question; createdAt stays, since the order of the chat depends on it.
          const again = await tx.message.update({
            where: { id: existing.id },
            data: { outcome: AssistantOutcome.PENDING, turnId, payload: { ...keptForAgain(existing.payload), askedAt: new Date().toISOString() } as Prisma.InputJsonValue },
            select: MESSAGE_SELECT,
          });
          return { state: 'retry', chat: own, turnId, userMessage: toMessageView(again), ...(page ? { page } : {}) };
        }
        const reply = await tx.message.findFirst({
          where: { conversationId: own.id, turnId, direction: MessageDirection.OUT },
          orderBy: { createdAt: 'desc' },
          select: MESSAGE_SELECT,
        });
        return { state: 'done', chat: own, turnId, userMessage: toMessageView(existing), reply: reply ? toMessageView(reply) : null };
      }

      const now = new Date();
      const own: OwnChat =
        chat ??
        (await tx.conversation
          .create({
            data: { companyId: user.companyId!, userChannelLinkId: linkId, title: chatTitle(input.title ?? input.text), lastMessageAt: now },
            select: { id: true, title: true },
          })
          .then((c) => ({ id: c.id, title: c.title ?? 'New chat', linkId, deletedAt: null })));
      const turnId = randomUUID();
      const message = await tx.message.create({
        data: {
          conversationId: own.id,
          direction: MessageDirection.IN,
          type: 'text',
          body: input.text,
          status: ChatMessageStatus.RECEIVED,
          kind: input.kind ?? AssistantMessageKind.TEXT,
          outcome: AssistantOutcome.PENDING,
          clientKey: input.clientKey,
          turnId,
          createdAt: now,
          ...(input.page ? { payload: { page: input.page } } : {}),
        },
        select: MESSAGE_SELECT,
      });
      await tx.conversation.update({ where: { id: own.id }, data: { lastMessageAt: now } });
      return { state: 'new', chat: own, turnId, userMessage: toMessageView(message), ...(input.page ? { page: input.page } : {}) };
    });
  }

  /**
   * Saves the reply to a turn and how it ended. A chat deleted while its question was being answered keeps nothing:
   * the reply is dropped and a draft the turn made is cancelled. Returns null then, and also when `onlyIfPending` is set and
   * the turn had ended already: its first answer stands.
   */
  async finishTurn(user: RequestUser, input: TurnEnding): Promise<ChatMessageView | null> {
    const end = await this.endTurn(input);
    if (end.kind === 'saved') return end.reply;
    if (end.kind === 'no_chat') await this.softDelete(user, input.chatId).catch(() => undefined);
    return null;
  }

  /**
   * Ends a question that nobody is answering any more, so that it can be asked again. False, and nothing is written, when it has
   * ended already or its chat is gone.
   */
  async endUnanswered(input: { chatId: string; turnId: string; text: string }): Promise<boolean> {
    return (await this.endTurn({ ...input, outcome: AssistantOutcome.FAILED, onlyIfPending: true })).kind === 'saved';
  }

  private async endTurn(input: TurnEnding): Promise<{ kind: 'saved'; reply: ChatMessageView } | { kind: 'no_chat' } | { kind: 'ended_before' }> {
    return this.prisma.$transaction(async (tx) => {
      const chat = await tx.conversation.findUnique({ where: { id: input.chatId }, select: { deletedAt: true } });
      if (!chat || chat.deletedAt) return { kind: 'no_chat' };
      // First the question, then the reply: of two that end a turn at once, the second waits here and finds it ended.
      const question = await tx.message.updateMany({
        where: { conversationId: input.chatId, turnId: input.turnId, direction: MessageDirection.IN, ...(input.onlyIfPending ? { outcome: AssistantOutcome.PENDING } : {}) },
        data: { outcome: input.outcome },
      });
      if (input.onlyIfPending && question.count === 0) return { kind: 'ended_before' };
      const now = new Date();
      const reply = await tx.message.create({
        data: {
          conversationId: input.chatId,
          direction: MessageDirection.OUT,
          type: 'text',
          body: input.text,
          status: ChatMessageStatus.SENT,
          kind: AssistantMessageKind.TEXT,
          outcome: input.outcome,
          turnId: input.turnId,
          createdAt: now,
          ...(input.payload !== undefined ? { payload: input.payload } : {}),
        },
        select: MESSAGE_SELECT,
      });
      await tx.conversation.update({ where: { id: input.chatId }, data: { lastMessageAt: now } });
      return { kind: 'saved', reply: { ...toMessageView(reply), ...(isInstant(input.payload) ? { instant: true } : {}) } };
    });
  }

  /** A reply already saved for a turn, changed in place (an attached file's check finishing). */
  async updateReply(chatId: string, turnId: string, text: string): Promise<void> {
    await this.prisma.message.updateMany({
      where: { conversationId: chatId, turnId, direction: MessageDirection.OUT },
      data: { body: text },
    });
  }

  /** The turn of a chat whose reply is about this import (an attached spreadsheet still being checked). */
  async turnForImport(chatId: string, importId: string): Promise<string | null> {
    const row = await this.prisma.message.findFirst({
      where: { conversationId: chatId, direction: MessageDirection.OUT, payload: { path: ['importId'], equals: importId } },
      orderBy: { createdAt: 'desc' },
      select: { turnId: true },
    });
    return row?.turnId ?? null;
  }

  /**
   * What became of a draft the user approved or cancelled, in the chat that made it, when that is one of their saved
   * chats (the phone app's conversation has no saved history). `record`, what an approval made, is kept with the line.
   */
  async recordDecision(conversationId: string, text: string, record?: TaskRecord): Promise<ChatMessageView | null> {
    const chat = await this.prisma.conversation.findFirst({
      where: { id: conversationId, deletedAt: null, title: { not: null } },
      select: { id: true },
    });
    if (!chat) return null;
    const now = new Date();
    const [row] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId: chat.id,
          direction: MessageDirection.OUT,
          type: 'text',
          body: text,
          status: ChatMessageStatus.SENT,
          kind: AssistantMessageKind.DECISION,
          outcome: AssistantOutcome.COMPLETE,
          createdAt: now,
          ...(record ? { payload: { record } as Prisma.InputJsonValue } : {}),
        },
        select: MESSAGE_SELECT,
      }),
      this.prisma.conversation.update({ where: { id: chat.id }, data: { lastMessageAt: now } }),
    ]);
    return toMessageView(row);
  }
}
