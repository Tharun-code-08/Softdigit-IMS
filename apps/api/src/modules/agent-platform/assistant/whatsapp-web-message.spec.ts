import { NotFoundException } from '@nestjs/common';
import { WhatsAppWebMessageService } from './whatsapp-web-message.service';

const user = { id: 'u1', companyId: 'c1' } as never;

function harness(opts: { source?: 'app' | 'whatsapp'; until?: Date | null; link?: boolean } = {}) {
  const chats = {
    readableChat: jest.fn(async () => ({ id: 'wa-1', title: 'x', source: opts.source ?? 'whatsapp' })),
    whatsAppReplyUntil: jest.fn(async () => (opts.until === undefined ? new Date('2026-12-13T01:00:00Z') : opts.until)),
  };
  const prisma = { userChannelLink: { findFirst: jest.fn(async () => (opts.link === false ? null : { phoneNumber: '919800000000' })) } };
  const conversations = { handleInboundText: jest.fn(async () => undefined) };
  return { service: new WhatsAppWebMessageService(prisma as never, chats as never, conversations as never), prisma, conversations };
}

describe('a message from the website into a WhatsApp chat', () => {
  it('is handled as the person’s own WhatsApp message, marked as typed on the website', async () => {
    const h = harness();
    await expect(h.service.send(user, 'wa-1', '  stock of rice ')).resolves.toEqual({ sent: true, replyUntil: '2026-12-13T01:00:00.000Z' });
    expect(h.conversations.handleInboundText).toHaveBeenCalledWith({ waMessageId: expect.stringMatching(/^web:[0-9a-f-]{36}$/), from: '919800000000', text: 'stock of rice' });
    expect(h.prisma.userChannelLink.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', conversations: { some: { id: 'wa-1' } } }) }));
  });

  it('is refused after WhatsApp’s 24 hours, without sending anything', async () => {
    const h = harness({ until: null });
    await expect(h.service.send(user, 'wa-1', 'hi')).rejects.toMatchObject({ response: { code: 'WHATSAPP_WINDOW_CLOSED' } });
    expect(h.conversations.handleInboundText).not.toHaveBeenCalled();
  });

  it('is refused for a chat made here, or a link that is not the person’s', async () => {
    await expect(harness({ source: 'app' }).service.send(user, 'app-1', 'hi')).rejects.toBeInstanceOf(NotFoundException);
    const other = harness({ link: false });
    await expect(other.service.send(user, 'wa-1', 'hi')).rejects.toBeInstanceOf(NotFoundException);
    expect(other.conversations.handleInboundText).not.toHaveBeenCalled();
  });
});
