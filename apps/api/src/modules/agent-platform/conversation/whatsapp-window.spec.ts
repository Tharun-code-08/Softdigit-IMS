import { FREE_TEXT_WINDOW_MS, isWindowOpen } from './whatsapp-window';

describe('isWindowOpen', () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const prismaWith = (found: boolean) => ({ message: { findFirst: jest.fn().mockResolvedValue(found ? { id: 'm1' } : null) } });

  it('is open when the person wrote on WhatsApp within the last 23 hours', async () => {
    const prisma = prismaWith(true);
    await expect(isWindowOpen(prisma as never, 'link1', now)).resolves.toBe(true);
    const where = prisma.message.findFirst.mock.calls[0][0].where;
    expect(where.direction).toBe('IN');
    expect(where.conversation).toEqual({ userChannelLinkId: 'link1' });
    expect(where.createdAt.gte).toEqual(new Date(now - FREE_TEXT_WINDOW_MS));
  });

  it('is closed when they have not', async () => {
    await expect(isWindowOpen(prismaWith(false) as never, 'link1', now)).resolves.toBe(false);
  });

  it('does not count a message typed on the website', async () => {
    const prisma = prismaWith(true);
    await isWindowOpen(prisma as never, 'link1', now);
    expect(prisma.message.findFirst.mock.calls[0][0].where.OR).toEqual([{ waMessageId: null }, { NOT: { waMessageId: { startsWith: 'web:' } } }]);
  });
});
