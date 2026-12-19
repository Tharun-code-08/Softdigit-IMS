import { MessageDirection } from '@prisma/client';
import type { PrismaService } from '@/prisma/prisma.service';

/** A little under Meta's 24 hours, so a message queued at the edge is not refused. */
export const FREE_TEXT_WINDOW_MS = 23 * 60 * 60 * 1000;

/**
 * Whether Meta's customer-service window is open for this linked number: the person sent us a WhatsApp message within
 * the last 23 hours. While it is open any message type may be sent (text, buttons, lists, documents); after it only an
 * approved template may. A message typed on the website (stored with a "web:" id) does not open the window.
 */
export async function isWindowOpen(prisma: Pick<PrismaService, 'message'>, linkId: string, now: number = Date.now()): Promise<boolean> {
  const last = await prisma.message.findFirst({
    where: {
      direction: MessageDirection.IN,
      conversation: { userChannelLinkId: linkId },
      createdAt: { gte: new Date(now - FREE_TEXT_WINDOW_MS) },
      OR: [{ waMessageId: null }, { NOT: { waMessageId: { startsWith: 'web:' } } }],
    },
    select: { id: true },
  });
  return Boolean(last);
}
