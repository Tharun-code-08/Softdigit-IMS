import { BadRequestException } from '@nestjs/common';
import { AssistantChatsService, CHAT_MESSAGES_LIMIT, toMessageView } from './assistant-chats.service';

const user = { id: 'u1', companyId: 'c1' } as never;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const START = Date.parse('2026-12-01T00:00:00Z');

/** `count` messages of one chat, newest first, as the database returns them. */
const messages = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const n = count - i;
    return { id: uuid(n), direction: 'IN', kind: 'TEXT', body: `message ${n}`, outcome: 'COMPLETE', turnId: null, createdAt: new Date(START + n * 1000), payload: null, feedback: null, type: 'text' };
  });

function harness(count: number, waiting: unknown = null) {
  const prisma = {
    conversation: {
      findFirst: jest.fn().mockResolvedValue({ id: 'chat-1', title: 'Stock', deletedAt: null }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    message: { findMany: jest.fn(async ({ take }: { take: number }) => messages(count).slice(0, take)) },
    documentReading: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const drafts = { linkFor: jest.fn().mockResolvedValue('link-1'), pending: jest.fn().mockResolvedValue(null), waiting: jest.fn().mockResolvedValue(waiting) };
  const service = new AssistantChatsService(prisma as never, drafts as never, {} as never);
  return { service, prisma };
}

describe('older messages of a saved chat', () => {
  it('gives the newest page oldest first, with a cursor for what is older', async () => {
    const h = harness(CHAT_MESSAGES_LIMIT + 5);
    const first = await h.service.get(user, 'chat-1');
    expect(first.messages).toHaveLength(CHAT_MESSAGES_LIMIT);
    expect(first.messages[first.messages.length - 1]!.text).toBe(`message ${CHAT_MESSAGES_LIMIT + 5}`);
    expect(first.messages[0]!.text).toBe('message 6');
    expect(first.hasMore).toBe(true);
    expect(Buffer.from(first.olderCursor!, 'base64url').toString('utf8')).toBe(`${new Date(START + 6000).toISOString()}|${uuid(6)}`);

    await h.service.get(user, 'chat-1', { before: first.olderCursor! });
    const at = new Date(START + 6000);
    expect(h.prisma.message.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { conversationId: 'chat-1', OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: uuid(6) } }] }, take: CHAT_MESSAGES_LIMIT + 1 }),
    );
  });

  it('says there is nothing older when the chat fits in one page', async () => {
    const detail = await harness(CHAT_MESSAGES_LIMIT).service.get(user, 'chat-1');
    expect(detail.messages).toHaveLength(CHAT_MESSAGES_LIMIT);
    expect(detail.hasMore).toBe(false);
    expect(detail.olderCursor).toBeNull();
  });

  it('refuses a cursor it did not make', async () => {
    await expect(harness(1).service.get(user, 'chat-1', { before: 'nonsense' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('shows the draft waiting in any chat, on a chat and on the list', async () => {
    const waiting = { id: 'f1', type: 'purchase.create_po', taskNumber: 4, chatId: 'chat-2' };
    const h = harness(1, waiting);
    expect((await h.service.get(user, 'chat-1')).waitingDraft).toEqual(waiting);
    expect((await h.service.list(user)).waitingDraft).toEqual(waiting);
  });

  it('keeps what an approval made on its line only', () => {
    const record = { kind: 'invoice', id: 'i1', number: 'INV-1', nextStep: 'SHARE_PDF' };
    const row = { id: 'm1', direction: 'OUT', body: 'Done', outcome: 'COMPLETE', turnId: null, createdAt: new Date(START), feedback: null, payload: { record } };
    expect(toMessageView({ ...row, kind: 'DECISION' } as never).record).toEqual(record);
    expect(toMessageView({ ...row, kind: 'TEXT' } as never)).not.toHaveProperty('record');
    expect(toMessageView({ ...row, kind: 'DECISION', payload: { record: 'x' } } as never)).not.toHaveProperty('record');
  });

  it('gives back the records an answer names, on the answer only', () => {
    const records = [{ kind: 'invoice', id: 'i1', number: 'INV-1' }];
    const row = { id: 'm1', direction: 'OUT', kind: 'TEXT', body: 'INV-1 is paid.', outcome: 'COMPLETE', turnId: 't1', createdAt: new Date(START), feedback: null, payload: { records } };
    expect(toMessageView(row as never).records).toEqual(records);
    expect(toMessageView({ ...row, direction: 'IN' } as never)).not.toHaveProperty('records');
    for (const payload of [null, {}, { records: 'x' }, { records: [{ kind: 'invoice' }] }]) expect(toMessageView({ ...row, payload } as never)).not.toHaveProperty('records');
  });
});
