import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MetricsService } from '@/common/observability/metrics.service';
import { AgentTaskStepStatus, Prisma, type AgentTask, type AgentTaskStep } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { toolErrorForModel } from '../ai/tools/tool-errors';

const DEFAULT_TASK_STEP_TIMEOUT_MS = 120_000;

class TaskStepTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Task step timed out after ${timeoutMs} ms`);
    this.name = 'TaskStepTimeoutError';
  }
}

/**
 * Executor + Verifier halves of the Planner/Executor/Verifier split.
 * A runner executes ONE named step through an existing ERP service (never the
 * DB) and verifies the result shape before it is accepted.
 */
/** The results of the steps that finished before this one, by step name (also those finished on an earlier attempt). */
export type EarlierResults = Readonly<Record<string, unknown>>;

/** A runner may throw this only when it knows the step failed before committing any change. */
export class PreCommitTaskStepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreCommitTaskStepError';
  }
}

export type TaskStepRunner = {
  /** Step name as stored on AgentTaskStep, e.g. "purchase.create_po". */
  name: string;
  /** Execute with the REQUESTER's RequestUser — same guards as the REST API. */
  run: (
    user: RequestUser,
    payload: Record<string, unknown>,
    task: AgentTask,
    step: AgentTaskStep,
    earlier: EarlierResults,
  ) => Promise<unknown>;
  /** What stops this step from being approved yet (a missing figure, a line to pick); empty when it can run. */
  blockers?: (payload: Record<string, unknown>) => string[];
  /** Verifier: throw if the result violates the expected invariants. */
  verify: (result: unknown) => void;
  /** One-line WhatsApp reply for a successful result. */
  describe: (result: unknown) => string;
};

export type ExecutionOutcome =
  | { ok: true; reply: string; result: unknown; outcomeUnknown: false; completedCount: number }
  /** `done`: human-readable lines only; `completedCount` also includes silent completed steps. */
  | { ok: false; error: string; done: string[]; outcomeUnknown: boolean; completedCount: number };

/**
 * Runs an approved AgentTask's steps in order. Each step has its own status
 * and result, so a failed later step (e.g. a notification) never invalidates
 * an earlier completed one (e.g. the created PO). Steps already COMPLETED are
 * skipped, which makes re-execution after a partial failure safe on top of
 * the per-step idempotency keys.
 */
@Injectable()
export class TaskExecutorService {
  private readonly logger = new Logger(TaskExecutorService.name);
  private readonly runners = new Map<string, TaskStepRunner>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly metrics: MetricsService | null = null,
    @Optional() private readonly config: ConfigService | null = null,
  ) {}

  registerRunner(runner: TaskStepRunner): void {
    if (this.runners.has(runner.name)) {
      throw new Error(`Task step runner "${runner.name}" is already registered`);
    }
    this.runners.set(runner.name, runner);
    this.logger.log(`Registered task step runner ${runner.name}`);
  }

  /** Everything that stops the task's steps from running yet, one sentence each. */
  blockersFor(task: Pick<AgentTask, 'payload'> & { steps: Array<Pick<AgentTaskStep, 'name' | 'status'>> }): string[] {
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const seen = new Set<string>();
    for (const step of task.steps) {
      if (step.status === AgentTaskStepStatus.COMPLETED) continue;
      for (const text of this.runners.get(step.name)?.blockers?.(payload) ?? []) seen.add(text);
    }
    return [...seen];
  }

  async execute(
    user: RequestUser,
    task: AgentTask & { steps: AgentTaskStep[] },
  ): Promise<ExecutionOutcome> {
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const replies: string[] = [];
    let lastResult: unknown = null;
    let completedCount = 0;
    // Results of the steps that finished (also on an earlier attempt), for the steps that follow.
    const earlier: Record<string, unknown> = {};
    const ordered = [...task.steps].sort((a, b) => a.order - b.order);
    for (const step of ordered) {
      if (step.status !== AgentTaskStepStatus.COMPLETED) continue;
      completedCount += 1;
      this.metrics?.recordTaskStepOutcome('skipped');
      earlier[step.name] = step.result ?? null;
      const runner = this.runners.get(step.name);
      if (runner) this.pushReply(replies, this.describeSafely(runner, step.result, `${runner.name} was done earlier.`));
    }

    for (const step of ordered) {
      if (step.status === AgentTaskStepStatus.COMPLETED) continue;

      const runner = this.runners.get(step.name);
      if (!runner) {
        const error = `No runner registered for step "${step.name}"`;
        await this.markStep(step.id, AgentTaskStepStatus.FAILED, { error }, [AgentTaskStepStatus.PENDING, AgentTaskStepStatus.FAILED]);
        return { ok: false, error, done: replies, outcomeUnknown: false, completedCount };
      }

      const { count } = await this.prisma.agentTaskStep.updateMany({
        where: { id: step.id, status: { in: [AgentTaskStepStatus.PENDING, AgentTaskStepStatus.FAILED] } },
        data: {
          status: AgentTaskStepStatus.RUNNING,
          attempts: { increment: 1 },
          startedAt: new Date(),
          completedAt: null,
          error: null,
          failureKind: null,
        },
      });
      if (count !== 1) {
        const error = `Step "${step.name}" is already being executed or has changed state.`;
        return { ok: false, error, done: replies, outcomeUnknown: true, completedCount };
      }

      let result: unknown;
      try {
        const timeoutMs = this.taskStepTimeoutMs();
        const running = runner.run(user, payload, task, step, { ...earlier });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new TaskStepTimeoutError(timeoutMs)), timeoutMs);
        });
        try {
          // The race keeps rejection handlers on the runner after the deadline wins.
          result = await Promise.race([running, deadline]);
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      } catch (err) {
        this.logStepFailure(task.id, step.name, err);
        if (err instanceof TaskStepTimeoutError) {
          const error = `Step "${step.name}" timed out after ${err.timeoutMs} ms; the operation may still be running and its outcome is unknown.`;
          await this.markStep(step.id, AgentTaskStepStatus.FAILED, { error, failureKind: 'timeout' });
          return { ok: false, error, done: replies, outcomeUnknown: true, completedCount };
        }
        const preCommit = err instanceof PreCommitTaskStepError;
        // Only the explicit pre-commit contract proves that no change was made. Even a business
        // exception can come from a composite runner after one of its operations has committed.
        const error = preCommit ? (err.message.trim() || 'That step was refused.').slice(0, 300) : toolErrorForModel(err);
        await this.markStep(step.id, AgentTaskStepStatus.FAILED, {
          error,
          failureKind: preCommit ? null : 'runner_outcome_unknown',
        });
        return { ok: false, error, done: replies, outcomeUnknown: !preCommit, completedCount };
      }

      try {
        runner.verify(result);
      } catch (err) {
        this.logStepFailure(task.id, step.name, err);
        const error = toolErrorForModel(err);
        await this.markStep(step.id, AgentTaskStepStatus.FAILED, {
          ...this.resultEvidence(result),
          error,
          failureKind: 'verifier_failed',
        });
        return { ok: false, error, done: replies, outcomeUnknown: true, completedCount };
      }

      try {
        await this.markStep(step.id, AgentTaskStepStatus.COMPLETED, { result, failureKind: null });
      } catch (err) {
        this.logStepFailure(task.id, step.name, err);
        const error = toolErrorForModel(err);
        try {
          await this.markStep(step.id, AgentTaskStepStatus.FAILED, {
            ...this.resultEvidence(result),
            error,
            failureKind: 'completion_persistence_failed',
          });
        } catch (persistenceError) {
          this.logger.error(`Task ${task.id} step ${step.name} failure state could not be saved: ${persistenceError instanceof Error ? persistenceError.message : String(persistenceError)}`);
        }
        return { ok: false, error, done: replies, outcomeUnknown: true, completedCount };
      }

      completedCount += 1;
      earlier[step.name] = result;
      lastResult = result;
      // Describing an already-persisted success is presentation only and cannot change its state.
      this.pushReply(replies, this.describeSafely(runner, result, `${runner.name} completed.`));
    }

    return { ok: true, reply: replies.join('\n'), result: lastResult, outcomeUnknown: false, completedCount };
  }

  /** A step with nothing to say (it had nothing to do) adds no line. */
  private pushReply(replies: string[], text: string): void {
    if (text.trim()) replies.push(text);
  }

  private logStepFailure(taskId: string, stepName: string, err: unknown): void {
    this.logger.warn(`Task ${taskId} step ${stepName} failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  private taskStepTimeoutMs(): number {
    const configured = Number(this.config?.get<string | number>('AI_TASK_STEP_TIMEOUT_MS') ?? DEFAULT_TASK_STEP_TIMEOUT_MS);
    return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_TASK_STEP_TIMEOUT_MS;
  }

  private describeSafely(runner: TaskStepRunner, result: unknown, fallback: string): string {
    try {
      return runner.describe(result);
    } catch {
      return fallback;
    }
  }

  /** Preserve JSON-safe runner evidence without allowing non-JSON values to obscure the original failure. */
  private resultEvidence(result: unknown): { result?: Prisma.InputJsonValue } {
    try {
      const serialized = JSON.stringify(result);
      return serialized === undefined ? {} : { result: JSON.parse(serialized) as Prisma.InputJsonValue };
    } catch {
      return {};
    }
  }

  private async markStep(
    stepId: string,
    status: AgentTaskStepStatus,
    data: { result?: unknown; error?: string; failureKind?: string | null },
    from: AgentTaskStepStatus[] = [AgentTaskStepStatus.RUNNING],
  ): Promise<void> {
    const { count } = await this.prisma.agentTaskStep.updateMany({
      where: { id: stepId, status: { in: from } },
      data: {
        status,
        ...(data.result !== undefined ? { result: data.result as Prisma.InputJsonValue } : {}),
        ...(data.error !== undefined ? { error: data.error.slice(0, 500) } : {}),
        ...(data.failureKind !== undefined ? { failureKind: data.failureKind } : {}),
        ...(status === AgentTaskStepStatus.COMPLETED ? { error: null, failureKind: null } : {}),
        completedAt: new Date(),
      },
    });
    if (count !== 1) throw new Error(`Step ${stepId} changed state before ${status} could be saved.`);
    if (status === AgentTaskStepStatus.COMPLETED) this.metrics?.recordTaskStepOutcome('success');
    if (status === AgentTaskStepStatus.FAILED) {
      this.metrics?.recordTaskStepOutcome(data.failureKind ? 'unknown' : 'failure');
    }
  }
}
