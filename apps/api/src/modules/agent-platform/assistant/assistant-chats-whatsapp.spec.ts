import { NotFoundException } from '@nestjs/common';
import { AssistantChatsService, readingNumbers } from './assistant-chats.service';

const user = { id: 'u1', companyId: 'c1' } as never;
const LINK = 'app-link';

function harness(opts: { appChat?: boolean; waChat?: boolean; photo?: { buffer: Buffer; contentType: string } | null; lastInbound?: Date | null } = {}) {
  const messages = [
    { id: 'm1', conversationId: 'wa-1', direction: 'IN', type: 'image', body: '[photo] make a PO', payload: null, createdAt: new Date('2026-12-11T10:00:00Z') },
    { id: 'm2', conversationId: 'wa-1', direction: 'OUT', type: 'text', body: 'Draft #8', payload: { readings: [{ number: 41, rendering: 'x' }] }, createdAt: new Date('2026-12-11T10:00:30Z') },
    { id: 'm3', conversationId: 'wa-1', direction: 'OUT', type: 'text', body: '[daily_business_summary]', payload: { scheduled: 'daily_summary' }, status: 'FAILED', createdAt: new Date('2026-12-12T02:30:00Z') },
    { id: 'm4', conversationId: 'wa-1', direction: 'IN', type: 'text', body: 'stock of rice', payload: null, waMessageId: 'web:abc', createdAt: new Date('2026-12-12T03:00:00Z') },
  ];
  const txMessageCreate = jest.fn().mockResolvedValue({});
  const prisma: any = {
    conversation: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'app-1', title: 'Stock check', lastMessageAt: new Date('2026-12-11T09:00:00Z'), userChannelLinkId: LINK },
        { id: 'wa-1', title: null, lastMessageAt: new Date('2026-12-11T10:00:00Z'), userChannelLinkId: 'wa-link' },
      ]),
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }): Promise<unknown> => {
        if (where.userChannelLinkId === LINK) return opts.appChat ? { id: where.id, title: 'Mine', deletedAt: null } : null;
        return opts.waChat ? { id: where.id } : null;
      }),
      create: jest.fn().mockResolvedValue({ id: 'new-1', title: 'From WhatsApp: x' }),
    },
    message: {
      findMany: jest.fn(async (args: { where: Record<string, unknown>; take?: number }) => {
        if (args.where.direction === 'IN') return [{ conversationId: 'wa-1', body: '[photo] make a PO' }];
        return messages.filter((m) => m.conversationId === args.where.conversationId).reverse();
      }),
      create: txMessageCreate,
      findFirst: jest.fn(async () => (opts.lastInbound ? { createdAt: opts.lastInbound } : null)),
    },
    documentReading: { findMany: jest.fn().mockResolvedValue([{ number: 41, imageKeys: ['a.jpg', 'b.jpg'] }]) },
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const drafts = { linkFor: jest.fn().mockResolvedValue(LINK), pending: jest.fn().mockResolvedValue(null), waiting: jest.fn().mockResolvedValue(null) };
  const readings = { photo: jest.fn().mockResolvedValue(opts.photo ?? null) };
  const service = new AssistantChatsService(prisma as never, drafts as never, {} as never, readings as never);
  return { service, prisma, readings, txMessageCreate };
}

