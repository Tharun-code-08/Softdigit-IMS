import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Changed = { changedById: string | null; changedAt: Date };
type LastChange = Changed & { version: number };

/** The refusal of a change made on a page that was opened before that of somebody else. */
export async function changedMeanwhile(tx: Pick<Prisma.TransactionClient, 'user'>, { changedById, changedAt }: Changed, details: object = {}): Promise<ConflictException> {
  const who = changedById && (await tx.user.findUnique({ where: { id: changedById }, select: { name: true } }));
  const by = who ? who.name : 'A former user';
  return new ConflictException({ message: `${by} changed this after you opened the page. Reload it.`, code: 'CHANGED_MEANWHILE', details: { ...details, by, at: changedAt.toISOString() } });
}

/**
 * Refuses such a change. `opened` is the version it was opened
 * with; an older form sends none and is not refused. In the transaction of the change, after its lock.
 */
export async function assertUnchanged(tx: Pick<Prisma.TransactionClient, 'user'>, opened: number | undefined, last: LastChange | null): Promise<void> {
  if (!last || opened === undefined || opened === last.version) return;
  throw await changedMeanwhile(tx, last);
}
