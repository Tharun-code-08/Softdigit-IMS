import { ForbiddenException } from '@nestjs/common';
import { AgentTaskStepStatus, type AgentTask, type AgentTaskStep } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { TaskExecutorService, type TaskStepRunner } from './task-executor.service';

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

function buildHarness() {
  const prisma = { agentTaskStep: { update: jest.fn().mockResolvedValue({}) } };
  const service = new TaskExecutorService(prisma as never);
  return { service, prisma };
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
    expect(outcome).toEqual({ ok: true, reply: 'reply-a\nreply-b', result: { ok: 2 } });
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
    expect(outcome).toEqual({ ok: false, error: 'An internal error stopped that lookup.', done: [] });
    expect(prisma.agentTaskStep.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: AgentTaskStepStatus.FAILED, error: 'An internal error stopped that lookup.' }),
      }),
    );
  });

  it('stops at the first failing step and reports the error', async () => {
    const { service } = buildHarness();
    service.registerRunner(runner({ name: 'a', run: jest.fn().mockRejectedValue(new Error('db down')) }));
    const runB = jest.fn();
    service.registerRunner(runner({ name: 'b', run: runB }));

    const outcome = await service.execute(
      user,
      task([step({ id: 's1', order: 1, name: 'a' }), step({ id: 's2', order: 2, name: 'b' })]),
    );
    expect(outcome).toEqual({ ok: false, error: 'An internal error stopped that lookup.', done: [] });
    expect(runB).not.toHaveBeenCalled();
  });

  it('fails cleanly when no runner is registered for a step', async () => {
    const { service } = buildHarness();
    const outcome = await service.execute(user, task([step({ name: 'ghost.step' })]));
    expect(outcome).toEqual({ ok: false, error: 'No runner registered for step "ghost.step"', done: [] });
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
    // A runner's own refusal (a Nest exception) is written for people and goes through unchanged.
    service.registerRunner(runner({ name: 'b', run: jest.fn().mockRejectedValue(new ForbiddenException('The supplier is closed.')) }));
    const outcome = await service.execute(user, task([step({ id: 's1', order: 1, name: 'a' }), step({ id: 's2', order: 2, name: 'b' })]));
    expect(outcome).toEqual({ ok: false, error: 'The supplier is closed.', done: ['✅ Added 3 products.'] });
    expect(prisma.agentTaskStep.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 's1' }, data: expect.objectContaining({ status: AgentTaskStepStatus.COMPLETED }) }));
  });

  it('collects what stops a draft from being approved, from the runners of the steps still to run', () => {
    const { service } = buildHarness();
    service.registerRunner(runner({ name: 'a', blockers: () => ['Line 1: price missing'] }));
    service.registerRunner(runner({ name: 'b', blockers: () => ['Line 1: price missing', 'Line 2: quantity missing'] }));
    service.registerRunner(runner({ name: 'c', blockers: () => ['already done, not counted'] }));
    const steps = [{ name: 'a', status: AgentTaskStepStatus.PENDING }, { name: 'b', status: AgentTaskStepStatus.PENDING }, { name: 'c', status: AgentTaskStepStatus.COMPLETED }];
    expect(service.blockersFor({ payload: {}, steps })).toEqual(['Line 1: price missing', 'Line 2: quantity missing']);
  });
});
