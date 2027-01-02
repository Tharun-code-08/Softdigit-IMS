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
    const submit = (more: { page?: string } = {}) => service.beginTurn(user, { clientKey: 'key-1', text: 'Sales this week?', ...more });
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

  it('tells where a paper stands that waits to be read, and leaves its pages behind when it is asked again', async () => {
    const paper = { attempt: 'a1', keys: ['tenant-c1/ai-papers/a1/1.jpg'], names: ['bill.jpg'], note: '', shopId: 's1', client: 'mobile-app' };
    const askedAt = ago(60_000).toISOString();
    expect(await harness({ payload: { paper, askedAt, page: '/purchase-orders' } }).submit()).toMatchObject({ state: 'in_progress', paper, page: '/purchase-orders', userMessage: { id: 'm1', askedAt } });
    for (const over of [{ outcome: 'FAILED', payload: { paper, page: '/purchase-orders' } }, { payload: { paper, page: '/purchase-orders', askedAt: ago(2 * STALE_TURN_MS).toISOString() } }]) {
      const again = harness(over);
      expect(await again.submit()).toMatchObject({ state: 'retry', page: '/purchase-orders' });
      expect(again.update.mock.calls[0][0].data.payload).toEqual({ page: '/purchase-orders', askedAt: expect.any(String) });
    }
  });

  it('asks again once the latest attempt is too old, or none was recorded', async () => {
    for (const payload of [null, { askedAt: ago(2 * STALE_TURN_MS).toISOString() }, { askedAt: 'not a time' }]) {
      await expect(harness({ payload }).submit()).resolves.toMatchObject({ state: 'retry' });
    }
  });

  it('is about the page it was first asked on, and about none when it was asked on none', async () => {
    const asked = harness({ outcome: 'FAILED', payload: { page: '/invoices/i1' } });
    const turn = await asked.submit({ page: '/purchase-orders/p2' });
    expect(turn).toMatchObject({ state: 'retry', page: '/invoices/i1' });
    expect(asked.update.mock.calls[0][0].data.payload).toMatchObject({ page: '/invoices/i1', askedAt: expect.any(String) });
    expect(await harness({ outcome: 'FAILED' }).submit({ page: '/purchase-orders/p2' })).not.toHaveProperty('page');
  });

  it('names the attempt time on a question only', () => {
    const row = { id: 'm1', kind: null, body: '', outcome: null, turnId: 't1', createdAt: ago(LONG_AGO), feedback: null, payload: { askedAt: '2027-01-01T10:00:00.000Z' } };
    expect(toMessageView({ ...row, direction: 'IN' } as never).askedAt).toBe('2027-01-01T10:00:00.000Z');
    expect(toMessageView({ ...row, direction: 'OUT' } as never)).not.toHaveProperty('askedAt');
  });
});

describe('AssistantChatsService keeping a question', () => {
  function harness() {
    const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'm1', feedback: null, payload: null, ...data }));
    const prisma: any = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      message: { findFirst: jest.fn().mockResolvedValue(null), create },
      conversation: { create: jest.fn().mockResolvedValue({ id: 'chat-1', title: 'Is this overdue?' }), update: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
    return { create, service: new AssistantChatsService(prisma, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, {} as never) };
  }

  it('keeps its page with it', async () => {
    const h = harness();
    expect(await h.service.beginTurn(user, { clientKey: 'key-1', text: 'Is this overdue?', page: '/invoices/i1' })).toMatchObject({ state: 'new', page: '/invoices/i1' });
    expect(h.create.mock.calls[0][0].data.payload).toEqual({ page: '/invoices/i1' });
  });

  it('keeps nothing beside it when it was asked on no page', async () => {
    const h = harness();
    expect(await h.service.beginTurn(user, { clientKey: 'key-1', text: 'Is this overdue?' })).not.toHaveProperty('page');
    expect(h.create.mock.calls[0][0].data).not.toHaveProperty('payload');
  });
});

describe('AssistantChatsService.turnOf', () => {
  const harness = (row: unknown) => {
    const findFirst = jest.fn().mockResolvedValue(row);
    return { findFirst, service: new AssistantChatsService({ message: { findFirst } } as never, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, {} as never) };
  };

  it.each([['PENDING', 'pending'], ['COMPLETE', 'complete'], ['BLOCKED', 'blocked'], ['FAILED', 'failed'], ['STOPPED', 'stopped'], [null, 'complete']])('says %s as %s, in the words of the chat', async (outcome, word) => {
    expect(await harness({ turnId: 't1', conversationId: 'chat-1', outcome }).service.turnOf(user, 'key-1')).toEqual({ id: 't1', chatId: 'chat-1', outcome: word });
  });

  it('looks only at the questions of this person, in chats that are still there', async () => {
    const h = harness(null);
    expect(await h.service.turnOf(user, 'key-1')).toBeNull();
    expect(h.findFirst.mock.calls[0][0].where).toEqual({ clientKey: 'key-1', direction: 'IN', conversation: { userChannelLinkId: 'link-1', deletedAt: null } });
  });
});

