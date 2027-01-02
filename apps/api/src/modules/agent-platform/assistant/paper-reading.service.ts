import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AgentTaskStatus, RoleName } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { isCompanySuspended } from '@/common/auth/company-suspension';
import { resolveRequestUser } from '@/common/auth/membership-resolver';
import { RequestContextStore } from '@/common/context/request-context';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { isNight, nextAt, NIGHT_ENDS } from '@/common/utils/night';
import { companyTimeZone } from '@/common/utils/tenant-today';
import { withWorkingShop } from '@/modules/auth/strategies/jwt.strategy';
import { SubscriptionService } from '@/modules/billing/subscription.service';
import { PrismaService } from '@/prisma/prisma.service';
import { UserAllowanceService } from '../ai/usage/user-allowance.service';
import { READING_QUEUE } from '../conversation/whatsapp-photos.service';
import { notExpired } from '../tasks/agent-task.service';
import { AssistantChatsService, type BegunTurn } from './assistant-chats.service';
import { AssistantNoticesService } from './assistant-notices.service';
import { AssistantTurnService, NotAnsweredYet, type ChatTurnReply, type DocumentInput, type PaperReply, type ReadyTurn } from './assistant-turn.service';
import { READ_DOCUMENT } from './attachment-inspection';
import type { KeptPaper } from './kept-paper';
import { KeptPapersService } from './kept-papers.service';
import { PaperPagesService } from './paper-pages.service';
import { TurnStopService } from './turn-stop.service';

/** The jobs of the reading queue about a paper of the app. Every other job on it is a photo sent on WhatsApp. */
export const PAPER_JOB = 'paper';
export const PAPER_CLEAN_JOB = 'paper-clean';
export const DRAFT_REMINDER_JOB = 'draft-reminder';

/**
 * Every job names the message of its paper: an earlier build of this server takes each job for one about a WhatsApp photo, finds
 * none at that message, and does nothing.
 */
type AboutPaper = { messageId: string; companyId: string };
export type PaperCleanJob = AboutPaper & { keys: string[] };
export type PaperJob = PaperCleanJob & { attempt: string; /** When it was first put off because the person had another question open. */ waitingSince?: number };
export type DraftReminderJob = AboutPaper & { taskId: string; userId: string };
export type PaperQueueJob = PaperJob | PaperCleanJob | DraftReminderJob;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A paper still waiting after this long with no job and nobody at it was left by a server that stopped. */
const LEFT_BEHIND_MS = MINUTE;
/** A job that is put off is looked at again after this. */
export const LOOK_AGAIN_MS = 5_000;
/** Longer than the hold of a question that died with its server, which is open for ten minutes. */
const LONGEST_WAIT_MS = 11 * MINUTE;
const CLEAN_AFTER_MS = 24 * HOUR;
const REMIND_AFTER_MS = 2 * HOUR;

/** What the chat says when nobody could read the paper. */
export const PAPER_NOT_READ = 'I could not read your paper just now. Please try again in a few minutes.';

const paperNotTaken = () => new ServiceUnavailableException({ code: 'PAPER_NOT_TAKEN', message: 'Your paper could not be taken just now. Try again.' });
const jobIdOf = (attempt: string) => `paper-${attempt}`;
const reasonOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** Whether a paper, or a photo sent on WhatsApp, may go on waiting for another question of its person. */
export const mayWait = ({ waitingSince }: { waitingSince?: number }, now: Date): boolean => waitingSince === undefined || now.getTime() - waitingSince < LONGEST_WAIT_MS;

/** What is answered to a paper: that it waits to be read, or its whole answer when there is one. */
export type SentPaper = { pending: true; chat: { id: string; title: string }; turnId: string; userMessage: BegunTurn['userMessage'] } | { pending: false; reply: ChatTurnReply };

const stillPending = ({ chat, turnId, userMessage }: BegunTurn): SentPaper => ({ pending: true, chat: { id: chat.id, title: chat.title }, turnId, userMessage });

