import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { pageNote, pageToKeep, recordOnPage } from './page-context';
import { AssistantMessageKind, AssistantOutcome, type Prisma } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, REPLIES, type FailureReason, type InAppReply, type InAppStream } from '../ai/ai-orchestrator.service';
import type { AiAttachment } from '../ai/provider/ai-provider.interface';
import { AssistantGuardService, GUARD_COOLDOWN_REPLY, GUARD_REFUSAL, detectInjection, normalizeUserText } from './assistant-guard';
import { AssistantChatsService, type BegunTurn, type ChatMessageView } from './assistant-chats.service';
import { InAppDraftsService, appSummary, replacedNote, type DraftCard, type ReplacedDraft, type WaitingDraftRef } from './in-app-drafts.service';
import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import { UserAllowanceService, type AllowanceView } from '../ai/usage/user-allowance.service';
import { ReadingProgressService } from '../reading/reading-progress.service';
import { TurnStopService } from './turn-stop.service';

export type TurnStatus = InAppReply['status'];

/** One answered (or refused) question of a saved chat. */
export type ChatTurnReply = {
  status: TurnStatus;
  /** With `failure` only: `busy` is an earlier question still being answered, and this one can be asked again in a moment. */
  reason?: FailureReason;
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

/** A photo or PDF attached in a saved chat. */
export type DocumentInput = { chatId?: string; clientKey: string; note: string; fileName: string; attachments: AiAttachment[]; prompt: string; page?: string };

/** What of it an answer is made from, once its message is saved. */
export type DocumentToAnswer = Pick<DocumentInput, 'note' | 'attachments' | 'prompt'>;

/** A paper's answer, and whether the paper itself was read: an answer can also say that it was too long, or that there is no allowance left. */
export type PaperReply = ChatTurnReply & { paperRead?: true };

/** How a job of the queue reads a paper. `mayWait`: it may still wait for another question of the person, and waiting is no try. */
export type QueuedRun = { lastTry: boolean; mayWait?: boolean };

/** Nothing was saved: the question still waits, and its job tries again. */
export class NotAnsweredYet extends Error {
  constructor(readonly reason: FailureReason) {
    super(`The paper was not answered: ${reason}`);
    this.name = 'NotAnsweredYet';
  }
}

/** All that a stopped turn says when nothing had been written, but a draft had been made. */
export const STOPPED_WITH_DRAFT = 'Stopped. The draft it had already made is below.';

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
export type BegunChatTurn = { turn: ReadyTurn; chat: { id: string; title: string }; text: string };
/** A turn that nobody is answering. */
export type ReadyTurn = Exclude<BegunTurn, { state: 'in_progress' }>;
type EndedTurn = Extract<BegunTurn, { state: 'done' }>;

/** What is kept beside a reply: what was read in its photos, the records it names, and that no model was asked. */
function payloadOf({ readings, records, instant, cacheEntryId }: InAppReply): Prisma.InputJsonValue | undefined {
  const payload = {
    // So that later turns of the chat know what the photo said.
    ...(readings?.length ? { readings } : {}),
    ...(records?.length ? { records } : {}),
    ...(instant ? { instant: true, ...(cacheEntryId ? { cacheEntryId } : {}) } : {}),
  };
  return Object.keys(payload).length ? payload : undefined;
}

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
    private readonly progress: ReadingProgressService,
    private readonly stops: TurnStopService,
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

    const turn = await this.chats.beginTurn(user, { chatId: input.chatId, clientKey: input.clientKey, text, page: pageToKeep(input.page) });
    const chat = { id: turn.chat.id, title: turn.chat.title };
    if (turn.state === 'in_progress') {
      throw new ConflictException({ code: 'TURN_IN_PROGRESS', message: 'That question is still being answered.', chatId: chat.id });
    }
    return { turn, chat, text };
  }

  /**
   * Answers a begun question and saves the reply with how it ended. With `stream` its progress is streamed; without, the reply is
   * given whole and the step is noted beside the turn. Either way the person can stop it (turn-stop.service.ts).
   */
  async complete(user: RequestUser, begun: BegunChatTurn, stream?: InAppStream): Promise<ChatTurnReply> {
    const { turn, chat, text } = begun;
    if (turn.state === 'done') return this.endedBefore(user, turn);

    const running = this.stops.begin(turn.turnId, { mayStop: true });
    try {
      const before = await this.waitingDraft(user);
      // A streamed reply is stopped by closing its connection too.
      const progress = stream ? { ...stream, signal: AbortSignal.any([stream.signal, running.signal]) } : this.noted(turn.turnId, 'question', running.signal);
      const result = await this.answer(user, chat.id, turn.turnId, text, new Date(turn.userMessage.createdAt), [], text, progress, undefined, turn.page);
      const replaced = await this.replacedDraft(before);
      const said = !stream && result.status === 'stopped' && result.drafted ? STOPPED_WITH_DRAFT : result.reply;
      const message = await this.chats.finishTurn(user, { chatId: chat.id, turnId: turn.turnId, text: savedReply(said, replaced), outcome: outcomeOf(result.status), payload: payloadOf(result) });
      return {
        status: result.status,
        ...(result.reason ? { reason: result.reason } : {}),
        chat,
        turnId: turn.turnId,
        userMessage: { ...turn.userMessage, outcome: outcomeOf(result.status).toLowerCase() as ChatMessageView['outcome'] },
        message,
        draft: message ? await this.drafts.pending(user, chat.id) : null,
        ...(replaced ? { replacedDraft: replaced } : {}),
        usage: await this.allowance.view(user.id),
      };
    } finally {
      running.done();
    }
  }

  /**
   * A photo or PDF attached in a saved chat: kept as the user's turn (by name, never the file), read by the model with
   * the chat's history, and answered in the chat.
   */
  async askAboutDocument(user: RequestUser, input: DocumentInput): Promise<ChatTurnReply> {
    const turn = await this.beginDocument(user, input);
    if (turn.state === 'in_progress') {
      throw new ConflictException({ code: 'TURN_IN_PROGRESS', message: 'That file is still being read.', chatId: turn.chat.id });
    }
    return this.completeDocument(user, turn, input);
  }

  /** Saves the message of a paper under its key, or finds where it stands. */
  beginDocument(user: RequestUser, input: DocumentInput): Promise<BegunTurn> {
    return this.chats.beginTurn(user, {
      chatId: input.chatId,
      clientKey: input.clientKey,
      text: input.note || `Attached ${input.fileName}`,
      kind: AssistantMessageKind.ATTACHMENT,
      title: input.note || input.fileName,
      page: pageToKeep(input.page),
    });
  }

  /**
   * Reads the paper of a begun turn and saves the answer. `queued`: a job of the queue does it, which has more than one try. A
   * failure that may mend is then thrown as NotAnsweredYet while a try is left, and one that only says that another question of the
   * person is open also at the last try, while the job may wait; a photo that could not be read is paid for, and is never read a
   * second time by itself. And an answer is written only while the turn still waits for one.
   */
  async completeDocument(user: RequestUser, turn: ReadyTurn, paper: DocumentToAnswer, queued?: QueuedRun): Promise<PaperReply> {
    if (turn.state === 'done') return this.endedBefore(user, turn);
    const chat = { id: turn.chat.id, title: turn.chat.title };
    const running = this.stops.begin(turn.turnId, { mayStop: false });
    try {
      const before = await this.waitingDraft(user);
      const progress = this.noted(turn.turnId, 'photo', running.signal);
      const result = await this.answer(user, chat.id, turn.turnId, paper.prompt, new Date(turn.userMessage.createdAt), paper.attachments, paper.note, progress, paper.note, turn.page);
      const triesAgain = queued && (!queued.lastTry || (result.reason === 'busy' && queued.mayWait));
      if (triesAgain && result.status === 'failure' && result.reason !== 'unreadable') throw new NotAnsweredYet(result.reason ?? 'unavailable');
      const replaced = await this.replacedDraft(before, queued ? turn.turnId : undefined);
      const message = await this.chats.finishTurn(user, {
        chatId: chat.id,
        turnId: turn.turnId,
        text: savedReply(result.reply, replaced),
        outcome: outcomeOf(result.status),
        payload: payloadOf(result),
        ...(queued ? { onlyIfPending: true } : {}),
      });
      return {
        status: result.status,
        ...(result.reason ? { reason: result.reason } : {}),
        chat,
        turnId: turn.turnId,
        userMessage: turn.userMessage,
        message,
        draft: message ? await this.drafts.pending(user, chat.id) : null,
        ...(replaced ? { replacedDraft: replaced } : {}),
        usage: await this.allowance.view(user.id),
        ...(result.status !== 'failure' && result.readings?.length ? { paperRead: true as const } : {}),
      };
    } finally {
      running.done();
    }
  }

  /** What is given for a key whose turn has ended: the saved reply, and the draft waiting in its chat now. */
  private async endedBefore(user: RequestUser, turn: EndedTurn): Promise<ChatTurnReply> {
    const chat = { id: turn.chat.id, title: turn.chat.title };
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

  /** The progress of a reply that is given whole: only the step, noted beside the turn for an app that asks for it. */
  private noted(turnId: string, about: 'question' | 'photo', signal: AbortSignal): InAppStream {
    // One after the other, so that the last step is the one that stays.
    let last: Promise<void> = about === 'question' ? this.progress.set(turnId, { step: 'working' }) : Promise.resolve();
    return {
      onStatus: (label) => {
        last = last.then(() => this.progress.label(turnId, label, about));
      },
      onReset: () => undefined,
      signal,
      progressive: false,
    };
  }

  /** The draft waiting before a question is answered. Not knowing it must not stop the answer. */
  private async waitingDraft(user: RequestUser): Promise<WaitingDraftRef | null> {
    try {
      return await this.drafts.waiting(user);
    } catch {
      return null;
    }
  }

  private async replacedDraft(before: WaitingDraftRef | null, turnId?: string): Promise<ReplacedDraft | null> {
    if (!before) return null;
    try {
      return await this.drafts.replacedSince(before, turnId);
    } catch {
      return null;
    }
  }

  /** Where the question was asked, for the model, and whether that is the page of one record. */
  private placeOf(page: string | undefined): { pageNote?: string; aboutRecord?: true } {
    const note = pageNote(page);
    return note ? { pageNote: note, ...(recordOnPage(page) ? { aboutRecord: true as const } : {}) } : {};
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
      const result = await this.orchestrator.respondInApp(user, history, text, chatId, attachments, { turnId, resumes: true, ...(pendingDraft ? { pendingDraft } : {}), ...(stream ? { stream } : {}), ...(caption !== undefined ? { caption } : {}), ...this.placeOf(page) });
      if (result.status === 'blocked') await this.guard.strike(user.id, companyId, 'model-declined');
      return result;
    } catch (err) {
      // The question stays saved as failed, so "Try again" asks it once more under the same key.
      this.logger.error(`Assistant turn failed for company ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      return { status: 'failure', reply: REPLIES.failure, reason: 'unavailable' };
    }
  }
}
