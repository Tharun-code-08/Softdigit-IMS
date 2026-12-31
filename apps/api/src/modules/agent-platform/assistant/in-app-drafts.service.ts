import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentTaskStatus, ChannelLinkStatus, ChatChannel, ConversationStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { assertStepUp } from '@/common/auth/step-up';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { TaskFlowService, TASK_REPLIES } from '../tasks/task-flow.service';
import { DraftEditError, draftView, parseDraftEdits, type ReadingDraft, type DraftView } from '../reading/reading-draft';
import { asShown } from '../reading/draft-units';
import { ReadingDraftService, isReadingDraft } from '../reading/reading-draft.service';

/** A draft as the app shows it: what will happen, and whether it still waits for a decision. */
/** How long a list that stopped partway is still offered for Retry. */
export const STOPPED_DRAFT_VISIBLE_MS = 24 * 60 * 60 * 1000;

export type DraftCard = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Approving needs "confirm it's you" in the phone app (money). */
  stepUp: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
  /** A draft made from a photo: its lines for the review table (change a cell, pick another product, remove a line). */
  list?: DraftView;
};

export type DraftDecision = { status: DraftCard['status']; reply: string; result?: unknown };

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
  ) {}

  /** This user's in-app channel link in their current company, made on first use. Every chat of theirs hangs off it. */
  async linkFor(user: RequestUser): Promise<string> {
    const companyId = user.companyId;
    if (!companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    // The link's "phone number" is a private key for this user and company (links are unique per channel + number).
    const key = `app:${user.id}:${companyId}`;
    const link = await this.prisma.userChannelLink.upsert({
      where: { channel_phoneNumber: { channel: ChatChannel.IN_APP, phoneNumber: key } },
      create: { userId: user.id, companyId, channel: ChatChannel.IN_APP, phoneNumber: key, status: ChannelLinkStatus.ACTIVE, verifiedAt: new Date() },
      update: {},
      select: { id: true },
    });
    return link.id;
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
    if (task) return toCard(task, Boolean(this.registry.get(task.type)?.stepUp));
    // A list that stopped partway stays on screen for a day, so the person can carry on (Retry) instead of starting over.
    const stopped = await this.tasks.findStopped(id, new Date(Date.now() - STOPPED_DRAFT_VISIBLE_MS));
    return stopped && isReadingDraft(stopped.payload) ? toCard(stopped, false) : null;
  }

  /**
   * `headers` carry the phone's step-up pass: a draft that moves money needs one from a phone-app session, exactly as
   * the REST route it mirrors (@RequireStepUp); the website has no device key and is not asked, as on that route.
   */
  async approve(user: RequestUser, taskId: string, headers?: Record<string, unknown>): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    if (task.status !== AgentTaskStatus.WAITING_APPROVAL) return { status: task.status as DraftCard['status'], reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
    if (this.registry.get(task.type)?.stepUp) assertStepUp(this.config, headers, user);
    const outcome = await this.flow.approveAs(user, task);
    const after = await this.prisma.agentTask.findUnique({ where: { id: task.id }, select: { status: true } });
    return { status: (after?.status ?? (outcome.ok ? 'COMPLETED' : 'FAILED')) as DraftCard['status'], reply: outcome.reply, ...(outcome.ok ? { result: outcome.result } : {}) };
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
    return toCard(fresh, Boolean(this.registry.get(fresh.type)?.stepUp));
  }

  /** A draft that stopped partway carries on from where it stopped (the steps already done are kept). */
  async retry(user: RequestUser, taskId: string): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    if (task.status !== AgentTaskStatus.FAILED) return { status: task.status as DraftCard['status'], reply: TASK_REPLIES.notFailed(task.taskNumber) };
    if (this.registry.get(task.type)?.stepUp) throw new ForbiddenException('That action can only be repeated by asking again.');
    const outcome = await this.flow.retryAs(user, task);
    const after = await this.prisma.agentTask.findUnique({ where: { id: task.id }, select: { status: true } });
    return { status: (after?.status ?? (outcome.ok ? 'COMPLETED' : 'FAILED')) as DraftCard['status'], reply: outcome.reply, ...(outcome.ok ? { result: outcome.result } : {}) };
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
