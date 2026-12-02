import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentTaskStatus, ChannelLinkStatus, ChatChannel, ConversationStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { RequestUser } from '@/common/types/request-user';
import { assertStepUp } from '@/common/auth/step-up';
import { ToolRegistry } from '../ai/tools/tool-registry';
import { AgentTaskService, type AgentTaskWithSteps } from '../tasks/agent-task.service';
import { TaskFlowService, TASK_REPLIES } from '../tasks/task-flow.service';

/** A draft as the app shows it: what will happen, and whether it still waits for a decision. */
export type DraftCard = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Approving needs "confirm it's you" in the phone app (money). */
  stepUp: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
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
  ) {}

  /** This user's in-app conversation in their current company, made on first use. */
  async conversationFor(user: RequestUser): Promise<string> {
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
    const existing = await this.prisma.conversation.findFirst({
      where: { userChannelLinkId: link.id, status: ConversationStatus.ACTIVE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.conversation.create({ data: { companyId, userChannelLinkId: link.id }, select: { id: true } });
    return created.id;
  }

  /** The draft still waiting for this user's decision, if any. */
  async pending(user: RequestUser): Promise<DraftCard | null> {
    const conversationId = await this.conversationFor(user);
    const task = await this.tasks.findPending(conversationId);
    return task ? toCard(task, Boolean(this.registry.get(task.type)?.stepUp)) : null;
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

  async cancel(user: RequestUser, taskId: string): Promise<DraftDecision> {
    const task = await this.ownTask(user, taskId);
    const cancelled = await this.tasks.cancel(task.id, 'Cancelled in the app');
    if (!cancelled) return { status: task.status as DraftCard['status'], reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
    return { status: 'CANCELLED', reply: TASK_REPLIES.cancelled(task.taskNumber) };
  }

  /** A task of this user's own in-app conversation in their current company; anything else is "not found". */
  private async ownTask(user: RequestUser, taskId: string): Promise<AgentTaskWithSteps> {
    const conversationId = await this.conversationFor(user);
    const task = await this.prisma.agentTask.findFirst({
      where: { id: taskId, conversationId, requestedById: user.id, companyId: user.companyId ?? undefined },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
    if (!task) throw new NotFoundException('That draft was not found.');
    return task;
  }
}
