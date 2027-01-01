import { ConflictException } from '@nestjs/common';
import { AgentTaskStepStatus, type UserChannelLink } from '@prisma/client';
import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import { ToolRegistry } from '../ai/tools/tool-registry';
import type { AgentTaskWithSteps } from './agent-task.service';
import { TaskExecutorService } from './task-executor.service';
import { TaskFlowService, TASK_REPLIES } from './task-flow.service';

const link = { id: 'link-1', userId: 'u1', companyId: 'c1' } as UserChannelLink;

const requestUser = {
  id: 'u1',
  companyId: 'c1',
  shopId: 's1',
  permissions: ['purchase_order:create'],
} as unknown as RequestUser;

const pending = {
  id: 't1',
  taskNumber: 421,
  companyId: 'c1',
  requestedById: 'u1',
  type: 'purchase.create_po',
  summary: 'PO draft summary',
  payload: { supplier: 'Acme' },
  outcomeUnknown: false,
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
    requiredModule: 'purchase-orders',
    handler: jest.fn(),
  });
  const links = { buildRequestUser: jest.fn().mockResolvedValue(requestUser) };
  const tasks = {
    approveTransition: jest.fn().mockResolvedValue(true),
    cancel: jest.fn().mockResolvedValue(true),
    complete: jest.fn().mockResolvedValue(true),
    fail: jest.fn().mockResolvedValue(true),
    retryTransition: jest.fn().mockResolvedValue(true),
  };
  const executor = {
    execute: jest.fn().mockResolvedValue({ ok: true, reply: '✅ PO created', result: { id: 'po1' }, outcomeUnknown: false, completedCount: 1 }),
    blockersFor: jest.fn().mockReturnValue([]),
  };
  const settings = {
    forCompany: jest.fn().mockResolvedValue({ featureFlags: { stock: true, sales: true, purchase: true } }),
  };
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  const service = new TaskFlowService(links as never, tasks as never, executor as never, registry, settings as never, modules as never);
  return { service, links, tasks, executor, registry, settings, modules };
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
    expect(h.tasks.approveTransition).toHaveBeenCalledWith('t1', 'u1', { supplier: 'Acme' });
    expect(h.executor.execute).toHaveBeenCalledWith(
      { ...requestUser, routePermissions: { all: ['purchase_order:create'], any: [] } },
      pending,
    );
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

  it('a payload mismatch blocks the CAS transition and execution', async () => {
    const h = buildHarness();
    h.tasks.approveTransition.mockResolvedValue(false);

    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(TASK_REPLIES.alreadyDecided(421));

    expect(h.tasks.approveTransition).toHaveBeenCalledWith('t1', 'u1', pending.payload);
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

  it('re-checks the AI feature flag at approval time when it was disabled after drafting', async () => {
    const h = buildHarness();
    h.settings.forCompany.mockResolvedValue({ featureFlags: { purchase: false } });

    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(
      TASK_REPLIES.decisionDisabled(421, 'AI feature purchase'),
    );

    expect(h.settings.forCompany).toHaveBeenCalledWith('c1');
    expect(h.tasks.cancel).toHaveBeenCalledWith('t1', 'AI feature purchase disabled at approval');
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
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
    h.executor.execute.mockResolvedValue({ ok: false, error: 'Supplier blocked', done: [], outcomeUnknown: false, completedCount: 0 });
    await expect(h.service.handleDecision(link, pending, 'approve')).resolves.toBe(
      TASK_REPLIES.failed(421, 'Supplier blocked'),
    );
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'Supplier blocked', false);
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
    h.executor.execute.mockResolvedValue({ ok: false, error: 'Plan limit reached', done: ['✅ Added 3 products.'], outcomeUnknown: false, completedCount: 1 });
    const out = await h.service.approveAs(requestUser, pending);
    expect(out.ok).toBe(false);
    expect(out.reply).toContain('✅ Added 3 products.');
    expect(out.reply).toContain('Plan limit reached');
    expect(out.reply).toContain('stays done');
    expect(out.reply).not.toContain('Nothing was created');
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'Plan limit reached', false);
    // A first step that fails still says nothing was created.
    h.executor.execute.mockResolvedValue({ ok: false, error: 'db down', done: [], outcomeUnknown: false, completedCount: 0 });
    expect((await h.service.approveAs(requestUser, pending)).reply).toBe(TASK_REPLIES.failed(421, 'db down'));
  });

  it('blocks approval when the required module was disabled after drafting', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockResolvedValue(false);

    const out = await h.service.approveAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'purchase-orders');
    expect(h.tasks.cancel).toHaveBeenCalledWith('t1', 'module purchase-orders disabled at approval');
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('checks the approved payload shop instead of the user shop at approval', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockImplementation(async (_companyId, shopId) => shopId === 's1');
    const targeted = { ...pending, payload: { shopId: 's2' } } as unknown as AgentTaskWithSteps;

    const out = await h.service.approveAs(requestUser, targeted);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenCalledTimes(1);
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's2', 'purchase-orders');
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('checks a reading draft nested operation shop instead of the user shop at approval', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockImplementation(async (_companyId, shopId) => shopId === 's1');
    const reading = { ...pending, payload: { shop: { id: 's2' } } } as unknown as AgentTaskWithSteps;

    const out = await h.service.approveAs(requestUser, reading);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenCalledTimes(1);
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's2', 'purchase-orders');
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('checks a reading draft nested operation shop instead of the user shop at retry', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockImplementation(async (_companyId, shopId) => shopId === 's1');
    const reading = { ...pending, payload: { shop: { id: 's2' } } } as unknown as AgentTaskWithSteps;

    const out = await h.service.retryAs(requestUser, reading);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenCalledTimes(1);
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's2', 'purchase-orders');
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('checks both unique transfer endpoints and blocks either disabled shop', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockImplementation(async (_companyId, shopId) => shopId === 's1');
    const transfer = {
      ...pending,
      payload: { fromShopId: 's1', toShopId: 's2', shopId: 's1' },
    } as unknown as AgentTaskWithSteps;

    const out = await h.service.approveAs(requestUser, transfer);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenNthCalledWith(1, 'c1', 's1', 'purchase-orders');
    expect(h.modules.isEnabled).toHaveBeenNthCalledWith(2, 'c1', 's2', 'purchase-orders');
    expect(h.modules.isEnabled).toHaveBeenCalledTimes(2);
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('blocks retry when the AI feature flag was disabled after drafting', async () => {
    const h = buildHarness();
    h.settings.forCompany.mockResolvedValue({ featureFlags: { purchase: false } });

    const out = await h.service.retryAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'AI feature purchase') });
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('blocks retry when the required module was disabled after drafting', async () => {
    const h = buildHarness();
    h.modules.isEnabled.mockResolvedValue(false);

    const out = await h.service.retryAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.decisionDisabled(421, 'module purchase-orders') });
    expect(h.modules.isEnabled).toHaveBeenCalledWith('c1', 's1', 'purchase-orders');
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it.each(['approveAs', 'retryAs'] as const)('%s refuses a task from another company without changing it', async (method) => {
    const h = buildHarness();

    const out = await h.service[method]({ ...requestUser, companyId: 'c2' } as RequestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.notAvailable(421) });
    expect(h.tasks.cancel).not.toHaveBeenCalled();
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it.each(['approveAs', 'retryAs'] as const)('%s refuses another requester\'s task without changing it', async (method) => {
    const h = buildHarness();

    const out = await h.service[method]({ ...requestUser, id: 'u2' } as RequestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.notAvailable(421) });
    expect(h.tasks.cancel).not.toHaveBeenCalled();
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('retries a failed task from where it stopped, once', async () => {
    const h = buildHarness();
    const out = await h.service.retryAs(requestUser, pending);
    expect(out).toEqual({ ok: true, reply: '✅ PO created', result: { id: 'po1' } });
    expect(h.tasks.retryTransition).toHaveBeenCalledWith('t1', 'u1');
    expect(h.executor.execute).toHaveBeenCalledWith(
      { ...requestUser, routePermissions: { all: ['purchase_order:create'], any: [] } },
      pending,
    );
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    h.tasks.retryTransition.mockResolvedValue(false);
    expect((await h.service.retryAs(requestUser, pending)).reply).toBe(TASK_REPLIES.notFailed(421));
  });

  it('persists and reports unknown outcomes without claiming nothing was created or inviting retry', async () => {
    const h = buildHarness();
    h.executor.execute.mockResolvedValue({ ok: false, error: 'Verifier failed', done: [], outcomeUnknown: true, completedCount: 0 });

    const out = await h.service.approveAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.unknown(421, 'Verifier failed') });
    expect(out.reply).not.toContain('Nothing was created');
    expect(out.reply).not.toContain('Say *retry*');
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'Verifier failed', true);
  });

  it('neither claims a clean failure nor permits blind retry when a committed runner throws', async () => {
    const h = buildHarness();
    const prisma = { agentTaskStep: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const executor = new TaskExecutorService(prisma as never);
    const created: string[] = [];
    executor.registerRunner({
      name: 'purchase.create_po',
      run: jest.fn(async () => {
        created.push('po1');
        throw new ConflictException('PO created, but post-processing failed.');
      }),
      verify: jest.fn(),
      describe: jest.fn(),
    });
    const service = new TaskFlowService(h.links as never, h.tasks as never, executor, h.registry, h.settings as never, h.modules as never);
    const executable = {
      ...pending,
      steps: [{ id: 'step-1', name: 'purchase.create_po', order: 1, status: AgentTaskStepStatus.PENDING }],
    } as unknown as AgentTaskWithSteps;

    const out = await service.approveAs(requestUser, executable);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.unknown(421, 'PO created, but post-processing failed.') });
    expect(out.reply).not.toContain('Nothing was created');
    expect(out.reply).not.toContain('Say *retry*');
    expect(created).toEqual(['po1']);
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'PO created, but post-processing failed.', true);

    const retry = await service.retryAs(requestUser, { ...executable, outcomeUnknown: true } as AgentTaskWithSteps);

    expect(retry).toEqual({ ok: false, reply: TASK_REPLIES.unknownRetry(421) });
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(created).toEqual(['po1']);
  });

  it('uses partial wording for silent completed steps', async () => {
    const h = buildHarness();
    h.executor.execute.mockResolvedValue({ ok: false, error: 'next failed', done: [], outcomeUnknown: false, completedCount: 2 });

    const out = await h.service.approveAs(requestUser, pending);

    expect(out.reply).toBe(TASK_REPLIES.partlyFailedSilent(421, 2, 'next failed'));
    expect(out.reply).toContain('stopped partway');
    expect(out.reply).toContain('Say *retry*');
    expect(out.reply).not.toContain('Nothing was created');
  });

  it('refuses to retry a task whose outcome is unknown', async () => {
    const h = buildHarness();
    const unknown = { ...pending, outcomeUnknown: true } as AgentTaskWithSteps;

    const out = await h.service.retryAs(requestUser, unknown);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.unknownRetry(421) });
    expect(h.tasks.retryTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('persists an unexpected executor exception as an unknown outcome', async () => {
    const h = buildHarness();
    h.executor.execute.mockRejectedValue(new Error('executor crashed'));

    const out = await h.service.approveAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.unknown(421, 'An internal error stopped that lookup.') });
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'An internal error stopped that lookup.', true);
  });

  it('persists a completion-finalization exception as unknown and returns no result', async () => {
    const h = buildHarness();
    h.tasks.complete.mockRejectedValue(new Error('db down'));

    const out = await h.service.approveAs(requestUser, pending);

    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.unknown(421, 'An internal error stopped that lookup.') });
    expect(h.tasks.fail).toHaveBeenCalledWith('t1', 'An internal error stopped that lookup.', true);
    expect(out).not.toHaveProperty('result');
  });

  it('does not claim completion when the conditional terminal transition did not occur', async () => {
    const h = buildHarness();
    h.tasks.complete.mockResolvedValue(false);

    const out = await h.service.approveAs(requestUser, pending);

    expect(out.ok).toBe(false);
    expect(out.reply).toContain('unknown outcome');
    expect(out).not.toHaveProperty('result');
  });

  it('checks the extra permissions a draft needs at approval time, including wildcard access', async () => {
    const h = buildHarness();
    const needs = { ...pending, payload: { requires: ['product:write'] } } as unknown as AgentTaskWithSteps;
    const out = await h.service.approveAs(requestUser, needs);
    expect(out.reply).toBe(TASK_REPLIES.permissionLost(421, 'product:write'));
    expect(h.tasks.cancel).toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();

    await expect(h.service.approveAs({ ...requestUser, permissions: ['*'] } as RequestUser, needs)).resolves.toMatchObject({ ok: true });
    expect(h.executor.execute).toHaveBeenCalledWith(
      expect.objectContaining({ routePermissions: { all: ['purchase_order:create', 'product:write'], any: [] } }),
      needs,
    );
  });

  it('narrows shop scope by both the primary and extra route permissions when executing', async () => {
    const h = buildHarness();
    const actor = {
      ...requestUser,
      role: 'SHOP_USER',
      permissions: ['purchase_order:create', 'product:write'],
      accessibleShopIds: ['s1', 's2'],
      shopPermissions: { s2: ['purchase_order:create'] },
    } as RequestUser;
    const needs = { ...pending, payload: { requires: ['product:write'] } } as unknown as AgentTaskWithSteps;

    await h.service.approveAs(actor, needs);

    const executionUser = h.executor.execute.mock.calls[0][0] as RequestUser;
    expect(executionUser.routePermissions).toEqual({ all: ['purchase_order:create', 'product:write'], any: [] });
    expect(accessibleShopIds(executionUser)).toEqual(['s1']);
  });
});

