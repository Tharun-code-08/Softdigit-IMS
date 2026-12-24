import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * A write conflict or deadlock (Postgres 40001 / 40P01), safe to retry: Prisma's P2034, or the driver adapter's
 * TransactionWriteConflict, which is how a conflict found when the transaction commits reaches us. The one of a raw
 * statement comes inside P2010.
 */
export function isWriteConflict(error: unknown): boolean {
  const known = error instanceof Prisma.PrismaClientKnownRequestError;
  if (known && error.code === 'P2034') return true;
  const e = (known ? error.meta?.driverAdapterError : error) as { name?: unknown; cause?: { kind?: unknown } } | null | undefined;
  return e?.name === 'DriverAdapterError' && e.cause?.kind === 'TransactionWriteConflict';
}

function isRetryableSerializationError(error: unknown): boolean {
  if (isWriteConflict(error)) return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('40001') || message.toLowerCase().includes('serialization');
}

export async function runSerializableTxWithRetry<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  maxAttempts = 5,
): Promise<T> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 30_000,
      });
    } catch (error) {
      if (isRetryableSerializationError(error) && attempt < maxAttempts) {
        // Jittered backoff: transactions that conflicted together must not all retry at once,
        // or they collide again (seen with concurrent requests metering one company's quota).
        await new Promise((resolve) => setTimeout(resolve, Math.floor(Math.random() * 20 * attempt) + 5 * attempt));
        continue;
      }
      throw error;
    }
  }
  throw new Error('Serializable transaction failed after retries');
}