/**
 * Papers that are read while the person does something else. The upload is answered at once; the pages wait in storage for a job of
 * the reading queue, which reads them as the person who sent them and tells that person when it is done.
 *
 * A paper is read and paid for once. Its message keeps the number of the try that may read it (kept-paper.ts), each try has one job,
 * and a job of another try finds nothing to do. When the server stops in the middle, the queue gives the same job out again: a
 * reading that was made by then is taken, not made a second time.
 */
@Injectable()
export class PaperReadingService {
  private readonly logger = new Logger(PaperReadingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly turns: AssistantTurnService,
    private readonly chats: AssistantChatsService,
    private readonly papers: KeptPapersService,
    private readonly pages: PaperPagesService,
    private readonly notices: AssistantNoticesService,
    private readonly allowance: UserAllowanceService,
    private readonly stops: TurnStopService,
    private readonly subscriptions: SubscriptionService,
    @InjectQueue(READING_QUEUE) private readonly queue: Queue<PaperQueueJob>,
  ) {}

  /**
   * Takes a paper and answers that it waits. The same key again finds the same turn: waiting, or already answered. A turn that was
   * left behind between two steps is taken up again with the pages that come with this request.
   */
  async send(user: RequestUser, input: DocumentInput): Promise<SentPaper> {
    const turn = await this.turns.beginDocument(user, input);
    if (turn.state === 'done') return { pending: false, reply: await this.turns.completeDocument(user, turn, input) };
    if (turn.state === 'in_progress' && !(await this.wasLeftBehind(turn))) return stillPending(turn);

    const companyId = user.companyId!;
    const attempt = randomUUID();
    const keys = this.pages.keysFor(companyId, attempt, input.attachments);
    const paper: KeptPaper = { attempt, keys, names: input.attachments.map(({ name }) => name), note: input.note, shopId: user.shopId, client: RequestContextStore.get()?.client ?? null };
    const job: PaperCleanJob = { messageId: turn.userMessage.id, companyId, keys };
    let stored: boolean;
    // While the pages are stored there is no job yet: a resend that comes now finds that somebody is at it.
    const running = this.stops.begin(turn.turnId, { mayStop: false });
    try {
      const before = turn.state === 'in_progress' ? (turn.paper?.attempt ?? null) : null;
      if (!(await this.papers.claim(job.messageId, before, paper))) return stillPending(turn);
      stored = await this.keepPages(job, input);
    } finally {
      running.done();
    }
    if (!stored) return this.readNow(user, turn, input);
    try {
      await this.queue.add(PAPER_JOB, { ...job, attempt }, { jobId: jobIdOf(attempt), attempts: 2, backoff: { type: 'fixed', delay: 20_000 }, removeOnComplete: 200, removeOnFail: 500 });
    } catch (err) {
      this.logger.error(`Could not queue a paper: ${reasonOf(err)}`);
      await this.chats.endUnanswered({ chatId: turn.chat.id, turnId: turn.turnId, text: PAPER_NOT_READ });
      await this.pages.remove(keys);
      throw paperNotTaken();
    }
    return stillPending(turn);
  }

  /** Stores the pages for the job. Whoever clears up is told first: nobody could find pages that a stop in the middle left. */
  private async keepPages(job: PaperCleanJob, { attachments }: DocumentInput): Promise<boolean> {
    try {
      await this.queue.add(PAPER_CLEAN_JOB, job, { jobId: `clean-${randomUUID()}`, delay: CLEAN_AFTER_MS, attempts: 3, backoff: { type: 'fixed', delay: HOUR }, removeOnComplete: true, removeOnFail: 500 });
      await this.pages.keep(job.companyId, job.keys, attachments);
      return true;
    } catch (err) {
      this.logger.warn(`Could not store the pages of a paper, so it is read at once: ${reasonOf(err)}`);
      await this.pages.remove(job.keys);
      return false;
    }
  }

  /** Without a place for the pages the request reads them itself, as it does for an app that waits for the answer. */
  private async readNow(user: RequestUser, turn: BegunTurn, input: DocumentInput): Promise<SentPaper> {
    const { chat, turnId, userMessage } = turn;
    const page = 'page' in turn ? turn.page : undefined;
    const ready: ReadyTurn = { state: 'retry', chat, turnId, userMessage, ...(page ? { page } : {}) };
    const reply = await this.turns.completeDocument(user, ready, input, { lastTry: true });
    await this.tell(user.id, { messageId: userMessage.id, companyId: user.companyId! }, reply);
    return { pending: false, reply };
  }

