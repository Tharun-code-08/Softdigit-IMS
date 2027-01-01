import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { pageNote } from './page-context';
import { AssistantMessageKind, AssistantOutcome } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, REPLIES, type InAppReply, type InAppStream } from '../ai/ai-orchestrator.service';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';
import { AssistantGuardService, GUARD_COOLDOWN_REPLY, GUARD_REFUSAL, detectInjection, normalizeUserText } from './assistant-guard';
import { AssistantChatsService, type BegunTurn, type ChatMessageView } from './assistant-chats.service';
import { InAppDraftsService, appSummary, replacedNote, type DraftCard, type ReplacedDraft, type WaitingDraftRef } from './in-app-drafts.service';
import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import { UserAllowanceService, type AllowanceView } from '../ai/usage/user-allowance.service';

export type TurnStatus = InAppReply['status'];

/** One answered (or refused) question of a saved chat. */
export type ChatTurnReply = {
  status: TurnStatus;
  chat: { id: string; title: string };
  turnId: string;
  userMessage: ChatMessageView | null;
  /** The reply as saved; null when the chat was deleted while it was being answered. */
  message: ChatMessageView | null;
  draft: DraftCard | null;
  /** The waiting draft this question's new draft dropped, if it did. */
  replacedDraft?: ReplacedDraft;
  /** The person's monthly AI allowance after this question. */
  usage: AllowanceView;
};

