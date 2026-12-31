import type { PrismaService } from '../../prisma/prisma.service';
import { IDEMPOTENCY_KEY_DAYS, IMPORT_KEY_MARKS } from './idempotency';

/**
 * Deletes keys that are past their end date, and request keys stored without one for longer than keys are kept now.
 * A row without an end date that is not a request key stays: payment webhooks and billing mail are counted once with
 * such rows, for good. So do the keys of imported orders and payments.
 */
export async function purgeExpiredKeys(prisma: Pick<PrismaService, 'idempotencyKey'>, now = new Date()): Promise<{ deleted: number }> {
  const expired = await prisma.idempotencyKey.deleteMany({ where: { expiresAt: { lt: now } } });
  const undated = await prisma.idempotencyKey.deleteMany({
    where: {
      expiresAt: null,
      createdAt: { lt: new Date(now.getTime() - IDEMPOTENCY_KEY_DAYS * 86_400_000) },
      // The scopes request keys are stored under.
      OR: [
        { scope: { contains: 'company:' } },
        { scope: { startsWith: 'shop:' } },
        { scope: { startsWith: 'user:' } },
        { scope: 'global' },
        { scope: null, key: { startsWith: 'alerts:automation:' } },
      ],
      NOT: { OR: IMPORT_KEY_MARKS.map((mark) => ({ key: { contains: mark } })) },
    },
  });
  return { deleted: expired.count + undated.count };
}
