import type { UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { AgentTaskWithSteps } from './agent-task.service';
import { TaskFlowService, TASK_REPLIES } from './task-flow.service';

const link = { id: 'link-1', userId: 'u1', companyId: 'c1' } as UserChannelLink;

const requestUser = {
  id: 'u1',
  permissions: ['purchase_order:create'],
} as unknown as RequestUser;

const pending = {
  id: 't1',
  taskNumber: 421,
  type: 'purchase.create_po',
  summary: 'PO draft summary',
  steps: [],
} as unknown as AgentTaskWithSteps;

function buildHarness() {
  const registry = new ToolRegistry();
  registry.register({
    name: 'create_purchase_order',
    id: 'purchase.create_po',
    description: 'draft',
    inputSchema: { type: 'object' },
    requiredPermission: 'purchase_order:create',
    featureFlag: 'purchase',
    handler: jest.fn(),
  });
  const links = { buildRequestUser: jest.fn().mockResolvedValue(requestUser) };
  const tasks = {
    approveTransition: jest.fn().mockResolvedValue(true),
    cancel: jest.fn().mockResolvedValue(true),
    complete: jest.fn().mockResolvedValue(undefined),
    fail: jest.fn().mockResolvedValue(undefined),
    retryTransition: jest.fn().mockResolvedValue(true),
  };
  const executor = {
    execute: jest.fn().mockResolvedValue({ ok: true, reply: '✅ PO created', result: { id: 'po1' } }),
    blockersFor: jest.fn().mockReturnValue([]),
  };
  const service = new TaskFlowService(links as never, tasks as never, executor as never, registry);
  return { service, links, tasks, executor };
}

describe('TaskFlowService.handleDecision', () => {
  it('never approves a money draft by text: it can only be approved in the app (AI-4)', async () => {
    const h = buildHarness();
    const registry = (h.service as unknown as { registry: ToolRegistry }).registry;
    registry.register({ name: 'record_customer_payment', id: 'payments.record_customer_payment', description: 'd', inputSchema: { type: 'object' }, featureFlag: 'sales', stepUp: true, handler: jest.fn() });
    const money = { ...pending, type: 'payments.record_customer_payment' } as AgentTaskWithSteps;
    await expect(h.service.handleDecision(link, money, 'approve')).resolves.toBe(TASK_REPLIES.approveInApp(421));
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
    // Cancelling it by text still works.
    await expect(h.service.handleDecision(link, money, 'cancel')).resolves.toBe(TASK_REPLIES.cancelled(421));
  });

  it('returns null for non-decisions so the edit path can take over', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'change qty to 25')).resolves.toBeNull();
    expect(h.executor.execute).not.toHaveBeenCalled();
    expect(h.tasks.cancel).not.toHaveBeenCalled();
  });

  it('approve: transitions, executes, completes, and returns the runner reply', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe('✅ PO created');
    expect(h.tasks.approveTransition).toHaveBeenCalledWith('t1', 'u1');
    expect(h.executor.execute).toHaveBeenCalledWith(requestUser, pending);
    expect(h.tasks.complete).toHaveBeenCalledWith('t1', { id: 'po1' });
  });

  it('a decision naming another task does not act on the pending one', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'approve #400')).resolves.toBe(
      TASK_REPLIES.staleDecision(400, 421),
    );
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('a decision naming the pending task proceeds', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'approve #421')).resolves.toBe('✅ PO created');
  });

  it('double-approve: second transition fails → no second execution', async () => {
    const h = buildHarness();
    h.tasks.approveTransition.mockResolvedValue(false);
    await expect(h.service.handleDecision(link, pending, 'yes')).resolves.toBe(
      TASK_REPLIES.alreadyDecided(421),
    );
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('re-checks the permission at approval time and cancels when it was revoked', async () => {
    const h = buildHarness();
    h.links.buildRequestUser.mockResolvedValue({ ...requestUser, permissions: [] });
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(
      TASK_REPLIES.permissionLost(421, 'purchase_order:create'),
    );
    expect(h.tasks.cancel).toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('refuses when the linked account went inactive', async () => {
    const h = buildHarness();
    h.links.buildRequestUser.mockResolvedValue(null);
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(
      TASK_REPLIES.accountInactive,
    );
  });

  it('execution failure marks the task FAILED and replies with the reason', async () => {
    const h = buildHarness();
    h.executor.execute.mockResolvedValue({ ok: false, error: 'Supplier blocked', done: [] });
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(
      TASK_REPLIES.failed(421, 'Supplier blocked'),
    );
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'Supplier blocked');
    expect(h.tasks.complete).not.toHaveBeenCalled();
  });

  it('reject cancels the pending task', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'cancel')).resolves.toBe(
      TASK_REPLIES.cancelled(421),
    );
    expect(h.tasks.cancel).toHaveBeenCalledWith('t1', 'Rejected by user');
  });
});