  private async wasLeftBehind(turn: Extract<BegunTurn, { state: 'in_progress' }>): Promise<boolean> {
    const since = Date.parse(turn.userMessage.askedAt ?? turn.userMessage.createdAt);
    if (Date.now() - since < LEFT_BEHIND_MS || this.stops.isRunning(turn.turnId)) return false;
    return !turn.paper || !(await this.isQueued(turn.paper.attempt));
  }

  /** Whether the queue still has the job of a try: waiting, put off, or running. */
  async isQueued(attempt: string): Promise<boolean> {
    const state = await (await this.queue.getJob(jobIdOf(attempt)))?.getState();
    return state !== undefined && state !== 'completed' && state !== 'failed' && state !== 'unknown';
  }

  /**
   * Until when a job has to wait, or null when it may run now. A paper waits while another question of its person is answered, and a
   * reminder waits for the morning. Asked before a run is counted, since waiting is not a try. Call it with system access.
   */
  async waitUntil(job: Job<PaperQueueJob>, now = new Date()): Promise<Date | null> {
    if (job.name === DRAFT_REMINDER_JOB) {
      const timeZone = await companyTimeZone(this.prisma, job.data.companyId);
      return isNight(now, timeZone) ? nextAt(NIGHT_ENDS, now, timeZone) : null;
    }
    if (job.name !== PAPER_JOB) return null;
    const data = job.data as PaperJob;
    if (!mayWait(data, now)) return null;
    const waiting = await this.papers.find(data.messageId, data.attempt);
    if (!waiting) return null;
    const { turn, userId } = waiting;
    // The queue gives a job out again when it lost sight of a run that still goes on here: one paper is not read by two. And its own
    // hold does not count: a run that stopped in the middle left it open.
    if (!this.stops.isRunning(turn.turnId) && !(await this.allowance.turnInProgress(userId, { exceptTurn: turn.turnId }))) return null;
    return this.lookAgain(job as Job<PaperJob>, now);
  }

  /** Notes since when a paper waits for another question, and says when to look again. Its clock starts again, or the apps would take it for dead. */
  private async lookAgain(job: Job<PaperJob>, now: Date): Promise<Date> {
    const { data } = job;
    await this.papers.restartClock(data.messageId, data.attempt);
    await job.updateData({ ...data, waitingSince: data.waitingSince ?? now.getTime() });
    return new Date(now.getTime() + LOOK_AGAIN_MS);
  }

  /**
   * Reads one paper, as the company it belongs to. Throws for what another try may mend; the last try writes an answer. Gives the
   * time to run again when another question of the person got in first: several papers can start at once, and one of them waits.
   */
  async read(job: Job<PaperJob>, now = new Date()): Promise<Date | null> {
    const { messageId, companyId, attempt, keys } = job.data;
    const waiting = await this.papers.find(messageId, attempt);
    // Answered, deleted or taken over meanwhile: nothing to do but to clear up.
    if (waiting && (await this.papers.restartClock(messageId, attempt))) {
      const { turn, paper, userId } = waiting;
      const user = await this.personOf(userId, companyId, paper.shopId);
      if (user) {
        const attachments = await this.pages.read(keys, paper.names);
        const lastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        // The answer is put as for the app that sent the paper.
        const sentFrom = { requestId: RequestContextStore.getRequestId() ?? randomUUID(), client: paper.client, userId, shopId: user.shopId };
        const waits = mayWait(job.data, now);
        let reply: PaperReply;
        try {
          reply = await RequestContextStore.run(sentFrom, () =>
            this.turns.completeDocument(user, turn, { note: paper.note, prompt: paper.note || READ_DOCUMENT, attachments }, { lastTry, mayWait: waits }),
          );
        } catch (err) {
          if (waits && err instanceof NotAnsweredYet && err.reason === 'busy') return this.lookAgain(job, now);
          throw err;
        }
        await this.tell(userId, { messageId, companyId }, reply);
      } else {
        await this.chats.endUnanswered({ chatId: turn.chat.id, turnId: turn.turnId, text: PAPER_NOT_READ });
      }
    }
    await this.pages.remove(keys);
    return null;
  }

