import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentTaskStatus, ChannelLinkStatus, ChatChannel, ConversationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { assertStepUp } from '@/common/auth/step-up';
import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import { ToolRegistry, asksPhoneConfirm } from '../ai/tools/tool-registry';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { TaskFlowService, TASK_REPLIES } from '../tasks/task-flow.service';
import { recordOfTask, type ReturnedIssue, type TaskRecord } from '../tasks/task-records';
import { DraftEditError, draftView, parseDraftEdits, type ReadingDraft, type DraftView } from '../reading/reading-draft';
import { asShown } from '../reading/draft-units';
import { ReadingDraftService, isReadingDraft } from '../reading/reading-draft.service';
import { DraftFieldRulesService, missingFieldsReply, type FieldValues, type MissingField } from './draft-field-rules.service';

/** A draft as the app shows it: what will happen, and whether it still waits for a decision. */
/** How long a list that stopped partway is still offered for Retry. */
export const STOPPED_DRAFT_VISIBLE_MS = 24 * 60 * 60 * 1000;

export type DraftCard = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Approving needs "confirm it's you" in the phone app (money, and there also what is hard to undo). */
  stepUp: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
  /** It stopped, and whether its last step saved is not known: it is never run again. */
  outcomeUnknown?: true;
  /** A draft made from a photo: its lines for the review table (change a cell, pick another product, remove a line). */
  list?: DraftView;
};

/**
 * `result` is the last step's own answer; `record` is the same for every draft: what to open, and the step that follows.
 * `missingFields`: the draft is still waiting, for values the company requires.
 */
export type DraftDecision = { status: DraftCard['status']; reply: string; result?: unknown; record?: TaskRecord; missingFields?: MissingField[] };

/** The one app draft still waiting for this person, whichever chat holds it; `chatId` is null when no saved chat does. */
export type WaitingDraftRef = { id: string; type: string; taskNumber: number; chatId: string | null };

/** A draft that stopped waiting because a newer one was made. */
export type ReplacedDraft = { taskNumber: number; type: string };

/** The sentence a reply in the phone app ends with when its new draft dropped an earlier one. */
export const replacedNote = (replaced: ReplacedDraft): string => `This replaces draft #${replaced.taskNumber}, which can no longer be approved.`;

/** The draft summary without its WhatsApp reply instructions ("Reply *approve* to …"): the app has buttons. */
export function appSummary(summary: string): string {
  return summary
    .split('\n')
    .filter((line) => !/^\s*reply\s+\*?(approve|yes)\b/i.test(line))
    .join('\n')
    .trim();
}

export const toCard = (task: AgentTaskWithSteps, stepUp = false): DraftCard => ({
  id: task.id,
  taskNumber: task.taskNumber,
  type: task.type,
  summary: appSummary(task.summary),
  stepUp,
  status: task.status as DraftCard['status'],
  createdAt: task.createdAt.toISOString(),
  ...(task.outcomeUnknown ? { outcomeUnknown: true as const } : {}),
  ...(isReadingDraft(task.payload) ? { list: draftView(task.payload) } : {}),
});

/**
 * Drafts made in the assistant panel of the website (and the phone app): the same AgentTask drafts as WhatsApp,
 * approved with a button instead of a reply. Each person has one private in-app conversation per company; a
 * draft can only be seen and decided by the person who asked for it, in their current company, and approving
 * re-checks their permission and runs it exactly once (TaskFlowService.approveAs).
 */