export type ChatTurnInput = {
  chatId?: string;
  /** The app's id for this question (a UUID), so a retry never asks twice. */
  clientKey: string;
  message: string;
  /** The route the person is on, for "this" and "these" (see page-context.ts). */
  page?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How a turn's result is kept: only real answers become history the model sees again. */
export function outcomeOf(status: TurnStatus): AssistantOutcome {
  switch (status) {
    case 'ok':
      return AssistantOutcome.COMPLETE;
    case 'blocked':
      return AssistantOutcome.BLOCKED;
    case 'stopped':
      return AssistantOutcome.STOPPED;
    default:
      return AssistantOutcome.FAILED;
  }
}

function statusOf(outcome: ChatMessageView['outcome'] | undefined): TurnStatus {
  if (outcome === 'complete') return 'ok';
  if (outcome === 'blocked') return 'blocked';
  if (outcome === 'stopped') return 'stopped';
  return 'failure';
}

/** The reply as the chat keeps it: in the phone app it also says that an earlier draft was dropped. */
export function savedReply(reply: string, replaced: ReplacedDraft | null): string {
  return replaced && isPhoneAppRequest() ? [reply, replacedNote(replaced)].filter(Boolean).join('\n\n') : reply;
}

/** A question saved and ready to answer (or already answered, for a retry of a finished one). */
export type BegunChatTurn = { turn: Exclude<BegunTurn, { state: 'in_progress' }>; chat: { id: string; title: string }; text: string; page?: string };

/**
 * Runs one question of a saved chat (Assistant v2): saves the question under its key, screens it, asks the model with
 * the chat's own history from the database, and saves the reply with how the turn ended. A retry with the same key
 * returns the saved reply, waits for one still being written (409), or asks again after a failure.
 */
@Injectable()
export class AssistantTurnService {
  private readonly logger = new Logger(AssistantTurnService.name);

  constructor(
    private readonly chats: AssistantChatsService,
    private readonly orchestrator: AiOrchestratorService,
    private readonly guard: AssistantGuardService,
    private readonly drafts: InAppDraftsService,
    private readonly allowance: UserAllowanceService,
  ) {}

  async ask(user: RequestUser, input: ChatTurnInput): Promise<ChatTurnReply> {
    return this.complete(user, await this.begin(user, input));
  }

  /**
   * Checks and saves the question (400 for a bad one, 409 while the same key is still being answered). Separate from
   * `complete` so a streamed reply can fail with a normal HTTP error before its stream starts.
   */
  async begin(user: RequestUser, input: ChatTurnInput): Promise<BegunChatTurn> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!UUID.test(input.clientKey)) throw new BadRequestException({ code: 'CLIENT_KEY_REQUIRED', message: 'Send a clientKey (a UUID) with each question.' });
    const text = normalizeUserText(input.message);
    if (!text) throw new BadRequestException({ code: 'MESSAGE_REQUIRED', message: 'Ask a question to get an answer.' });

    const turn = await this.chats.beginTurn(user, { chatId: input.chatId, clientKey: input.clientKey, text });
    const chat = { id: turn.chat.id, title: turn.chat.title };
    if (turn.state === 'in_progress') {
      throw new ConflictException({ code: 'TURN_IN_PROGRESS', message: 'That question is still being answered.', chatId: chat.id });
    }
    return { turn, chat, text, ...(input.page ? { page: input.page } : {}) };
  }

  /** Answers a begun question (streaming its progress when `stream` is given) and saves the reply with how it ended. */
  async complete(user: RequestUser, begun: BegunChatTurn, stream?: InAppStream): Promise<ChatTurnReply> {
    const { turn, chat, text, page } = begun;
    if (turn.state === 'done') {
      return {
        status: statusOf(turn.reply?.outcome),
        chat,
        turnId: turn.turnId,
        userMessage: turn.userMessage,
        message: turn.reply,
        draft: await this.drafts.pending(user, chat.id),
        usage: await this.allowance.view(user.id),
      };
    }

    const before = await this.waitingDraft(user);
    const result = await this.answer(user, chat.id, turn.turnId, text, new Date(turn.userMessage.createdAt), [], text, stream, undefined, page);
    const replaced = await this.replacedDraft(before);
    const message = await this.chats.finishTurn(user, { chatId: chat.id, turnId: turn.turnId, text: savedReply(result.reply, replaced), outcome: outcomeOf(result.status), ...(result.instant ? { payload: { instant: true, ...(result.cacheEntryId ? { cacheEntryId: result.cacheEntryId } : {}) } } : {}) });
    return {
      status: result.status,
      chat,
      turnId: turn.turnId,
      userMessage: { ...turn.userMessage, outcome: outcomeOf(result.status).toLowerCase() as ChatMessageView['outcome'] },
      message,
      draft: message ? await this.drafts.pending(user, chat.id) : null,
      ...(replaced ? { replacedDraft: replaced } : {}),
      usage: await this.allowance.view(user.id),
    };
  }

  /**
   * A photo or PDF attached in a saved chat: kept as the user's turn (by name, never the file), read by the model with
   * the chat's history, and answered in the chat.
   */
  async askAboutDocument(
    user: RequestUser,
    input: { chatId?: string; clientKey: string; note: string; fileName: string; attachments: AiAttachment[]; prompt: string },
  ): Promise<ChatTurnReply> {
    const shown = input.note || `Attached ${input.fileName}`;
    const turn = await this.chats.beginTurn(user, {
      chatId: input.chatId,
      clientKey: input.clientKey,
      text: shown,
      kind: AssistantMessageKind.ATTACHMENT,
      title: input.note || input.fileName,
    });
    const chat = { id: turn.chat.id, title: turn.chat.title };
    if (turn.state === 'in_progress') {
      throw new ConflictException({ code: 'TURN_IN_PROGRESS', message: 'That file is still being read.', chatId: chat.id });
    }
    if (turn.state === 'done') {
      return { status: statusOf(turn.reply?.outcome), chat, turnId: turn.turnId, userMessage: turn.userMessage, message: turn.reply, draft: await this.drafts.pending(user, chat.id), usage: await this.allowance.view(user.id) };
    }
    const before = await this.waitingDraft(user);
    const result = await this.answer(user, chat.id, turn.turnId, input.prompt, new Date(turn.userMessage.createdAt), input.attachments, input.note, undefined, input.note);
    const replaced = await this.replacedDraft(before);
    const message = await this.chats.finishTurn(user, {
      chatId: chat.id,
      turnId: turn.turnId,
      text: savedReply(result.reply, replaced),
      outcome: outcomeOf(result.status),
      // What was read stays with the reply, so later turns of the chat know what the photo said.
      ...(result.readings?.length ? { payload: { readings: result.readings } } : result.instant ? { payload: { instant: true, ...(result.cacheEntryId ? { cacheEntryId: result.cacheEntryId } : {}) } } : {}),
    });
    return { status: result.status, chat, turnId: turn.turnId, userMessage: turn.userMessage, message, draft: message ? await this.drafts.pending(user, chat.id) : null, ...(replaced ? { replacedDraft: replaced } : {}), usage: await this.allowance.view(user.id) };
  }

  /** The draft waiting before a question is answered. Not knowing it must not stop the answer. */
  private async waitingDraft(user: RequestUser): Promise<WaitingDraftRef | null> {
    try {
      return await this.drafts.waiting(user);
    } catch {
      return null;
    }
  }

  private async replacedDraft(before: WaitingDraftRef | null): Promise<ReplacedDraft | null> {
    if (!before) return null;
    try {
      return await this.drafts.replacedSince(before);
    } catch {
      return null;
    }
  }

  /** Screens the question, then asks the model with the chat's saved history. Never throws for a model failure. */
  private async answer(
    user: RequestUser,
    chatId: string,
    turnId: string,
    text: string,
    askedAt: Date,
    attachments: AiAttachment[] = [],
    screened: string = text,
    stream?: InAppStream,
    caption?: string,
    page?: string,
  ): Promise<InAppReply> {
    const companyId = user.companyId!;
    if (await this.guard.inCooldown(user.id)) return { status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = screened ? detectInjection(screened) : null;
    if (rule) {
      const paused = await this.guard.strike(user.id, companyId, rule);
      return { status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }
    try {
      const history = await this.chats.history(chatId, askedAt);
      // The draft waiting on the card: the model needs what is in it to change it ("make it 80"), as on WhatsApp.
      let waiting: DraftCard | null = null;
      try {
        waiting = await this.drafts.pending(user, chatId);
      } catch {
        // Not knowing the waiting draft must not stop the answer.
      }
      const pendingDraft = waiting?.status === 'WAITING_APPROVAL' && !waiting.list ? { taskNumber: waiting.taskNumber, summary: appSummary(waiting.summary) } : null;
      const result = await this.orchestrator.respondInApp(user, history, text, chatId, attachments, { turnId, ...(pendingDraft ? { pendingDraft } : {}), ...(stream ? { stream } : {}), ...(caption !== undefined ? { caption } : {}), ...(pageNote(page) ? { pageNote: pageNote(page)! } : {}) });
      if (result.status === 'blocked') await this.guard.strike(user.id, companyId, 'model-declined');
      return result;
    } catch (err) {
      // The question stays saved as failed, so "Try again" asks it once more under the same key.
      this.logger.error(`Assistant turn failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'failure', reply: REPLIES.failure };
    }
  }
}
