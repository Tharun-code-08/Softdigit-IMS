import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type LastChange = { version: number; changedById: string | null; changedAt: Date };

/**
 * Refuses a change made on a page that was opened before somebody else's change. `opened` is the version it was opened
 * with; an older form sends none and is not refused. In the transaction of the change, after its lock.
 */
export async function assertUnchanged(tx: Pick<Prisma.TransactionClient, 'user'>, opened: number | undefined, last: LastChange | null): Promise<void> {
  if (!last || opened === undefined || opened === last.version) return;
  const who = last.changedById && (await tx.user.findUnique({ where: { id: last.changedById }, select: { name: true } }));
  const by = who ? who.name : 'A former user';
  throw new ConflictException({ message: `${by} changed this after you opened the page. Reload it.`, code: 'CHANGED_MEANWHILE', details: { by, at: last.changedAt.toISOString() } });
}
