import { AssistantNoticesService, draftName } from './assistant-notices.service';

const whom = { userId: 'u1', companyId: 'c1', chatId: 'chat-1' };

function build(told = 0) {
  const prisma = { notification: { count: jest.fn().mockResolvedValue(told), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) } };
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  return { prisma, notifications, notices: new AssistantNoticesService(prisma as never, notifications as never) };
}
const said = (h: ReturnType<typeof build>) => h.notifications.create.mock.calls.map(([dto]) => [dto.type, dto.title, dto.message]);

describe('what Ask AI tells of a paper', () => {
  it.each([
    [{ read: true, draft: { type: 'reading.po', taskNumber: 421 } }, 'Your paper is read', 'Purchase order draft #421 waits for your yes.'],
    [{ read: true, draft: null }, 'Your paper is read', 'Open the chat to see it.'],
    [{ read: false, draft: null }, 'Your paper could not be read', 'Open the chat to try again.'],
  ])('%j', async (outcome, title, message) => {
    const h = build();
    await h.notices.paperRead(whom, outcome);
    expect(said(h)).toEqual([['ASSISTANT_PAPER_READ', title, message]]);
  });

  it('leads to its chat, for the person who sent it, in the company it was sent in', async () => {
    const h = build();
    await h.notices.paperRead(whom, { read: true, draft: null });
    expect(h.notifications.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', deepLink: '/?assistant=chat-1', referenceType: 'AssistantChat', referenceId: 'chat-1', module: 'SYSTEM', priority: 'NORMAL' }), null, 'c1');
  });

  it('takes the place of what nobody has read about the same chat', async () => {
    const h = build();
    await h.notices.paperRead(whom, { read: true, draft: null });
    expect(h.prisma.notification.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', companyId: 'c1', referenceType: 'AssistantChat', referenceId: 'chat-1', type: { in: ['ASSISTANT_PAPER_READ', 'ASSISTANT_DRAFT_WAITING'] }, isRead: false },
    });
    expect(h.prisma.notification.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(h.notifications.create.mock.invocationCallOrder[0]);
  });
});

describe('a paper whose draft takes the place of another one', () => {
  const replaced = { type: 'reading.po', taskNumber: 421 };

  it('takes back what nobody has read about that draft, in any chat of this person in this company, and names it', async () => {
    const h = build();
    await h.notices.paperRead(whom, { read: true, draft: { type: 'reading.gr', taskNumber: 422 }, replaced });
    expect(h.prisma.notification.deleteMany.mock.calls[0]).toEqual([
      // With the space: #42 is not #421.
      { where: { userId: 'u1', companyId: 'c1', type: { in: ['ASSISTANT_PAPER_READ', 'ASSISTANT_DRAFT_WAITING'] }, isRead: false, message: { startsWith: 'Purchase order draft #421 ' } } },
    ]);
    expect(said(h)).toEqual([['ASSISTANT_PAPER_READ', 'Your paper is read', 'Goods receipt draft #422 waits for your yes. This replaces draft #421, which can no longer be approved.']]);
  });

  it('finds the words of both notices a draft can have', async () => {
    const h = build();
    await h.notices.paperRead(whom, { read: true, draft: replaced });
    await h.notices.draftWaiting(whom, { ...replaced, createdAt: new Date() });
    await h.notices.paperRead(whom, { read: true, draft: null, replaced });
    const { startsWith } = h.prisma.notification.deleteMany.mock.calls.map(([{ where }]) => where.message).find(Boolean);
    const messages = said(h).map(([, , message]) => message as string);
    expect(messages.map((message) => message.startsWith(startsWith))).toEqual([true, true, false]);
    // The draft of the new paper was decided on by then.
    expect(messages[2]).toBe('Open the chat to see it. This replaces draft #421, which can no longer be approved.');
  });
});

describe('the reminder of a draft', () => {
  const draft = { type: 'reading.gr', taskNumber: 422, createdAt: new Date('2027-01-01T10:00:00Z') };

  it('is told once', async () => {
    const h = build();
    await h.notices.draftWaiting(whom, draft);
    expect(said(h)).toEqual([['ASSISTANT_DRAFT_WAITING', 'A draft is waiting for your yes', 'Goods receipt draft #422 is not approved yet.']]);
    expect(h.prisma.notification.count.mock.calls[0][0].where).toMatchObject({ userId: 'u1', companyId: 'c1', referenceId: 'chat-1', type: 'ASSISTANT_DRAFT_WAITING', createdAt: { gte: draft.createdAt } });
    const again = build(1);
    await again.notices.draftWaiting(whom, draft);
    expect(again.notifications.create).not.toHaveBeenCalled();
    expect(again.prisma.notification.deleteMany).not.toHaveBeenCalled();
  });
});

describe('the name of a draft', () => {
  it.each([
    ['purchase.create_po', 'Purchase order draft #7'],
    ['reading.supplier_bill', 'Supplier bill draft #7'],
    ['reading.add_products', 'Product list draft #7'],
    ['payments.record_customer_payment', 'Payment draft #7'],
    ['collections.payment_request', 'Payment request draft #7'],
    ['reading.gi_return', 'Draft #7'],
    ['constructor', 'Draft #7'],
  ])('%s is "%s"', (type, name) => {
    expect(draftName({ type, taskNumber: 7 })).toBe(name);
  });
});
