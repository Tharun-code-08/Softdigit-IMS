import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AgentTaskStatus, Prisma, type AgentTask, type AgentTaskStep } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService } from '@/prisma/prisma.service';
import { TenantContext } from '@/common/tenant/tenant-context';

/** A draft still waiting, and not past its time (a draft with no time never expires). */
export function notExpired(now = new Date()): Prisma.AgentTaskWhereInput {
  return { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
}

const EXPIRY_SWEEP_MS = 10 * 60_000;

/** What a draft cancelled by a newer one says about itself, followed by the newer one's number. */
const SUPERSEDED_BY = 'Superseded by task #';

export type AgentTaskWithSteps = AgentTask & { steps: AgentTaskStep[] };

export type CreateDraftInput = {
  companyId: string;
  conversationId: string;
  requestedById: string;
  /** Canonical action id, e.g. "purchase.create_po". */
  type: string;
  /** Validated service-layer payload executed on approval. */
  payload: Record<string, unknown>;
  /** Human-readable summary exactly as presented to the user. */
  summary: string;
  /** Ordered step-runner names (usually just the action itself). */
  steps: string[];
  /** When an unapproved draft stops being approvable (and is cancelled). Leave out for no limit. */
  expiresAt?: Date;
  /** Originating turn and, for document workflows, the exact reading used to build this draft. */
  originTurnId?: string;
  originReadingId?: string;
};

/**
 * AgentTask lifecycle: DRAFT → WAITING_APPROVAL → RUNNING → COMPLETED/FAILED,
 * or → CANCELLED while still waiting. Business state lives here, not in the
 * conversation. All transitions are atomic conditional updates (`updateMany`
 * guarded by the current status), so a double "approve" — even from two
 * concurrent webhook deliveries — can transition exactly one of them.
 */
@Injectable()
export class AgentTaskService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentTaskService.name);
  private sweepTimer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    // Across every company, outside any request: system access is explicit.
    this.sweepTimer = setInterval(() => void TenantContext.runWithSystemAccess(() => this.sweepExpired()).catch((err: Error) => this.logger.warn(`Expiry sweep failed: ${err.message}`)), EXPIRY_SWEEP_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /** Cancels drafts nobody approved in time; returns how many. */
  async sweepExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { status: AgentTaskStatus.WAITING_APPROVAL, expiresAt: { lte: now } },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: 'Expired: not approved in time' },
    });
    return count;
  }

  /**
   * Create a draft and present it for approval. Any previous pending task of
   * the same person on this channel is superseded (cancelled) — the newest draft
   * is the only approvable one, which is how "edit" re-drafting stays unambiguous.
   */
  async createDraft(input: CreateDraftInput): Promise<AgentTaskWithSteps> {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.agentTask.create({
        data: {
          companyId: input.companyId,
          conversationId: input.conversationId,
          requestedById: input.requestedById,
          originTurnId: input.originTurnId ?? null,
          originReadingId: input.originReadingId ?? null,
          type: input.type,
          status: AgentTaskStatus.WAITING_APPROVAL,
          payload: input.payload as Prisma.InputJsonValue,
          summary: input.summary,
          expiresAt: input.expiresAt ?? null,
          steps: {
            create: input.steps.map((name, index) => ({ name, order: index + 1 })),
          },
        },
        include: { steps: { orderBy: { order: 'asc' } } },
      });
      await this.supersedeOthers(tx, input.conversationId, task);
      return task;
    });
  }

  /**
   * `createDraft` at most once per `key` in a conversation: an identical retry, or two identical requests at once,
   * get the task the first one made (whatever its status now). Reusing the key for another operation is rejected.
   * The key is kept in the payload as `draftKey`; a transaction-scoped advisory lock serialises concurrent callers.
   */
  async createDraftOnce(input: CreateDraftInput, key: string): Promise<AgentTaskWithSteps> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agent-draft:${input.conversationId}:${key}`}))`;
      const existing = await tx.agentTask.findFirst({
        where: { conversationId: input.conversationId, payload: { path: ['draftKey'], equals: key } },
        orderBy: { createdAt: 'asc' },
        include: { steps: { orderBy: { order: 'asc' } } },
      });
      if (existing) {
        const expectedPayload = { ...input.payload, draftKey: key };
        if (existing.type !== input.type || existing.requestedById !== input.requestedById || !isDeepStrictEqual(existing.payload, expectedPayload)) {
          throw new ConflictException({ code: 'DRAFT_KEY_REUSED', message: 'This draft key was already used for a different request.' });
        }
        return existing;
      }
      const task = await tx.agentTask.create({
        data: {
          companyId: input.companyId,
          conversationId: input.conversationId,
          requestedById: input.requestedById,
          originTurnId: input.originTurnId ?? null,
          originReadingId: input.originReadingId ?? null,
          type: input.type,
          status: AgentTaskStatus.WAITING_APPROVAL,
          payload: { ...input.payload, draftKey: key } as Prisma.InputJsonValue,
          summary: input.summary,
          expiresAt: input.expiresAt ?? null,
          steps: { create: input.steps.map((name, index) => ({ name, order: index + 1 })) },
        },
        include: { steps: { orderBy: { order: 'asc' } } },
      });
      await this.supersedeOthers(tx, input.conversationId, task);
      return task;
    });
  }

  /**
   * Cancels every other draft still waiting in the person's conversations on the same channel link. A person has one
   * approvable draft per channel: on WhatsApp that is one conversation; in the app it holds across all their chats, so
   * a draft made in one chat replaces one left waiting in another.
   */
  private async supersedeOthers(tx: Prisma.TransactionClient, conversationId: string, task: AgentTask): Promise<void> {
    const conversation = await tx.conversation.findUnique({ where: { id: conversationId }, select: { userChannelLinkId: true } });
    await tx.agentTask.updateMany({
      where: {
        status: AgentTaskStatus.WAITING_APPROVAL,
        id: { not: task.id },
        ...(conversation ? { conversation: { userChannelLinkId: conversation.userChannelLinkId } } : { conversationId }),
      },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: `${SUPERSEDED_BY}${task.taskNumber}` },
    });
  }

  /** The draft still waiting on a channel link, whichever of its conversations holds it. */
  async findWaitingOnLink(userChannelLinkId: string) {
    return this.prisma.agentTask.findFirst({
      where: { status: AgentTaskStatus.WAITING_APPROVAL, ...notExpired(), conversation: { userChannelLinkId, deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, type: true, taskNumber: true, conversationId: true, conversation: { select: { title: true } } },
    });
  }

  /** This task, when a newer draft has replaced it; not when it was made in the turn `exceptOfTurn`. */
  async findSuperseded(taskId: string, exceptOfTurn?: string) {
    return this.prisma.agentTask.findFirst({
      where: {
        id: taskId,
        status: AgentTaskStatus.CANCELLED,
        failureReason: { startsWith: SUPERSEDED_BY },
        ...(exceptOfTurn ? { OR: [{ originTurnId: null }, { originTurnId: { not: exceptOfTurn } }] } : {}),
      },
      select: { taskNumber: true, type: true },
    });
  }

  /** The draft that task number `taskNumber` replaced when it was made; one waits per link, so there is at most one. */
  async findReplacedBy(userChannelLinkId: string, taskNumber: number) {
    return this.prisma.agentTask.findFirst({
      where: { status: AgentTaskStatus.CANCELLED, failureReason: `${SUPERSEDED_BY}${taskNumber}`, conversation: { userChannelLinkId } },
      select: { taskNumber: true, type: true },
    });
  }

  /** Latest task in this conversation still waiting for a decision. */
  async findPending(conversationId: string): Promise<AgentTaskWithSteps | null> {
    return this.prisma.agentTask.findFirst({
      where: { conversationId, status: AgentTaskStatus.WAITING_APPROVAL, ...notExpired() },
      orderBy: { createdAt: 'desc' },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
  }

  /** The newest task of a conversation (since a time) when it stopped with an error: what a person may carry on with. */
  async findStopped(conversationId: string, since: Date): Promise<AgentTaskWithSteps | null> {
    const latest = await this.prisma.agentTask.findFirst({
      where: { conversationId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
    return latest && latest.status === AgentTaskStatus.FAILED ? latest : null;
  }

  /**
   * WAITING_APPROVAL → RUNNING, exactly once, only while the stored payload still
   * equals the approved payload. Returns false when it was decided, expired or edited.
   */
  async approveTransition(taskId: string, approvedById: string, expectedPayload: Prisma.InputJsonValue): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: {
        id: taskId,
        status: AgentTaskStatus.WAITING_APPROVAL,
        payload: { equals: expectedPayload },
        ...notExpired(),
      },
      data: {
        status: AgentTaskStatus.RUNNING,
        approvedById,
        approvedAt: new Date(),
        outcomeUnknown: false,
      },
    });
    return count === 1;
  }

  /** Puts what an approval filled in on a draft still waiting, if nothing changed it since it was read. */
  async replacePayload(taskId: string, expectedPayload: Prisma.InputJsonValue, payload: Prisma.InputJsonValue): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.WAITING_APPROVAL, payload: { equals: expectedPayload }, ...notExpired() },
      data: { payload },
    });
    return count === 1;
  }

  /** WAITING_APPROVAL → CANCELLED, exactly once. */
  async cancel(taskId: string, reason: string): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.WAITING_APPROVAL },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: reason },
    });
    return count === 1;
  }

  /**
   * FAILED → RUNNING, exactly once, to run the steps that did not finish (the finished ones are kept and skipped).
   * Returns false when the task is not failed any more, someone else retried it, or its outcome is unknown.
   */
  async retryTransition(taskId: string, requestedById: string): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.FAILED, outcomeUnknown: false },
      data: { status: AgentTaskStatus.RUNNING, failureReason: null, completedAt: null, approvedById: requestedById, approvedAt: new Date(), outcomeUnknown: false },
    });
    return count === 1;
  }

  /**
   * A draft still waiting, changed in place: its payload and summary replaced, if nobody changed it since `version`
   * (the payload's own `version` counter). Returns false when it moved on (approved, cancelled, or edited elsewhere).
   */
  async updateDraft(taskId: string, expectedVersion: number, payload: Record<string, unknown>, summary: string): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.WAITING_APPROVAL, ...notExpired(), payload: { path: ['version'], equals: expectedVersion } },
      data: { payload: payload as Prisma.InputJsonValue, summary },
    });
    return count === 1;
  }

  async complete(taskId: string, result: unknown): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.RUNNING },
      data: {
        status: AgentTaskStatus.COMPLETED,
        result: result as Prisma.InputJsonValue,
        failureReason: null,
        outcomeUnknown: false,
        completedAt: new Date(),
      },
    });
    return count === 1;
  }

  async fail(taskId: string, reason: string, outcomeUnknown = false): Promise<boolean> {
    const { count } = await this.prisma.agentTask.updateMany({
      where: { id: taskId, status: AgentTaskStatus.RUNNING },
      data: {
        status: AgentTaskStatus.FAILED,
        failureReason: reason.slice(0, 500),
        outcomeUnknown,
        completedAt: new Date(),
      },
    });
    return count === 1;
  }
}