describe('WhatsApp chats in the web history', () => {
  it('lists app and WhatsApp chats together, marked by source, a WhatsApp chat named after its first message', async () => {
    const h = harness();
    const page = await h.service.list(user);
    expect(page.chats).toEqual([
      expect.objectContaining({ id: 'app-1', title: 'Stock check', source: 'app' }),
      expect.objectContaining({ id: 'wa-1', source: 'whatsapp', title: expect.stringContaining('make a PO') }),
    ]);
  });

  it('opens a WhatsApp chat read-only, with the photos still kept and a marker on what the person sent', async () => {
    const h = harness({ waChat: true });
    const detail = await h.service.get(user, 'wa-1');
    expect(detail.chat).toMatchObject({ id: 'wa-1', source: 'whatsapp', readOnly: true });
    expect(detail.messages[0]).toMatchObject({ attachment: 'image' });
    expect(detail.messages[1]).toMatchObject({ photos: [{ reading: 41, count: 2 }] });
  });

  it('does not open a chat that is neither the person\'s app chat nor their own WhatsApp chat', async () => {
    const h = harness();
    await expect(h.service.get(user, 'someone-elses')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('continues a WhatsApp chat in a new app chat made of its latest messages, leaving the WhatsApp chat as it was', async () => {
    const h = harness({ waChat: true });
    const created = await h.service.continueInNewChat(user, 'wa-1');
    expect(created.id).toBe('new-1');
    expect(h.prisma.conversation.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ userChannelLinkId: LINK, companyId: 'c1' }) }));
    expect(h.txMessageCreate).toHaveBeenCalledTimes(4);
    const outgoing = h.txMessageCreate.mock.calls.map((c) => c[0].data).find((d) => d.direction === 'OUT');
    expect(outgoing.payload).toEqual({ readings: [{ number: 41, rendering: 'x' }] });
  });

  it('refuses to "continue" a chat that is already an app chat', async () => {
    const h = harness({ appChat: true });
    await expect(h.service.continueInNewChat(user, 'app-1')).rejects.toMatchObject({ response: { code: 'NOT_A_WHATSAPP_CHAT' } });
  });

  it('serves a kept photo, and says it is gone when it is not kept or not theirs', async () => {
    const kept = harness({ photo: { buffer: Buffer.from('x'), contentType: 'image/jpeg' } });
    await expect(kept.service.photo(user, 41, 0)).resolves.toMatchObject({ contentType: 'image/jpeg' });
    expect(kept.readings.photo).toHaveBeenCalledWith('c1', 'u1', 41, 0);
    const gone = harness({ photo: null });
    await expect(gone.service.photo(user, 41, 0)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads reading numbers out of a message payload, ignoring anything else', () => {
    expect(readingNumbers({ readings: [{ number: 3 }, { number: 'x' }, null, { number: 4.5 }] })).toEqual([3]);
    expect(readingNumbers(null)).toEqual([]);
    expect(readingNumbers([1])).toEqual([]);
  });

  it('lists only the chats asked for: made here, or held on WhatsApp', async () => {
    const h = harness();
    await h.service.list(user, { source: 'whatsapp' });
    expect(h.prisma.conversation.findMany.mock.calls[0][0].where.AND[0]).toEqual({ userChannelLink: expect.objectContaining({ userId: 'u1', channel: 'WHATSAPP' }) });
    await h.service.list(user, { source: 'app' });
    expect(h.prisma.conversation.findMany.mock.calls[1][0].where.AND[0]).toEqual({ userChannelLinkId: LINK, title: { not: null } });
  });

  it('marks scheduled messages, ones that did not reach the phone, and ones typed on the website', async () => {
    const h = harness({ waChat: true });
    const detail = await h.service.get(user, 'wa-1');
    expect(detail.messages[2]).toMatchObject({ scheduled: 'daily_summary', delivery: 'failed' });
    expect(detail.messages[3]).toMatchObject({ role: 'user', fromWeb: true });
    expect(detail.messages[0]).not.toHaveProperty('fromWeb');
  });

  it('says until when a message from here is answered on WhatsApp: 23 hours after the last real WhatsApp message', async () => {
    const recent = new Date(Date.now() - 2 * 3_600_000);
    const open = await harness({ waChat: true, lastInbound: recent }).service.get(user, 'wa-1');
    expect(open.whatsapp).toEqual({ replyUntil: new Date(recent.getTime() + 23 * 3_600_000).toISOString() });
    const closed = await harness({ waChat: true, lastInbound: new Date(Date.now() - 30 * 3_600_000) }).service.get(user, 'wa-1');
    expect(closed.whatsapp).toEqual({ replyUntil: null });
    const h = harness({ waChat: true });
    await h.service.whatsAppReplyUntil('wa-1');
    expect(h.prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ NOT: { waMessageId: { startsWith: 'web:' } } }) }));
  });
});