  /** The job is over without an answer: the question is ended, so that it can be asked again, and the person is told. */
  async giveUp({ messageId, companyId, attempt, keys }: PaperJob): Promise<void> {
    const waiting = await this.papers.find(messageId, attempt);
    if (waiting) {
      const { turn, userId } = waiting;
      const ended = await this.chats.endUnanswered({ chatId: turn.chat.id, turnId: turn.turnId, text: PAPER_NOT_READ });
      if (ended && (await this.personOf(userId, companyId, null))) await this.notices.paperRead({ userId, companyId, chatId: turn.chat.id }, { read: false, draft: null });
    }
    await this.pages.remove(keys);
  }

  /** A day later: what is left of the pages of one try goes. Mostly the job has deleted them long ago. */
  async clean({ keys }: PaperCleanJob): Promise<void> {
    if (!(await this.pages.remove(keys))) throw new Error('Some pages of a paper could not be deleted');
  }

  /** Reminds the person of a draft made from a paper, if it still waits and can still be approved. */
  async remind({ companyId, taskId, userId }: DraftReminderJob): Promise<void> {
    const draft = await this.prisma.agentTask.findFirst({
      where: { id: taskId, companyId, requestedById: userId, status: AgentTaskStatus.WAITING_APPROVAL, ...notExpired(), conversation: { deletedAt: null } },
      select: { type: true, taskNumber: true, createdAt: true, conversationId: true },
    });
    if (!draft || !(await this.personOf(userId, companyId, null))) return;
    await this.notices.draftWaiting({ userId, companyId, chatId: draft.conversationId }, draft);
  }

  /** Says that the paper is done, and sets the reminder for its draft. The answer is saved by then: nothing here may undo that. */
  private async tell(userId: string, about: AboutPaper, { paperRead, message, draft, replacedDraft, chat, turnId }: PaperReply): Promise<void> {
    // No message: the chat was deleted while the paper was read, or the turn had its answer already.
    if (!message) return;
    try {
      const waits = draft?.status === 'WAITING_APPROVAL' ? draft : null;
      // The card of the chat can be an older draft. Only what came of this paper is told.
      const made = waits && (await this.prisma.agentTask.count({ where: { id: waits.id, originTurnId: turnId } })) > 0 ? waits : null;
      await this.notices.paperRead({ userId, companyId: about.companyId, chatId: chat.id }, { read: paperRead === true, draft: made, ...(replacedDraft ? { replaced: replacedDraft } : {}) });
      if (made) {
        const reminder: DraftReminderJob = { ...about, taskId: made.id, userId };
        await this.queue.add(DRAFT_REMINDER_JOB, reminder, { jobId: `remind-${made.id}`, delay: REMIND_AFTER_MS, attempts: 3, backoff: { type: 'fixed', delay: MINUTE }, removeOnComplete: true, removeOnFail: 500 });
      }
    } catch (err) {
      this.logger.warn(`Could not tell a person that their paper is read: ${reasonOf(err)}`);
    }
  }

  /**
   * The person with their rights as they are now, in the shop the paper was sent from while they may still work there. Null when
   * they may not use the assistant of this company any more, or its plan has ended, as its routes would refuse them.
   */
  private async personOf(userId: string, companyId: string, shopId: string | null): Promise<RequestUser | null> {
    const account = await TenantContext.runWithSystemAccess(() => this.prisma.user.findUnique({ where: { id: userId }, include: { role: true } }));
    if (!account?.isActive || account.deletedAt || (await isCompanySuspended(this.prisma, companyId)) || (await this.planHasEnded(companyId))) return null;
    const user = await resolveRequestUser(this.prisma, account, companyId);
    return user && user.role !== RoleName.STAFF ? withWorkingShop(user, shopId) : null;
  }

  /** As SubscriptionWriteGuard asks it for a request. */
  private async planHasEnded(companyId: string): Promise<boolean> {
    return process.env.SUBSCRIPTION_READ_ONLY_ENFORCED !== 'false' && (await this.subscriptions.writeBlockReason(companyId)) !== null;
  }
}
