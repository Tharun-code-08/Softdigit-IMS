import { AgentTaskStatus, Prisma } from '@prisma/client';
import { AssistantChatsService, REMOVED_WITH_CHAT, STALE_TURN_MS, toMessageView } from './assistant-chats.service';

const user = { id: 'u1', companyId: 'c1' } as never;

describe('AssistantChatsService asking a question again', () => {
  const ago = (ms: number) => new Date(Date.now() - ms);
  const LONG_AGO = 6 * STALE_TURN_MS;

  /** A saved question, first sent long ago. */
  function harness(over: { outcome?: string; payload?: Record<string, unknown> | null } = {}) {
    const row = {
      id: 'm1',
      direction: 'IN',
      kind: 'TEXT',
      body: 'Sales this week?',
      outcome: 'PENDING',
      turnId: 't1',
      createdAt: ago(LONG_AGO),
      payload: null,
      conversation: { id: 'chat-1', title: 'Sales', deletedAt: null },
      ...over,
    };
    const update = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...row, ...data }));
    const prisma: any = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      message: { findFirst: jest.fn().mockResolvedValue(row), deleteMany: jest.fn().mockResolvedValue({ count: 0 }), update },
    };
    prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
    const service = new AssistantChatsService(prisma, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, {} as never);
    const submit = () => service.beginTurn(user, { clientKey: 'key-1', text: 'Sales this week?' });
    return { submit, update, row };
  }

  it('records when this attempt began, and leaves createdAt as it was', async () => {
    const h = harness({ outcome: 'FAILED', payload: { kept: true } });
    const before = Date.now();
    const turn = await h.submit();
    expect(turn).toMatchObject({ state: 'retry', userMessage: { createdAt: h.row.createdAt.toISOString() } });
    const { data } = h.update.mock.calls[0][0];
    expect(data).not.toHaveProperty('createdAt');
    const payload = data.payload as { kept: boolean; askedAt: string };
    expect(payload.kept).toBe(true);
    expect(Date.parse(payload.askedAt)).toBeGreaterThanOrEqual(before);
    expect(turn.state === 'retry' && turn.userMessage.askedAt).toBe(payload.askedAt);
  });

  it('counts a pending question as being answered from its latest attempt', async () => {
    const h = harness({ payload: { askedAt: ago(60_000).toISOString() } });
    await expect(h.submit()).resolves.toMatchObject({ state: 'in_progress', turnId: 't1' });
    expect(h.update).not.toHaveBeenCalled();
  });

  it('asks again once the latest attempt is too old, or none was recorded', async () => {
    for (const payload of [null, { askedAt: ago(2 * STALE_TURN_MS).toISOString() }, { askedAt: 'not a time' }]) {
      await expect(harness({ payload }).submit()).resolves.toMatchObject({ state: 'retry' });
    }
  });

  it('names the attempt time on a question only', () => {
    const row = { id: 'm1', kind: null, body: '', outcome: null, turnId: 't1', createdAt: ago(LONG_AGO), feedback: null, payload: { askedAt: '2027-01-01T10:00:00.000Z' } };
    expect(toMessageView({ ...row, direction: 'IN' } as never).askedAt).toBe('2027-01-01T10:00:00.000Z');
    expect(toMessageView({ ...row, direction: 'OUT' } as never)).not.toHaveProperty('askedAt');
  });
});

describe('AssistantChatsService deletion lifecycle', () => {
  it('clears and versions summary memory with deletion while retaining approved-task audit records', async () => {
    const prisma: any = {
      conversation: {
        findFirst: jest.fn().mockResolvedValue({ id: 'chat-1', title: 'Stock', deletedAt: null }),
        update: jest.fn().mockResolvedValue({}),
      },
      agentTask: {
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      agentTaskStep: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      message: { deleteMany: jest.fn().mockResolvedValue({ count: 14 }) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    prisma.$transaction = jest.fn(async (input: unknown) =>
      typeof input === 'function' ? input(prisma) : Promise.all(input as Array<Promise<unknown>>),
    );
    const files = { releaseAbandoned: jest.fn().mockResolvedValue(undefined) };
    const readings = { deleteForConversation: jest.fn().mockResolvedValue(1) };
    const service = new AssistantChatsService(prisma, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, files as never, readings as never);

    await service.softDelete(user, 'chat-1');

    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'chat-1' },
      data: {
        deletedAt: expect.any(Date),
        title: null,
        status: 'CLOSED',
        summary: null,
        summaryProvenance: Prisma.DbNull,
        summaryVersion: { increment: 1 },
      },
    });
    expect(prisma.agentTask.updateMany).toHaveBeenNthCalledWith(1, {
      where: { conversationId: 'chat-1', status: AgentTaskStatus.WAITING_APPROVAL },
      data: { status: AgentTaskStatus.CANCELLED, failureReason: REMOVED_WITH_CHAT },
    });
    expect(prisma.agentTask.updateMany).toHaveBeenNthCalledWith(2, {
      where: { conversationId: 'chat-1', status: { in: [AgentTaskStatus.CANCELLED, AgentTaskStatus.FAILED] } },
      data: { payload: {}, summary: REMOVED_WITH_CHAT, result: Prisma.DbNull, failureReason: REMOVED_WITH_CHAT },
    });
    expect(readings.deleteForConversation).toHaveBeenCalledWith('c1', 'chat-1');
  });
});
