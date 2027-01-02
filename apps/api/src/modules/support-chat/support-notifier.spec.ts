import { ASSISTANT_NOTICE_AFTER_MS, SUPPORT_REPLY_TITLE, SupportNotifierService } from './support-notifier.service';

const CONV = { id: 'chat-1', companyId: 'c1', userId: 'u1' };
const AT = new Date('2027-01-02T10:00:00.000Z');

function harness(chat: { customerReadAt: Date | null } | null, earlier: { id: string } | null = null) {
  const prisma = {
    supportConversation: { findUnique: jest.fn(async () => chat) },
    notification: { findFirst: jest.fn(async () => earlier), create: jest.fn(async (_row: { data: Record<string, unknown> }) => ({ id: 'n1' })) },
  };
  const push = { queueFor: jest.fn(async () => undefined) };
  const notifier = new SupportNotifierService({} as never, prisma as never, {} as never, push as never);
  return { notifier, prisma, push };
}

describe('an answer of the support assistant', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    ['never opened the chat', null],
    ['saw only what came before', new Date(AT.getTime() - 1)],
  ])('is told after a minute to somebody who %s', async (_what, customerReadAt) => {
    const h = harness({ customerReadAt });
    h.notifier.assistantReplied(CONV, AT);
    await jest.advanceTimersByTimeAsync(ASSISTANT_NOTICE_AFTER_MS - 1);
    expect(h.prisma.notification.create).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(h.prisma.notification.create).toHaveBeenCalledTimes(1);
    // The fixed phrase, and nothing of the answer: it stands on a locked screen.
    expect(h.prisma.notification.create.mock.calls[0]![0].data).toMatchObject({ userId: 'u1', title: SUPPORT_REPLY_TITLE, message: 'Open Support to read it.', deepLink: '/support' });
    expect(h.push.queueFor).toHaveBeenCalledWith(['n1']);
  });

  it.each([
    ['who has seen it', { customerReadAt: AT }],
    ['who has written since', { customerReadAt: new Date(AT.getTime() + 5_000) }],
    ['whose chat is gone', null],
  ])('is not told to somebody %s', async (_what, chat) => {
    const h = harness(chat);
    h.notifier.assistantReplied(CONV, AT);
    await jest.advanceTimersByTimeAsync(ASSISTANT_NOTICE_AFTER_MS);
    expect(h.prisma.notification.create).not.toHaveBeenCalled();
  });

  it('is told once while an earlier notice of the chat is unread', async () => {
    const h = harness({ customerReadAt: null }, { id: 'n0' });
    h.notifier.assistantReplied(CONV, AT);
    await jest.advanceTimersByTimeAsync(ASSISTANT_NOTICE_AFTER_MS);
    expect(h.prisma.notification.create).not.toHaveBeenCalled();
    expect(h.push.queueFor).not.toHaveBeenCalled();
  });

  it('leaves nothing running when the server stops', async () => {
    const h = harness({ customerReadAt: null });
    h.notifier.assistantReplied(CONV, AT);
    h.notifier.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(ASSISTANT_NOTICE_AFTER_MS);
    expect(h.prisma.supportConversation.findUnique).not.toHaveBeenCalled();
  });
});
