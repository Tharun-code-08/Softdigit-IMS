import { ConflictException } from '@nestjs/common';
import { AgentTaskStepStatus, type AgentTask, type AgentTaskStep } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { PreCommitTaskStepError, TaskExecutorService, type TaskStepRunner } from './task-executor.service';

const user = { id: 'u1', permissions: [] } as unknown as RequestUser;

function step(overrides: Partial<AgentTaskStep>): AgentTaskStep {
  return {
    id: 's1',
    taskId: 't1',
    order: 1,
    name: 'purchase.create_po',
    status: AgentTaskStepStatus.PENDING,
    attempts: 0,
    result: null,
    error: null,
    startedAt: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as AgentTaskStep;
}

function task(steps: AgentTaskStep[]): AgentTask & { steps: AgentTaskStep[] } {
  return {
    id: 't1',
    payload: { supplier: 'Acme' },
    steps,
  } as unknown as AgentTask & { steps: AgentTaskStep[] };
}

function buildHarness(options: { taskStepTimeoutMs?: string | number } = {}) {
  const prisma = { agentTaskStep: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
  const metrics = { recordTaskStepOutcome: jest.fn() };
  const config = { get: jest.fn((key: string) => key === 'AI_TASK_STEP_TIMEOUT_MS' ? options.taskStepTimeoutMs : undefined) };
  const service = new TaskExecutorService(prisma as never, metrics as never, config as never);
  return { service, prisma, metrics };
}

function runner(overrides: Partial<TaskStepRunner> = {}): TaskStepRunner {
  return {
    name: 'purchase.create_po',
    run: jest.fn().mockResolvedValue({ id: 'po1', poNumber: 'PO-1' }),
    verify: jest.fn(),
    describe: jest.fn().mockReturnValue('✅ done'),
    ...overrides,
  };
}

describe('TaskExecutorService', () => {
  it('rejects duplicate runner registration', () => {
    const { service } = buildHarness();
    service.registerRunner(runner());
    expect(() => service.registerRunner(runner())).toThrow(/already registered/);
  });

  it('executes pending steps in order and returns the describe() reply', async () => {
    const { service } = buildHarness();
    const calls: string[] = [];
    service.registerRunner(
      runner({
        name: 'a',
        run: jest.fn(async () => {
          calls.push('a');
          return { ok: 1 };
        }),
        describe: () => 'reply-a',
      }),
    );
    service.registerRunner(
      runner({
        name: 'b',
        run: jest.fn(async () => {
          calls.push('b');
          return { ok: 2 };
        }),
        describe: () => 'reply-b',
      }),
    );

    const outcome = await service.execute(
      user,
      task([step({ id: 's2', order: 2, name: 'b' }), step({ id: 's1', order: 1, name: 'a' })]),
    );

    expect(calls).toEqual(['a', 'b']);
    expect(outcome).toEqual({ ok: true, reply: 'reply-a\nreply-b', result: { ok: 2 }, outcomeUnknown: false, completedCount: 2 });
  });

  it('skips steps already COMPLETED (safe re-execution)', async () => {
    const { service } = buildHarness();
    const run = jest.fn().mockResolvedValue({ id: 'x' });
    service.registerRunner(runner({ name: 'a', run }));
    service.registerRunner(runner({ name: 'b', run: jest.fn().mockResolvedValue({}) }));

    await service.execute(
      user,
      task([
        step({ id: 's1', order: 1, name: 'a', status: AgentTaskStepStatus.COMPLETED }),
        step({ id: 's2', order: 2, name: 'b' }),
      ]),
    );
    expect(run).not.toHaveBeenCalled();
  });

  it('passes the task payload and step to the runner (idempotency key inputs)', async () => {
    const { service } = buildHarness();
    const run = jest.fn().mockResolvedValue({ id: 'po1' });
    service.registerRunner(runner({ run }));

    const t = task([step({})]);
    await service.execute(user, t);
    expect(run).toHaveBeenCalledWith(user, { supplier: 'Acme' }, t, t.steps[0], {});
  });

  it('fails the outcome when the verifier rejects the result', async () => {
    const { service, prisma } = buildHarness();
    service.registerRunner(
      runner({
        verify: () => {
          throw new Error('bad shape');
        },
      }),
    );

    const outcome = await service.execute(user, task([step({})]));
    // A plain Error is not written for a person (only the runners' refusals are), so the person is
    // told a general line and the real message stays in the server log.
    expect(outcome).toEqual({ ok: false, error: 'An internal error stopped that lookup.', done: [], outcomeUnknown: true, completedCount: 0 });
    expect(prisma.agentTaskStep.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 's1', status: { in: [AgentTaskStepStatus.RUNNING] } },
        data: expect.objectContaining({
          status: AgentTaskStepStatus.FAILED,
          error: 'An internal error stopped that lookup.',
          failureKind: 'verifier_failed',
          result: { id: 'po1', poNumber: 'PO-1' },
        }),
      }),
    );
  });

  it('stops at the first failing step and reports an explicit pre-commit error', async () => {
    const { service } = buildHarness();
    service.registerRunner(runner({ name: 'a', run: jest.fn().mockRejectedValue(new PreCommitTaskStepError('db down')) }));
    const runB = jest.fn();
    service.registerRunner(runner({ name: 'b', run: runB }));

    const outcome = await service.execute(
      user,
      task([step({ id: 's1', order: 1, name: 'a' }), step({ id: 's2', order: 2, name: 'b' })]),
    );
    expect(outcome).toEqual({ ok: false, error: 'db down', done: [], outcomeUnknown: false, completedCount: 0 });
    expect(runB).not.toHaveBeenCalled();
  });

  it('treats a post-commit runner exception as unknown even when it is a business exception', async () => {
    const { service, prisma } = buildHarness();
    const created: string[] = [];
    service.registerRunner(runner({
      run: jest.fn(async () => {
        created.push('po1');
        throw new ConflictException('PO created, but the follow-up failed.');
      }),
    }));

    const outcome = await service.execute(user, task([step({})]));

    expect(created).toEqual(['po1']);
    expect(outcome).toEqual({
      ok: false,
      error: 'PO created, but the follow-up failed.',
      done: [],
      outcomeUnknown: true,
      completedCount: 0,
    });
    expect(prisma.agentTaskStep.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: AgentTaskStepStatus.FAILED,
        failureKind: 'runner_outcome_unknown',
      }),
    }));
  });

  it('fails cleanly when no runner is registered for a step', async () => {
    const { service } = buildHarness();
    const outcome = await service.execute(user, task([step({ name: 'ghost.step' })]));
    expect(outcome).toEqual({ ok: false, error: 'No runner registered for step "ghost.step"', done: [], outcomeUnknown: false, completedCount: 0 });
  });

  it('hands each step the results of the steps before it, also those finished on an earlier attempt', async () => {
    const { service } = buildHarness();
    const seen: Array<Record<string, unknown>> = [];
    service.registerRunner(runner({ name: 'a', run: jest.fn().mockResolvedValue({ ids: [1] }) }));
    service.registerRunner(runner({ name: 'b', run: jest.fn(async (_u, _p, _t, _s, earlier) => { seen.push({ ...earlier }); return { po: 'PO-1' }; }) }));
    service.registerRunner(runner({ name: 'c', run: jest.fn(async (_u, _p, _t, _s, earlier) => { seen.push({ ...earlier }); return {}; }) }));
    await service.execute(user, task([step({ id: 's1', order: 1, name: 'a' }), step({ id: 's2', order: 2, name: 'b' }), step({ id: 's3', order: 3, name: 'c' })]));
    expect(seen).toEqual([{ a: { ids: [1] } }, { a: { ids: [1] }, b: { po: 'PO-1' } }]);

    // A retry: step a finished before and its stored result is what b gets.
    seen.length = 0;
    await service.execute(user, task([step({ id: 's1', order: 1, name: 'a', status: AgentTaskStepStatus.COMPLETED, result: { ids: [9] } as never }), step({ id: 's2', order: 2, name: 'b' })]));
    expect(seen[0]).toEqual({ a: { ids: [9] } });
  });

  it('reports what the finished steps did when a later step fails, and keeps them done', async () => {
    const { service, prisma } = buildHarness();
    service.registerRunner(runner({ name: 'a', run: jest.fn().mockResolvedValue({}), describe: () => '✅ Added 3 products.' }));
    // A runner's explicit pre-commit refusal is written for people and goes through unchanged.
    service.registerRunner(runner({ name: 'b', run: jest.fn().mockRejectedValue(new PreCommitTaskStepError('The supplier is closed.')) }));
    const outcome = await service.execute(user, task([step({ id: 's1', order: 1, name: 'a' }), step({ id: 's2', order: 2, name: 'b' })]));
    expect(outcome).toEqual({ ok: false, error: 'The supplier is closed.', done: ['✅ Added 3 products.'], outcomeUnknown: false, completedCount: 1 });
    expect(prisma.agentTaskStep.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1', status: { in: [AgentTaskStepStatus.RUNNING] } }, data: expect.objectContaining({ status: AgentTaskStepStatus.COMPLETED }) }));
  });

  it('classifies completion-persistence failure as unknown and preserves result evidence', async () => {
    const { service, prisma } = buildHarness();
    prisma.agentTaskStep.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error('db down'))
      .mockResolvedValueOnce({ count: 1 });
    service.registerRunner(runner());

    const outcome = await service.execute(user, task([step({})]));

    expect(outcome).toEqual({ ok: false, error: 'An internal error stopped that lookup.', done: [], outcomeUnknown: true, completedCount: 0 });
    expect(prisma.agentTaskStep.updateMany).toHaveBeenCalledTimes(3);
    expect(prisma.agentTaskStep.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: 's1', status: { in: [AgentTaskStepStatus.RUNNING] } },
      data: expect.objectContaining({
        status: AgentTaskStepStatus.FAILED,
        failureKind: 'completion_persistence_failed',
        result: { id: 'po1', poNumber: 'PO-1' },
      }),
    }));
  });

  it('does not change a successful step when describe throws', async () => {
    const { service, prisma } = buildHarness();
    service.registerRunner(runner({
      describe: () => {
        throw new Error('bad description');
      },
    }));

    const outcome = await service.execute(user, task([step({})]));

    expect(outcome).toEqual({ ok: true, reply: 'purchase.create_po completed.', result: { id: 'po1', poNumber: 'PO-1' }, outcomeUnknown: false, completedCount: 1 });
    expect(prisma.agentTaskStep.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.agentTaskStep.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: AgentTaskStepStatus.COMPLETED, error: null, failureKind: null }),
    }));
  });

  it('counts silent completed steps independently of human-readable done lines', async () => {
    const { service } = buildHarness();
    service.registerRunner(runner({ name: 'a', describe: () => '' }));
    service.registerRunner(runner({ name: 'b', describe: () => '' }));
    service.registerRunner(runner({ name: 'c', run: jest.fn().mockRejectedValue(new PreCommitTaskStepError('stop')) }));

    const outcome = await service.execute(user, task([
      step({ id: 's1', order: 1, name: 'a', status: AgentTaskStepStatus.COMPLETED }),
      step({ id: 's2', order: 2, name: 'b' }),
      step({ id: 's3', order: 3, name: 'c' }),
    ]));

    expect(outcome).toEqual({ ok: false, error: 'stop', done: [], outcomeUnknown: false, completedCount: 2 });
  });

  it('uses conditional lifecycle transitions and clears stale step metadata', async () => {
    const { service, prisma } = buildHarness();
    service.registerRunner(runner());

    await service.execute(user, task([step({ status: AgentTaskStepStatus.FAILED, error: 'old', failureKind: 'verifier_failed', completedAt: new Date() })]));

    expect(prisma.agentTaskStep.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { id: 's1', status: { in: [AgentTaskStepStatus.PENDING, AgentTaskStepStatus.FAILED] } },
      data: expect.objectContaining({ status: AgentTaskStepStatus.RUNNING, error: null, failureKind: null, completedAt: null }),
    }));
    expect(prisma.agentTaskStep.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 's1', status: { in: [AgentTaskStepStatus.RUNNING] } },
      data: expect.objectContaining({ status: AgentTaskStepStatus.COMPLETED, error: null, failureKind: null }),
    }));
  });

  it('collects what stops a draft from being approved, from the runners of the steps still to run', () => {
    const { service } = buildHarness();
    service.registerRunner(runner({ name: 'a', blockers: () => ['Line 1: price missing'] }));
    service.registerRunner(runner({ name: 'b', blockers: () => ['Line 1: price missing', 'Line 2: quantity missing'] }));
    service.registerRunner(runner({ name: 'c', blockers: () => ['already done, not counted'] }));
    const steps = [{ name: 'a', status: AgentTaskStepStatus.PENDING }, { name: 'b', status: AgentTaskStepStatus.PENDING }, { name: 'c', status: AgentTaskStepStatus.COMPLETED }];
    expect(service.blockersFor({ payload: {}, steps })).toEqual(['Line 1: price missing', 'Line 2: quantity missing']);
  });

  describe('runner wait timeout', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('uses the 120-second default, marks the outcome unknown, and stops later steps', async () => {
      const { service, prisma, metrics } = buildHarness();
      const runA = jest.fn(() => new Promise<never>(() => {}));
      const runB = jest.fn();
      service.registerRunner(runner({ name: 'a', run: runA }));
      service.registerRunner(runner({ name: 'b', run: runB }));

      const executing = service.execute(user, task([
        step({ id: 's1', order: 1, name: 'a' }),
        step({ id: 's2', order: 2, name: 'b' }),
      ]));
      await Promise.resolve();
      expect(runA).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(119_999);
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      const outcome = await executing;

      const error = 'Step "a" timed out after 120000 ms; the operation may still be running and its outcome is unknown.';
      expect(outcome).toEqual({ ok: false, error, done: [], outcomeUnknown: true, completedCount: 0 });
      expect(prisma.agentTaskStep.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: AgentTaskStepStatus.FAILED, error, failureKind: 'timeout' }),
      }));
      expect(metrics.recordTaskStepOutcome).toHaveBeenCalledWith('unknown');
      expect(runB).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('observes a late runner rejection without changing the saved timeout', async () => {
      const { service, prisma } = buildHarness({ taskStepTimeoutMs: 50 });
      let rejectRun!: (reason?: unknown) => void;
      service.registerRunner(runner({
        run: jest.fn(() => new Promise<never>((_, reject) => { rejectRun = reject; })),
      }));
      const unhandled = jest.fn();

      const executing = service.execute(user, task([step({})]));
      await Promise.resolve();
      await jest.advanceTimersByTimeAsync(50);
      expect((await executing).outcomeUnknown).toBe(true);
      expect(prisma.agentTaskStep.updateMany).toHaveBeenCalledTimes(2);

      process.on('unhandledRejection', unhandled);
      try {
        rejectRun(new Error('late runner failure'));
        await jest.advanceTimersByTimeAsync(0);
        expect(unhandled).not.toHaveBeenCalled();
        expect(prisma.agentTaskStep.updateMany).toHaveBeenCalledTimes(2);
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('clears the wait timer on success and preserves verification and results', async () => {
      const { service, metrics } = buildHarness();
      const verify = jest.fn();
      service.registerRunner(runner({ verify, describe: () => 'created' }));

      const outcome = await service.execute(user, task([step({})]));

      expect(outcome).toEqual({
        ok: true,
        reply: 'created',
        result: { id: 'po1', poNumber: 'PO-1' },
        outcomeUnknown: false,
        completedCount: 1,
      });
      expect(verify).toHaveBeenCalledWith({ id: 'po1', poNumber: 'PO-1' });
      expect(metrics.recordTaskStepOutcome).toHaveBeenCalledWith('success');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('uses a configured timeout value', async () => {
      const { service } = buildHarness({ taskStepTimeoutMs: '2500' });
      service.registerRunner(runner({ run: jest.fn(() => new Promise<never>(() => {})) }));

      const executing = service.execute(user, task([step({})]));
      await Promise.resolve();
      await jest.advanceTimersByTimeAsync(2_499);
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(1);

      expect(await executing).toEqual(expect.objectContaining({
        ok: false,
        error: 'Step "purchase.create_po" timed out after 2500 ms; the operation may still be running and its outcome is unknown.',
        outcomeUnknown: true,
      }));
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
