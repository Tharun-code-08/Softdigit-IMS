import { AgentTaskStatus } from '@prisma/client';
import { AgentTaskService } from './agent-task.service';

function buildHarness() {
  const prisma = {
    agentTask: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(),
  };
  const service = new AgentTaskService(prisma as never);
  return { prisma, service };
}

describe('AgentTaskService lifecycle guards (PR-8, priority 7)', () => {
  it('approveTransition flips WAITING_APPROVAL→RUNNING exactly once (conditional update)', async () => {
    const { prisma, service } = buildHarness();
    // Simulate the two concurrent approve calls: the conditional updateMany
    // (WHERE status = WAITING_APPROVAL) can only match one row — first gets
    // count 1, the racing duplicate gets count 0.
    prisma.agentTask.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    expect(await service.approveTransition('t1', 'user-1')).toBe(true);
    expect(await service.approveTransition('t1', 'user-1')).toBe(false);

    // The guarded predicate is what makes concurrent approvals single-fire.
    expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
      where: { id: 't1', status: AgentTaskStatus.WAITING_APPROVAL },
      data: { status: AgentTaskStatus.RUNNING, approvedById: 'user-1', approvedAt: expect.any(Date) },
    });
  });

  it('cancel flips only a still-waiting task exactly once', async () => {
    const { prisma, service } = buildHarness();
    prisma.agentTask.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    expect(await service.cancel('t1', 'Rejected by user')).toBe(true);
    expect(await service.cancel('t1', 'Rejected by user')).toBe(false);
  });

  it('createDraft supersedes every other WAITING_APPROVAL draft atomically', async () => {
    const { prisma, service } = buildHarness();
    const created = {
      id: 't-new',
      taskNumber: 402,
      status: 'WAITING_APPROVAL',
      summary: '🛒 PO draft',
      payload: {},
      steps: [],
    };
    prisma.agentTask.create.mockResolvedValue(created);
    // The service uses the interactive transaction form: $transaction(cb(tx)).
    prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma));

    const task = await service.createDraft({
      companyId: 'c1',
      conversationId: 'conv-1',
      requestedById: 'u1',
      type: 'purchase.create_po',
      payload: {},
      summary: '🛒 PO draft',
      steps: ['purchase.create_po'],
    });

    expect(task.taskNumber).toBe(402);
    // Older pending drafts are cancelled INSIDE the same transaction: a lost
    // race here would leave two approvable drafts for one conversation.
    expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
      where: {
        conversationId: 'conv-1',
        status: AgentTaskStatus.WAITING_APPROVAL,
        id: { not: 't-new' },
      },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: 'Superseded by task #402' },
    });
  });

  it('never returns a superseded draft as pending', async () => {
    const { prisma, service } = buildHarness();
    prisma.agentTask.findFirst.mockResolvedValue(null);
    expect(await service.findPending('conv-1')).toBeNull();
    expect(prisma.agentTask.findFirst).toHaveBeenCalledWith({
      where: { conversationId: 'conv-1', status: AgentTaskStatus.WAITING_APPROVAL },
      orderBy: { createdAt: 'desc' },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
  });
});
