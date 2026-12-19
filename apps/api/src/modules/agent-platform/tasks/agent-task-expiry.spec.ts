import { AgentTaskStatus } from '@prisma/client';
import { AgentTaskService, notExpired } from './agent-task.service';

function build() {
  const agentTask = {
    findFirst: jest.fn().mockResolvedValue(null),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 't1', taskNumber: 5, steps: [], ...data })),
  };
  const tx = { agentTask, conversation: { findUnique: jest.fn().mockResolvedValue({ userChannelLinkId: 'l1' }) } };
  const prisma = { agentTask, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { service: new AgentTaskService(prisma as never), agentTask };
}

describe('drafts that expire', () => {
  const now = new Date('2026-12-11T10:00:00Z');

  it('only a draft with no time, or one still in time, counts as waiting', () => {
    expect(notExpired(now)).toEqual({ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
  });

  it('findPending and approving leave out an expired draft', async () => {
    const { service, agentTask } = build();
    await service.findPending('conv-1');
    expect(agentTask.findFirst.mock.calls[0]![0].where).toMatchObject({ conversationId: 'conv-1', status: AgentTaskStatus.WAITING_APPROVAL, OR: expect.any(Array) });
    await service.approveTransition('t1', 'u1', {});
    expect(agentTask.updateMany.mock.calls[0]![0].where).toMatchObject({ id: 't1', status: AgentTaskStatus.WAITING_APPROVAL, OR: expect.any(Array) });
    await service.updateDraft('t1', 2, {}, 's');
    expect(agentTask.updateMany.mock.calls[1]![0].where).toMatchObject({ OR: expect.any(Array) });
  });

  it('keeps the time it was given, and none when not given', async () => {
    const { service, agentTask } = build();
    const base = { companyId: 'c1', conversationId: 'conv-1', requestedById: 'u1', type: 'x', payload: {}, summary: 's', steps: ['x'] };
    await service.createDraft({ ...base, expiresAt: now });
    await service.createDraft(base);
    expect(agentTask.create.mock.calls[0]![0].data.expiresAt).toEqual(now);
    expect(agentTask.create.mock.calls[1]![0].data.expiresAt).toBeNull();
  });

  it('the sweep cancels the waiting drafts that are past their time, and says why', async () => {
    const { service, agentTask } = build();
    agentTask.updateMany.mockResolvedValueOnce({ count: 3 });
    expect(await service.sweepExpired(now)).toBe(3);
    expect(agentTask.updateMany).toHaveBeenCalledWith({
      where: { status: AgentTaskStatus.WAITING_APPROVAL, expiresAt: { lte: now } },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: 'Expired: not approved in time' },
    });
  });
});