describe('AssistantChatsService ending a turn', () => {
  function harness(over: { outcome?: string; deletedAt?: Date | null } = {}) {
    const question = { outcome: over.outcome ?? 'PENDING' };
    const prisma: any = {
      conversation: { findUnique: jest.fn().mockResolvedValue({ deletedAt: over.deletedAt ?? null }), update: jest.fn().mockResolvedValue({}) },
      message: {
        updateMany: jest.fn(async ({ where, data }: { where: { outcome?: string }; data: { outcome: string } }) => {
          if (where.outcome && where.outcome !== question.outcome) return { count: 0 };
          question.outcome = data.outcome;
          return { count: 1 };
        }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'm2', feedback: null, payload: null, ...data })),
      },
    };
    prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
    const service = new AssistantChatsService(prisma, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, {} as never);
    const deleted = jest.spyOn(service, 'softDelete').mockResolvedValue(undefined);
    return { service, prisma, question, deleted };
  }
  const ending = { chatId: 'chat-1', turnId: 't1', text: 'I read it.', outcome: 'COMPLETE' as const };

  it('writes the answer of a paper once: the second run finds the turn ended, and the chat stays', async () => {
    const h = harness();
    expect(await h.service.finishTurn(user, { ...ending, onlyIfPending: true })).toMatchObject({ text: 'I read it.', outcome: 'complete' });
    expect(await h.service.finishTurn(user, { ...ending, onlyIfPending: true, text: 'Once more.' })).toBeNull();
    expect(h.prisma.message.create).toHaveBeenCalledTimes(1);
    expect(h.deleted).not.toHaveBeenCalled();
  });

  it('keeps nothing of an answer whose chat was deleted meanwhile', async () => {
    const h = harness({ deletedAt: new Date() });
    for (const onlyIfPending of [true, undefined]) expect(await h.service.finishTurn(user, { ...ending, onlyIfPending })).toBeNull();
    expect(h.prisma.message.create).not.toHaveBeenCalled();
    expect(h.deleted).toHaveBeenCalledWith(user, 'chat-1');
  });

  it('ends a question that nobody answers as failed, with words, and only while it waits', async () => {
    const h = harness();
    const unanswered = { chatId: 'chat-1', turnId: 't1', text: 'Please try again.' };
    expect(await h.service.endUnanswered(unanswered)).toBe(true);
    expect(h.question.outcome).toBe('FAILED');
    expect(h.prisma.message.create.mock.calls[0][0].data).toMatchObject({ direction: 'OUT', outcome: 'FAILED', body: 'Please try again.', turnId: 't1' });
    expect(await h.service.endUnanswered(unanswered)).toBe(false);
    const gone = harness({ deletedAt: new Date() });
    expect(await gone.service.endUnanswered(unanswered)).toBe(false);
    expect(gone.deleted).not.toHaveBeenCalled();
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
      message: {
        deleteMany: jest.fn().mockResolvedValue({ count: 14 }),
        findMany: jest.fn().mockResolvedValue([{ payload: { paper: { attempt: 'a1', keys: ['k1', 'k2'], names: ['1.jpg', '2.jpg'] } } }, { payload: { page: '/invoices' } }, { payload: null }]),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    prisma.$transaction = jest.fn(async (input: unknown) =>
      typeof input === 'function' ? input(prisma) : Promise.all(input as Array<Promise<unknown>>),
    );
    const files = { releaseAbandoned: jest.fn().mockResolvedValue(undefined) };
    const readings = { deleteForConversation: jest.fn().mockResolvedValue(1) };
    const pages = { remove: jest.fn().mockResolvedValue(true) };
    const service = new AssistantChatsService(prisma, { linkFor: jest.fn().mockResolvedValue('link-1') } as never, files as never, readings as never, pages as never);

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
    // The pages of a paper that still waits to be read are named by its message, so they are looked up before it goes.
    expect(pages.remove).toHaveBeenCalledWith(['k1', 'k2']);
    expect(prisma.message.findMany.mock.invocationCallOrder[0]).toBeLessThan(prisma.message.deleteMany.mock.invocationCallOrder[0]);
  });
});