@Injectable()
export class InAppDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: AgentTaskService,
    private readonly flow: TaskFlowService,
    private readonly registry: ToolRegistry,
    private readonly config: ConfigService,
    @Optional() @Inject(ReadingDraftService) private readonly readingDrafts: ReadingDraftService | null = null,
    @Optional() @Inject(DraftFieldRulesService) private readonly fieldRules: DraftFieldRulesService | null = null,
  ) {}

  /** This user's in-app channel link in their current company, made on first use. Every chat of theirs hangs off it. */
  async linkFor(user: RequestUser): Promise<string> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    // The link's "phone number" is a private key for this user and company (links are unique per channel + number).
    const key = `app:${user.id}:${companyId}`;
    const where = { channel_phoneNumber: { channel: ChatChannel.IN_APP, phoneNumber: key } };
    const existing = await this.prisma.userChannelLink.findUnique({ where, select: { id: true } });
    if (existing) return existing.id;
    try {
      const made = await this.prisma.userChannelLink.create({
        data: { userId: user.id, companyId, channel: ChatChannel.IN_APP, phoneNumber: key, status: ChannelLinkStatus.ACTIVE, verifiedAt: new Date() },
        select: { id: true },
      });
      return made.id;
    } catch (error) {
      // Two first messages at the same moment: the other one has made it.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      return (await this.prisma.userChannelLink.findUniqueOrThrow({ where, select: { id: true } })).id;
    }
  }

  /**
   * This user's original in-app conversation in their current company, made on first use: the phone app's assistant
   * (POST /assistant/chat) drafts here. Chats saved in the website's history are separate conversations with a title.
   */
  async conversationFor(user: RequestUser): Promise<string> {
    const linkId = await this.linkFor(user);
    const existing = await this.prisma.conversation.findFirst({
      where: { userChannelLinkId: linkId, status: ConversationStatus.ACTIVE, title: null, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.conversation.create({ data: { companyId: user.companyId!, userChannelLinkId: linkId }, select: { id: true } });
    return created.id;
  }

  /**
   * The draft still waiting for this user's decision in a conversation: a chat the caller has checked is theirs, or by
   * default their original in-app conversation. A person has one waiting draft at a time across all their chats.
   */
  async pending(user: RequestUser, conversationId?: string): Promise<DraftCard | null> {
    const id = conversationId ?? (await this.conversationFor(user));
    const task = await this.tasks.findPending(id);
    if (task) return toCard(task, this.needsStepUp(user, task));
    // A list that stopped partway stays on screen for a day, so the person can carry on (Retry) instead of starting over.
    const stopped = await this.tasks.findStopped(id, new Date(Date.now() - STOPPED_DRAFT_VISIBLE_MS));
    return stopped && isReadingDraft(stopped.payload) ? toCard(stopped, this.needsStepUp(user, stopped)) : null;
  }

  /**
   * Money asks for "confirm it's you" wherever the sign-in can give it; a change that is hard to undo asks for it in
   * the phone app.
   */
  private needsStepUp(user: RequestUser, task: { type: string; payload: unknown }): boolean {
    const tool = this.registry.get(task.type);
    return Boolean(tool?.stepUp) || (Boolean(user.appDeviceId) && asksPhoneConfirm(tool, task.payload));
  }

  async waiting(user: RequestUser): Promise<WaitingDraftRef | null> {
    const task = await this.tasks.findWaitingOnLink(await this.linkFor(user));
    return task ? { id: task.id, type: task.type, taskNumber: task.taskNumber, chatId: task.conversation.title ? task.conversationId : null } : null;
  }

  /**
   * The draft that was waiting before a turn, when a newer one has dropped it since. `turnId`: a draft that an earlier try of the
   * same turn made is not one; the person never saw it.
   */
  async replacedSince(before: WaitingDraftRef, turnId?: string): Promise<ReplacedDraft | null> {
    const dropped = await this.tasks.findSuperseded(before.id, turnId);
    return dropped ? { taskNumber: dropped.taskNumber, type: dropped.type } : null;
  }

  /** The draft that the draft numbered `taskNumber` dropped when it was made, if any. */
  async replacedBy(user: RequestUser, taskNumber: number): Promise<ReplacedDraft | null> {
    const dropped = await this.tasks.findReplacedBy(await this.linkFor(user), taskNumber);
    return dropped ? { taskNumber: dropped.taskNumber, type: dropped.type } : null;
  }

  /**
   * `headers` carry the phone's step-up pass: a draft that moves money needs one from a phone-app session, exactly as
   * the REST route it mirrors (@RequireStepUp), and so does one marked as hard to undo; the website has no device key
   * and is not asked, as on that route. From the phone app the company's field rules are checked before anything runs;
   * `fieldValues` are what the person entered for the fields an earlier approve named as missing.
   */
  async approve(user: RequestUser, taskId: string, headers?: Record<string, unknown>, fieldValues?: FieldValues): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    // An approve sent again (its answer was lost) still says what was made.
    if (task.status !== AgentTaskStatus.WAITING_APPROVAL) return this.decided(user, task, TASK_REPLIES.alreadyDecided(task.taskNumber));
    if (this.needsStepUp(user, task)) assertStepUp(this.config, headers, user);
    const rules = this.fieldRules;
    if (!rules || !isPhoneAppRequest()) return this.decision(user, task, await this.flow.approveAs(user, task));
    let missing: MissingField[] | undefined;
    const outcome = await this.flow.approveAs(user, task, async (current) => {
      const checked = await rules.check(user, current, fieldValues);
      if (!('missing' in checked)) return checked;
      missing = checked.missing;
      return { refused: missingFieldsReply(current.taskNumber, checked.missing) };
    });
    return missing ? { status: 'WAITING_APPROVAL', reply: outcome.reply, missingFields: missing } : this.decision(user, task, outcome);
  }

  /** What became of a draft after it ran (or was refused), read again: its steps now hold what they made. */
  private async decision(user: RequestUser, task: AgentTaskWithSteps, outcome: { ok: boolean; reply: string; result?: unknown }): Promise<DraftDecision> {
    const after = await this.prisma.agentTask.findUnique({ where: { id: task.id }, include: { steps: { orderBy: { order: 'asc' } } } });
    const status = (after?.status ?? (outcome.ok ? 'COMPLETED' : 'FAILED')) as DraftCard['status'];
    const record = await this.recordFor(user, task, status, after?.steps);
    return { status, reply: outcome.reply, ...(outcome.ok ? { result: outcome.result } : {}), ...(record ? { record } : {}) };
  }

  /** The answer for a draft that is no longer waiting. */
  private async decided(user: RequestUser, task: AgentTaskWithSteps, reply: string): Promise<DraftDecision> {
    const status = task.status as DraftCard['status'];
    const record = await this.recordFor(user, task, status, task.steps);
    return { status, reply, ...(record ? { record } : {}) };
  }

  /** The record of a completed draft. Not knowing it never fails the decision: the reply still says what happened. */
  private async recordFor(user: RequestUser, task: AgentTaskWithSteps, status: DraftCard['status'], steps: AgentTaskWithSteps['steps'] | undefined): Promise<TaskRecord | null> {
    if (status !== 'COMPLETED' || !steps) return null;
    try {
      const results = Object.fromEntries(steps.map((step) => [step.name, step.result]));
      const record = recordOfTask(task.type, task.payload, results, await this.returnedIssues(results['reading.create_gi_return']));
      // Ordering and confirming are two rights: who may not confirm is not sent to do it.
      const confirmsOrder = record?.kind === 'purchase-order' && record.nextStep === 'CONFIRM_ORDER';
      return record && confirmsOrder && ToolRegistry.missingPermission(user, { requiredPermission: 'purchase_order:approve' }) ? { ...record, nextStep: null } : record;
    } catch {
      return null;
    }
  }

  /** The goods issues an unused stock return went back against, read from its lines. */
  private async returnedIssues(made: unknown): Promise<ReturnedIssue[]> {
    const returnId = (made as { id?: unknown } | null | undefined)?.id;
    if (typeof returnId !== 'string') return [];
    const lines = await this.prisma.goodsIssueReturnItem.findMany({ where: { returnId }, select: { giItem: { select: { header: { select: { id: true, giNumber: true } } } } } });
    return [...new Map(lines.map((line) => [line.giItem.header.id, line.giItem.header])).values()];
  }

  /**
   * The person changes the lines of a draft made from a photo (no AI call): the edits are checked and applied to the
   * draft in place, and the card comes back as it now is. `version` is the one they were looking at; a draft that
   * changed since is refused (409), not overwritten.
   */
  async editList(user: RequestUser, taskId: string, version: number, edits: unknown): Promise<DraftCard> {
    const task = await this.ownTask(user, taskId);
    if (task.status !== AgentTaskStatus.WAITING_APPROVAL) throw new BadRequestException({ code: 'DRAFT_DECIDED', message: TASK_REPLIES.alreadyDecided(task.taskNumber) });
    if (!this.readingDrafts) throw new BadRequestException({ code: 'NOT_A_LIST_DRAFT', message: 'This draft has no list to edit.' });
    try {
      await this.readingDrafts.edit(user, task, asShown(task.payload as unknown as ReadingDraft, parseDraftEdits(edits)), version);
    } catch (err) {
      if (err instanceof DraftEditError) throw new BadRequestException({ code: 'DRAFT_EDIT_INVALID', message: err.message });
      throw err;
    }
    const fresh = await this.ownTask(user, taskId);
    return toCard(fresh, this.needsStepUp(user, fresh));
  }

  /** A draft that stopped partway carries on from where it stopped (the steps already done are kept). */
  async retry(user: RequestUser, taskId: string, headers?: Record<string, unknown>): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    if (task.status !== AgentTaskStatus.FAILED) return this.decided(user, task, TASK_REPLIES.notFailed(task.taskNumber));
    if (this.registry.get(task.type)?.stepUp) throw new ForbiddenException('That action can only be repeated by asking again.');
    if (this.needsStepUp(user, task)) assertStepUp(this.config, headers, user);
    return this.decision(user, task, await this.flow.retryAs(user, task));
  }

  async cancel(user: RequestUser, taskId: string): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    const cancelled = await this.tasks.cancel(task.id, 'Cancelled in the app');
    if (!cancelled) return { status: task.status as DraftCard['status'], reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
    return { status: 'CANCELLED', reply: TASK_REPLIES.cancelled(task.taskNumber) };
  }

  /** A task this user asked for in one of their own in-app or WhatsApp conversations in their current company; anything else is "not found". */
  async ownTask(user: RequestUser, taskId: string): Promise<AgentTaskWithSteps> {
    const linkId = await this.linkFor(user);
    const task = await this.prisma.agentTask.findFirst({
      where: {
        id: taskId,
        requestedById: user.id,
        companyId: user.companyId ?? undefined,
        // Their own app chats, or a draft their own WhatsApp number made in this company (opened here to edit and approve).
        conversation: { OR: [{ userChannelLinkId: linkId }, { userChannelLink: { userId: user.id, companyId: user.companyId ?? undefined, channel: ChatChannel.WHATSAPP, status: ChannelLinkStatus.ACTIVE } }] },
      },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
    if (!task) throw new NotFoundException('That draft was not found.');
    return task;
  }
}
