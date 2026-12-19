import { Injectable, Logger } from '@nestjs/common';
import { AgentTaskStepStatus, Prisma, type AgentTask, type AgentTaskStep } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PrismaService } from '@/prisma/prisma.service';
import { toolErrorForModel } from '../ai/tools/tool-errors';

/**
 * Executor + Verifier halves of the Planner/Executor/Verifier split.
 * A runner executes ONE named step through an existing ERP service (never the
 * DB) and verifies the result shape before it is accepted.
 */
/** The results of the steps that finished before this one, by step name (also those finished on an earlier attempt). */
export type EarlierResults = Readonly<Record<string, unknown>>;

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
  | { ok: true; reply: string; result: unknown }
  /** `done`: what the steps that finished before the failure did (they stay done), one line each. */
  | { ok: false; error: string; done: string[] };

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

  constructor(private readonly prisma: PrismaService) {}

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
    // Results of the steps that finished (also on an earlier attempt), for the steps that follow.
    const earlier: Record<string, unknown> = {};
    const ordered = [...task.steps].sort((a, b) => a.order - b.order);
    for (const step of ordered) {
      if (step.status !== AgentTaskStepStatus.COMPLETED) continue;
      earlier[step.name] = step.result ?? null;
      const runner = this.runners.get(step.name);
      if (runner) this.pushReply(replies, this.describeSafely(runner, step.result));
    }

    for (const step of ordered) {
      if (step.status === AgentTaskStepStatus.COMPLETED) continue;

      const runner = this.runners.get(step.name);
      if (!runner) {
        const error = `No runner registered for step "${step.name}"`;
        await this.markStep(step.id, AgentTaskStepStatus.FAILED, { error });
        return { ok: false, error, done: replies };
      }

      await this.prisma.agentTaskStep.update({
        where: { id: step.id },
        data: {
          status: AgentTaskStepStatus.RUNNING,
          attempts: { increment: 1 },
          startedAt: new Date(),
        },
      });

      try {
        const result = await runner.run(user, payload, task, step, { ...earlier });
        runner.verify(result);
        await this.markStep(step.id, AgentTaskStepStatus.COMPLETED, { result });
        earlier[step.name] = result;
        lastResult = result;
        this.pushReply(replies, runner.describe(result));
      } catch (err) {
        this.logger.warn(`Task ${task.id} step ${step.name} failed: ${err instanceof Error ? err.message : String(err)}`);
        // The refusal a runner threw on purpose goes to the person as it is; a database or
        // provider error's own words stay in the log above.
        const error = toolErrorForModel(err);
        await this.markStep(step.id, AgentTaskStepStatus.FAILED, { error });
        return { ok: false, error, done: replies };
      }
    }

    return { ok: true, reply: replies.join('\n'), result: lastResult };
  }

  /** A step with nothing to say (it had nothing to do) adds no line. */
  private pushReply(replies: string[], text: string): void {
    if (text.trim()) replies.push(text);
  }

  private describeSafely(runner: TaskStepRunner, result: unknown): string {
    try {
      return runner.describe(result);
    } catch {
      return `${runner.name} was done earlier.`;
    }
  }

  private async markStep(
    stepId: string,
    status: AgentTaskStepStatus,
    data: { result?: unknown; error?: string },
  ): Promise<void> {
    await this.prisma.agentTaskStep.update({
      where: { id: stepId },
      data: {
        status,
        ...(data.result !== undefined ? { result: data.result as Prisma.InputJsonValue } : {}),
        ...(data.error ? { error: data.error.slice(0, 500) } : {}),
        completedAt: new Date(),
      },
    });
  }
}
