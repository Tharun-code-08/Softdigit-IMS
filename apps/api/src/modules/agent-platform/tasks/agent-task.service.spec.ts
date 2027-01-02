import { ConflictException } from '@nestjs/common';
import { AgentTaskStatus, type Prisma } from '@prisma/client';
import { AgentTaskService, type CreateDraftInput } from './agent-task.service';

function build() {
  const agentTask = {
    findFirst: jest.fn().mockResolvedValue(null),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 't1', taskNumber: 5, steps: [], ...data })),
  };
  const tx = {
    agentTask,
    conversation: { findUnique: jest.fn().mockResolvedValue({ userChannelLinkId: 'l1' }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
  };
  const prisma = { agentTask, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { service: new AgentTaskService(prisma as never), agentTask };
}

const draft: CreateDraftInput = {
  companyId: 'c1',
  conversationId: 'conv-1',
  requestedById: 'u1',
  type: 'purchase.create_po',
  payload: { supplier: 'Acme', lines: [{ sku: 'A', quantity: 2 }] },
  summary: 'PO draft',
  steps: ['purchase.create_po'],
};

describe('AgentTaskService lifecycle reliability', () => {
  it('binds approval to status, expiry and exact payload equality', async () => {
    const { service, agentTask } = build();

    await expect(service.approveTransition('t1', 'u2', draft.payload as Prisma.InputJsonValue)).resolves.toBe(true);

    expect(agentTask.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 't1',
        status: AgentTaskStatus.WAITING_APPROVAL,
        payload: { equals: draft.payload },
      }),
      data: expect.objectContaining({ status: AgentTaskStatus.RUNNING, outcomeUnknown: false }),
    }));
  });

  it('persists turn and reading provenance with a new draft', async () => {
    const { service, agentTask } = build();

    await service.createDraft({ ...draft, originTurnId: 'turn-1', originReadingId: 'reading-1' });

    expect(agentTask.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ originTurnId: 'turn-1', originReadingId: 'reading-1' }),
    }));
  });

  it('finds a draft that a newer one replaced, and leaves out what an earlier try of the same turn made', async () => {
    const { service, agentTask } = build();
    await service.findSuperseded('t1');
    await service.findSuperseded('t1', 'turn-1');
    const [every, otherTurns] = agentTask.findFirst.mock.calls.map(([query]) => query.where);
    expect(every).toEqual({ id: 't1', status: 'CANCELLED', failureReason: { startsWith: 'Superseded by task #' } });
    // A draft without a turn is not one of this turn.
    expect(otherTurns).toEqual({ ...every, OR: [{ originTurnId: null }, { originTurnId: { not: 'turn-1' } }] });
  });

  it('refuses retry for unknown outcomes and clears the flag only on a valid retry', async () => {
    const { service, agentTask } = build();
    agentTask.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.retryTransition('t1', 'u1')).resolves.toBe(false);

    expect(agentTask.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 't1', status: AgentTaskStatus.FAILED, outcomeUnknown: false },
      data: expect.objectContaining({ status: AgentTaskStatus.RUNNING, outcomeUnknown: false }),
    }));
  });

  it('makes complete and fail conditional on RUNNING and reports whether they transitioned', async () => {
    const { service, agentTask } = build();
    agentTask.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(service.complete('t1', { id: 'po1' })).resolves.toBe(false);
    await expect(service.fail('t1', 'known failure')).resolves.toBe(true);
    await expect(service.fail('t1', 'uncertain', true)).resolves.toBe(true);

    expect(agentTask.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { id: 't1', status: AgentTaskStatus.RUNNING },
      data: expect.objectContaining({ status: AgentTaskStatus.COMPLETED, outcomeUnknown: false, failureReason: null }),
    }));
    expect(agentTask.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 't1', status: AgentTaskStatus.RUNNING },
      data: expect.objectContaining({ status: AgentTaskStatus.FAILED, outcomeUnknown: false }),
    }));
    expect(agentTask.updateMany).toHaveBeenNthCalledWith(3, expect.objectContaining({
      where: { id: 't1', status: AgentTaskStatus.RUNNING },
      data: expect.objectContaining({ status: AgentTaskStatus.FAILED, outcomeUnknown: true }),
    }));
  });
});

describe('AgentTaskService.createDraftOnce', () => {
  it('returns an identical existing draft', async () => {
    const { service, agentTask } = build();
    const existing = {
      id: 't1',
      type: draft.type,
      requestedById: draft.requestedById,
      payload: { ...draft.payload, draftKey: 'key-1' },
    };
    agentTask.findFirst.mockResolvedValue(existing);

    await expect(service.createDraftOnce(draft, 'key-1')).resolves.toBe(existing);
    expect(agentTask.create).not.toHaveBeenCalled();
  });

  it.each([
    ['payload', { ...draft, payload: { supplier: 'Other' } }],
    ['type', { ...draft, type: 'purchase.create_return' }],
    ['requester', { ...draft, requestedById: 'u2' }],
  ])('rejects key reuse for a different %s', async (_field, input) => {
    const { service, agentTask } = build();
    agentTask.findFirst.mockResolvedValue({
      id: 't1',
      type: draft.type,
      requestedById: draft.requestedById,
      payload: { ...draft.payload, draftKey: 'key-1' },
    });

    await expect(service.createDraftOnce(input, 'key-1')).rejects.toBeInstanceOf(ConflictException);
    expect(agentTask.create).not.toHaveBeenCalled();
  });
});
