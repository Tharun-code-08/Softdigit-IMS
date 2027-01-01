import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { Prisma, type UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { holdsPermission } from '@/common/auth/permission-catalog';
import { ModuleAccessService } from '@/common/config/module-access.service';
import { LinkService } from '../link/link.service';
import { ToolRegistry, type AgentTool } from '../ai/tools/tool-registry';
import { decisionTaskNumber, parseDecision } from './approval';
import { nextChoice } from '../choices/draft-choices';
import { AgentTaskService, type AgentTaskWithSteps } from './agent-task.service';
import { TaskExecutorService, type ExecutionOutcome } from './task-executor.service';
import { toolErrorForModel } from '../ai/tools/tool-errors';
import { AiSettingsService } from '../settings/ai-settings.service';
import { LearnedNamesService } from '../reading/learned-names.service';
import type { ReadingDraft } from '../reading/reading-draft';

const isListDraft = (payload: unknown): payload is ReadingDraft => Boolean(payload && typeof payload === 'object' && (payload as { reading?: unknown }).reading === true);

export const TASK_REPLIES = {
  accountInactive:
    'Your ERP account linked to this number is no longer active. Please contact your administrator.',
  staleDecision: (named: number, pending: number) =>
    `Task #${named} is no longer waiting for approval. Task #${pending} is the pending draft — reply to that one.`,
  alreadyDecided: (n: number) =>
    `Task #${n} was already processed — nothing left to approve. Ask me for the latest status if unsure.`,
  cancelled: (n: number) => `🗑️ Task #${n} cancelled. Nothing was created.`,
  expired: (n: number) => `⌛ Task #${n} was not approved in time, so it was cancelled and nothing was created. Send the photo again, or ask me to draft it again.`,
  permissionLost: (n: number, permission: string) =>
    `⛔ Task #${n} cannot be executed: your account no longer has the required permission (${permission}). The draft was cancelled.`,
  decisionDisabled: (n: number, gate: string) =>
    `⛔ Task #${n} cannot be executed: ${gate} is disabled for this organisation.`,
  notAvailable: (n: number) => `Task #${n} is not available for this account.`,
  approveInApp: (n: number) =>
    `🔒 Task #${n} moves money, so it can only be approved in the SoftdigitIMS app (Ask AI), where you confirm it's you. Reply *cancel* to discard it.`,
  failed: (n: number, reason: string) =>
    `❌ Task #${n} failed: ${reason}\nNothing was created — you can ask me to draft it again.`,
  /** Some steps finished before one failed: say what is done, what is not, and that a retry continues from there. */
  partlyFailed: (n: number, done: string[], reason: string) =>
    `⚠️ Task #${n} stopped partway.\n${done.join('\n')}\n❌ The next step failed: ${reason}\nWhat is done above stays done. Say *retry* to carry on from there.`,
  partlyFailedSilent: (n: number, completedCount: number, reason: string) =>
    `⚠️ Task #${n} stopped partway.\n${completedCount} step${completedCount === 1 ? '' : 's'} completed without a status line.\n❌ The next step failed: ${reason}\nWhat is done stays done. Say *retry* to carry on from there.`,
  unknown: (n: number, reason: string) =>
    `⚠️ Task #${n} has an unknown outcome: ${reason}\nChanges may have been saved. Check the latest task status and related records before taking any further action.`,
  partlyUnknown: (n: number, done: string[], completedCount: number, reason: string) =>
    `⚠️ Task #${n} stopped with an unknown outcome.\n${done.length ? done.join('\n') : `${completedCount} step${completedCount === 1 ? '' : 's'} completed without a status line.`}\n❌ ${reason}\nThe current step may also have made changes. Check the related records before taking any further action.`,
  unknownRetry: (n: number) =>
    `Task #${n} has an unknown outcome, so it cannot be retried automatically. Check the related records and reconcile the task before another attempt.`,
  needsFixing: (n: number, blockers: string[]) =>
    `✋ Task #${n} cannot be approved yet:\n${blockers.map((b) => `• ${b}`).join('\n')}`,
  notFailed: (n: number) => `Task #${n} did not fail, so there is nothing to retry.`,
} as const;

/** A last look before a draft runs: refuse it, so that it stays waiting, or give back what it should run with. */
export type BeforeRun = (task: AgentTaskWithSteps) => Promise<{ refused: string } | { payload?: Record<string, unknown> }>;

/**
 * Guard stack for the approve verb, in order: account still active →
 * permission re-check at decision time (not draft time) → atomic
 * WAITING_APPROVAL→RUNNING transition (double-approve executes once) →
 * executor (per-step idempotency keys) → verifier → final task state.
 * Business validation and audit run inside the ERP service the step calls.
 */
@Injectable()
export class TaskFlowService {
  private readonly logger = new Logger(TaskFlowService.name);

  constructor(
    private readonly links: LinkService,
    private readonly tasks: AgentTaskService,
    private readonly executor: TaskExecutorService,
    private readonly registry: ToolRegistry,
    private readonly settings: AiSettingsService,
    private readonly modules: ModuleAccessService,
    @Optional() @Inject(LearnedNamesService) private readonly names: LearnedNamesService | null = null,
  ) {}

  /**
   * Handle an inbound message while a task is pending. Returns the reply for
   * approve/reject, or null when the message is not a decision — the caller
   * then routes it to the AI with the draft in context (the "edit" path).
   */
  async handleDecision(link: UserChannelLink, task: AgentTaskWithSteps, text: string): Promise<string | null> {
    return (await this.decide(link, task, text))?.reply ?? null;
  }

  /**
   * The same, with what an approval made: `result` is set only when the task was approved and ran, so the caller can send what it
   * made (the purchase order's PDF) after the confirmation.
   */
  async decide(link: UserChannelLink, task: AgentTaskWithSteps, text: string): Promise<{ reply: string; result?: unknown } | null> {
    const decision = parseDecision(text);
    // A decision naming another task (an old button, "approve #12") must not
    // act on the current draft.
    const named = decision ? decisionTaskNumber(text) : null;
    if (named !== null && named !== task.taskNumber) {
      return { reply: TASK_REPLIES.staleDecision(named, task.taskNumber) };
    }
    // Money moves only with a fingerprint in the app: a text reply never approves it (AI-4).
    if (decision === 'approve' && this.registry.get(task.type)?.stepUp) return { reply: TASK_REPLIES.approveInApp(task.taskNumber) };
    if (decision === 'approve') return this.approve(link, task);
    if (decision === 'reject') {
      const cancelled = await this.tasks.cancel(task.id, 'Rejected by user');
      return { reply: cancelled ? TASK_REPLIES.cancelled(task.taskNumber) : TASK_REPLIES.alreadyDecided(task.taskNumber) };
    }
    return null;
  }

  /** Reminder shown for any non-decision message while a task is pending. */
  pendingReminder(task: AgentTaskWithSteps): string {
    return (
      `⏳ *Task #${task.taskNumber} needs your approval:*\n\n` +
      `${task.summary}\n\n` +
      (nextChoice(task) ? `It still needs a detail before it can be approved.` : `Tap *✅ Approve* to confirm, *❌ Cancel* to discard, or describe a change to update the draft.`)
    );
  }

  private async approve(link: UserChannelLink, task: AgentTaskWithSteps): Promise<{ reply: string; result?: unknown }> {
    const user = await this.links.buildRequestUser(link);
    if (!user) return { reply: TASK_REPLIES.accountInactive };
    const outcome = await this.approveAs(user, task);
    return { reply: outcome.reply, ...(outcome.ok ? { result: outcome.result } : {}) };
  }

  /**
   * Approve as this user (WhatsApp: the linked user; the app panel: the signed-in user), with the same guards:
   * permission re-checked now, the task moved to RUNNING exactly once, executed, then completed or failed.
   */
  async approveAs(user: RequestUser, task: AgentTaskWithSteps, beforeRun?: BeforeRun): Promise<{ ok: boolean; reply: string; result?: unknown }> {
    if (!this.ownsTask(user, task)) return { ok: false, reply: TASK_REPLIES.notAvailable(task.taskNumber) };
    // Permissions and tenant switches may have changed between draft and decision.
    const tool = this.registry.get(task.type);
    const permission = ToolRegistry.missingPermission(user, tool) ?? this.missingExtraPermission(user, task);
    if (permission) {
      await this.tasks.cancel(task.id, `Permission ${permission} missing at approval`);
      return { ok: false, reply: TASK_REPLIES.permissionLost(task.taskNumber, permission) };
    }
    const disabled = await this.disabledAtDecision(user, task, tool);
    if (disabled) {
      await this.tasks.cancel(task.id, `${disabled} disabled at approval`);
      return { ok: false, reply: TASK_REPLIES.decisionDisabled(task.taskNumber, disabled) };
    }
    // A list left waiting too long is cancelled rather than approved on old prices and quantities.
    if (task.expiresAt && task.expiresAt.getTime() <= Date.now()) {
      await this.tasks.cancel(task.id, 'Expired: not approved in time');
      return { ok: false, reply: TASK_REPLIES.expired(task.taskNumber) };
    }
    // A figure still in doubt, a line to pick: the draft stays as it is, waiting, until it is fixed.
    const blockers = this.executor.blockersFor(task);
    if (blockers.length) return { ok: false, reply: TASK_REPLIES.needsFixing(task.taskNumber, blockers) };

    let ready = task;
    if (beforeRun) {
      const checked = await beforeRun(task);
      if ('refused' in checked) return { ok: false, reply: checked.refused };
      if (checked.payload) {
        // Saved first: the transition below only runs the payload that is on the task.
        const saved = await this.tasks.replacePayload(task.id, task.payload as Prisma.InputJsonValue, checked.payload as Prisma.InputJsonValue);
        if (!saved) return { ok: false, reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
        ready = { ...task, payload: checked.payload as Prisma.JsonObject };
      }
    }

    const transitioned = await this.tasks.approveTransition(ready.id, user.id, ready.payload as Prisma.InputJsonValue);
    if (!transitioned) return { ok: false, reply: TASK_REPLIES.alreadyDecided(ready.taskNumber) };
    return this.run(this.executionUser(user, tool, ready), ready);
  }

  /** Carries on a task that stopped partway: the steps already done are kept, the rest run again (same guards). */
  async retryAs(user: RequestUser, task: AgentTaskWithSteps): Promise<{ ok: boolean; reply: string; result?: unknown }> {
    if (!this.ownsTask(user, task)) return { ok: false, reply: TASK_REPLIES.notAvailable(task.taskNumber) };
    const tool = this.registry.get(task.type);
    const permission = ToolRegistry.missingPermission(user, tool) ?? this.missingExtraPermission(user, task);
    if (permission) return { ok: false, reply: TASK_REPLIES.permissionLost(task.taskNumber, permission) };
    const disabled = await this.disabledAtDecision(user, task, tool);
    if (disabled) return { ok: false, reply: TASK_REPLIES.decisionDisabled(task.taskNumber, disabled) };
    if (task.outcomeUnknown) return { ok: false, reply: TASK_REPLIES.unknownRetry(task.taskNumber) };
    const transitioned = await this.tasks.retryTransition(task.id, user.id);
    if (!transitioned) return { ok: false, reply: TASK_REPLIES.notFailed(task.taskNumber) };
    return this.run(this.executionUser(user, tool, task), task);
  }

  private ownsTask(user: RequestUser, task: AgentTaskWithSteps): boolean {
    return Boolean(user.companyId) && user.companyId === task.companyId && user.id === task.requestedById;
  }

  private async disabledAtDecision(user: RequestUser, task: AgentTaskWithSteps, tool: AgentTool | undefined): Promise<string | null> {
    if (tool?.featureFlag) {
      const settings = await this.settings.forCompany(task.companyId);
      if (settings.featureFlags[tool.featureFlag] === false) return `AI feature ${tool.featureFlag}`;
    }
    if (tool?.requiredModule) {
      for (const shopId of this.operationShopIds(user, task)) {
        if (!(await this.modules.isEnabled(task.companyId, shopId, tool.requiredModule))) {
          return `module ${tool.requiredModule}`;
        }
      }
    }
    return null;
  }

  /** Only the approved payload's operation fields select shops; unrelated JSON and model prose do not. */
  private operationShopIds(user: RequestUser, task: AgentTaskWithSteps): Array<string | null> {
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const shop = payload.shop;
    const nestedShopId = shop && typeof shop === 'object' && !Array.isArray(shop)
      ? (shop as Record<string, unknown>).id
      : undefined;
    const shopIds = [
      ...['shopId', 'fromShopId', 'toShopId'].map((field) => payload[field]),
      ...(typeof nestedShopId === 'string' && nestedShopId.length ? [nestedShopId] : []),
    ].filter((shopId): shopId is string => typeof shopId === 'string');
    return shopIds.length ? [...new Set(shopIds)] : [user.shopId ?? null];
  }

  /** Shop-scoped services apply the same route requirements as REST, including extra permissions carried by the draft. */
  private executionUser(user: RequestUser, tool: AgentTool | undefined, task: AgentTaskWithSteps): RequestUser {
    const required = tool?.requiredPermission;
    const extra = this.extraPermissions(task);
    if (!required && extra.length === 0) return user;
    return {
      ...user,
      routePermissions: {
        all: [...new Set([...(typeof required === 'string' ? [required] : []), ...extra])],
        any: required && typeof required !== 'string' ? [...required] : [],
      },
    };
  }

  private async run(user: RequestUser, task: AgentTaskWithSteps): Promise<{ ok: boolean; reply: string; result?: unknown }> {
    try {
      const outcome = await this.executor.execute(user, task);
      if (!outcome.ok) {
        const transitioned = await this.tasks.fail(task.id, outcome.error, outcome.outcomeUnknown);
        if (!transitioned) return this.unsavedOutcome(task, outcome, 'The task status changed before its outcome could be saved.');
        return { ok: false, reply: this.failureReply(task, outcome) };
      }
      const transitioned = await this.tasks.complete(task.id, outcome.result);
      if (!transitioned) return this.unsavedOutcome(task, outcome, 'The task status changed before its completion could be saved.');
      if (isListDraft(task.payload)) await this.names?.learn(task.companyId, task.payload);
      return { ok: true, reply: outcome.reply, result: outcome.result };
    } catch (err) {
      this.logger.warn(`Task ${task.id} execution or finalization failed: ${err instanceof Error ? err.message : String(err)}`);
      const error = toolErrorForModel(err);
      try {
        await this.tasks.fail(task.id, error, true);
      } catch (persistenceError) {
        this.logger.error(`Task ${task.id} unknown outcome could not be saved: ${persistenceError instanceof Error ? persistenceError.message : String(persistenceError)}`);
      }
      return { ok: false, reply: TASK_REPLIES.unknown(task.taskNumber, error) };
    }
  }

  private failureReply(task: AgentTaskWithSteps, outcome: Extract<ExecutionOutcome, { ok: false }>): string {
    if (outcome.outcomeUnknown) {
      return outcome.completedCount
        ? TASK_REPLIES.partlyUnknown(task.taskNumber, outcome.done, outcome.completedCount, outcome.error)
        : TASK_REPLIES.unknown(task.taskNumber, outcome.error);
    }
    if (!outcome.completedCount) return TASK_REPLIES.failed(task.taskNumber, outcome.error);
    return outcome.done.length
      ? TASK_REPLIES.partlyFailed(task.taskNumber, outcome.done, outcome.error)
      : TASK_REPLIES.partlyFailedSilent(task.taskNumber, outcome.completedCount, outcome.error);
  }

  private unsavedOutcome(task: AgentTaskWithSteps, outcome: ExecutionOutcome, error: string): { ok: false; reply: string } {
    const done = outcome.ok ? (outcome.reply.trim() ? [outcome.reply] : []) : outcome.done;
    const reply = outcome.completedCount
      ? TASK_REPLIES.partlyUnknown(task.taskNumber, done, outcome.completedCount, error)
      : TASK_REPLIES.unknown(task.taskNumber, error);
    return { ok: false, reply };
  }

  /** A draft can need more than its tool's permission (a purchase order that also adds products): `payload.requires`. */
  private missingExtraPermission(user: RequestUser, task: AgentTaskWithSteps): string | null {
    const missing = this.extraPermissions(task).filter((permission) => !holdsPermission(user.permissions, permission));
    return missing.length ? missing.join(' and ') : null;
  }

  private extraPermissions(task: AgentTaskWithSteps): string[] {
    const requires = (task.payload as { requires?: unknown } | null)?.requires;
    return Array.isArray(requires) ? requires.filter((permission): permission is string => typeof permission === 'string') : [];
  }
}
