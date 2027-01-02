import { ConflictException } from '@nestjs/common';
import { StoreClosingStatus, type Prisma } from '@prisma/client';

/** A store day that is still being counted, or was sent back to be counted again: what its drawer should hold is worked out anew. */
const OPEN: ReadonlySet<StoreClosingStatus> = new Set([StoreClosingStatus.DRAFT, StoreClosingStatus.REJECTED]);
export const isDayOpen = (status: StoreClosingStatus): boolean => OPEN.has(status);

/**
 * Holds the store day of a shop for the rest of the transaction. By its name and not by its row, as a day that nobody has
 * started yet has no row. Whoever counts the day and whoever changes what left its drawer take this first, so one sees
 * what the other did.
 */
export async function lockStoreDay(tx: Prisma.TransactionClient, shopId: string, day: Date): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`store-day:${shopId}:${day.toISOString().slice(0, 10)}`}, 0))`;
}

const inWords = (day: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(day);

/** Refuses what would change the drawer of a day whose cash is counted. Holds the day until the transaction ends. */
export async function assertDayNotCounted(tx: Prisma.TransactionClient, shopId: string, day: Date, advice: string): Promise<void> {
  await lockStoreDay(tx, shopId, day);
  const session = await tx.storeClosingSession.findUnique({ where: { shopId_closingDate: { shopId, closingDate: day } }, select: { status: true } });
  if (session && !isDayOpen(session.status)) {
    throw new ConflictException({ code: 'DAY_COUNTED', message: `The cash of ${inWords(day)} is already counted. ${advice}` });
  }
}