describe('TaskFlowService.decide: the same decisions, with what an approval made', () => {
  it('an approval that ran gives its reply and its result, so what it made can be sent', async () => {
    const h = buildHarness();
    await expect(h.service.decide(link, pending, 'approve')).resolves.toEqual({ reply: '✅ PO created', result: { id: 'po1' } });
  });

  it('an approval that failed, was refused or was stale gives a reply and no result', async () => {
    const failed = buildHarness();
    failed.executor.execute.mockResolvedValue({ ok: false, error: 'boom', done: [], outcomeUnknown: false, completedCount: 0 });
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

describe('TaskFlowService: the last look before a draft runs', () => {
  const filled = { supplier: 'Acme', remarks: 'x' };
  const withStore = (saved = true) => {
    const h = buildHarness();
    return { ...h, replacePayload: Object.assign(h.tasks, { replacePayload: jest.fn().mockResolvedValue(saved) }).replacePayload };
  };

  it('leaves a refused draft waiting', async () => {
    const h = withStore();
    const out = await h.service.approveAs(requestUser, pending, async () => ({ refused: 'Needs a value' }));
    expect(out).toEqual({ ok: false, reply: 'Needs a value' });
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });

  it('saves what was filled in before it moves the draft on, and runs that', async () => {
    const h = withStore();
    await h.service.approveAs(requestUser, pending, async () => ({ payload: filled }));
    expect(h.replacePayload).toHaveBeenCalledWith('t1', { supplier: 'Acme' }, filled);
    expect(h.replacePayload.mock.invocationCallOrder[0]!).toBeLessThan(h.tasks.approveTransition.mock.invocationCallOrder[0]!);
    expect(h.tasks.approveTransition).toHaveBeenCalledWith('t1', 'u1', filled);
    expect(h.executor.execute).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: filled }));
  });

  it('runs nothing when the draft changed in the meantime', async () => {
    const h = withStore(false);
    const out = await h.service.approveAs(requestUser, pending, async () => ({ payload: filled }));
    expect(out).toEqual({ ok: false, reply: TASK_REPLIES.alreadyDecided(421) });
    expect(h.tasks.approveTransition).not.toHaveBeenCalled();
    expect(h.executor.execute).not.toHaveBeenCalled();
  });
});