describe('TaskFlowService: drafts with several steps', () => {
  it('keeps a draft waiting, and runs nothing, while something in it still has to be fixed', async () => {
    const h = buildHarness();
    h.executor.blockersFor.mockReturnValue(['Line 2 (Tea): the quantity is missing']);
    const out = await h.service.approveAs(requestUser, pending);
    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.needsFixing(421, ['Line 2 (Tea): the quantity is missing']) });
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('says what was done and what was not when a later step fails, instead of "nothing was created"', async () => {
    const h = buildHarness();
    h.executor.execute.mockResolvedValue({ ok: false, error: 'Plan limit reached', done: ['✅ Added 3 products.'] });
    const out = await h.service.approveAs(requestUser, pending);
    expect(out.ok).toBe(false);
    expect(out.reply).toContain('✅ Added 3 products.');
    expect(out.reply).toContain('Plan limit reached');
    expect(out.reply).toContain('stays done');
    expect(out.reply).not.toContain('Nothing was created');
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'Plan limit reached');
    // A first step that fails still says nothing was created.
    h.executor.execute.mockResolvedValue({ ok: false, error: 'db down', done: [] });
    expect((await h.service.approveAs(requestUser, pending)).reply).toBe(TASK_REPLIES.failed(421, 'db down'));
  });

  it('retries a failed task from where it stopped, once', async () => {
    const h = buildHarness();
    const out = await h.service.retryAs(requestUser, pending);
    expect(out).toEqual({ ok: true, reply: '✅ PO created', result: { id: 'po1' } });
    expect(h.tasks.retryTransition).toHaveBeenCalledWith('t1', 'u1');
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    h.tasks.retryTransition.mockResolvedValue(false);
    expect((await h.service.retryAs(requestUser, pending)).reply).toBe(TASK_REPLIES.notFailed(421));
  });

  it('checks the extra permissions a draft needs, at approval time', async () => {
    const h = buildHarness();
    const needs = { ...pending, payload: { requires: ['product:create'] } } as unknown as AgentTaskWithSteps;
    const out = await h.service.approveAs(requestUser, needs);
    expect(out.reply).toBe(TASK_REPLIES.permissionLost(421, 'product:create'));
    expect(h.tasks.cancel).toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
    await expect(h.service.approveAs({ ...requestUser, permissions: ['purchase_order:create', 'product:create'] } as RequestUser, needs)).resolves.toMatchObject({ ok: true });
  });
});

describe('TaskFlowService.decide: the same decisions, with what an approval made', () => {
  it('an approval that ran gives its reply and its result, so what it made can be sent', async () => {
    const h = buildHarness();
    await expect(h.service.decide(link, pending, 'approve')).resolves.toEqual({ reply: '✅ PO created', result: { id: 'po1' } });
  });

  it('an approval that failed, was refused or was stale gives a reply and no result', async () => {
    const failed = buildHarness();
    failed.executor.execute.mockResolvedValue({ ok: false, error: 'boom', done: [] });
    const out = await failed.service.decide(link, pending, 'approve');
    expect(out).toEqual({ reply: TASK_REPLIES.failed(421, 'boom') });
    expect(out).not.toHaveProperty('result');

    const lost = buildHarness();
    lost.tasks.approveTransition.mockResolvedValue(false);
    expect(await lost.service.decide(link, pending, 'approve')).not.toHaveProperty('result');

    const stale = buildHarness();
    await expect(stale.service.decide(link, pending, 'approve #400')).resolves.toEqual({ reply: TASK_REPLIES.staleDecision(400, 421) });
  });

  it('a cancel, a money draft and a non-decision give no result', async () => {
    const h = buildHarness();
    await expect(h.service.decide(link, pending, 'cancel')).resolves.toEqual({ reply: TASK_REPLIES.cancelled(421) });
    await expect(h.service.decide(link, pending, 'change qty to 25')).resolves.toBeNull();
    h.links.buildRequestUser.mockResolvedValue(null);
    await expect(h.service.decide(link, pending, 'approve')).resolves.toEqual({ reply: TASK_REPLIES.accountInactive });
  });

  it('handleDecision is the same answer as text', async () => {
    const h = buildHarness();
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe('✅ PO created');
  });
});
