import { AgentTaskStatus, Prisma } from '@prisma/client';
import { AssistantChatsService, REMOVED_WITH_CHAT } from './assistant-chats.service';

const user = { id: 'u1', companyId: 'c1' } as never;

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
