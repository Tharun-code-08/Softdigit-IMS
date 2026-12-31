import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';

/** What keeps a heavy report from slowing everything else. An object, so a test can make them small. */
export const LIMITS = {
  /** Records one report reads. */
  records: 20_000,
  /** Lines of a list shown on a screen; the file has all of them. */
  screen: 500,
  pdfLines: 2_000,
  /** The database stops a read that takes longer. */
  timeoutMs: 8_000,
  /** Reports worked out at the same time; the others wait their turn, a screen this long, an email longer. */
  atOnce: 4,
  waitMs: 20_000,
  sendWaitMs: 120_000,
  /** Saved reports of one company. */
  saved: 100,
};

/** A read the database itself ends when it takes too long. */
export async function timed<T>(prisma: PrismaService, ms: number, read: (tx: Prisma.TransactionClient) => Promise<T>, tooSlow = 'This report takes too long. Choose fewer days or add a filter.'): Promise<T> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        // For this transaction only.
        await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(ms)}, true)`;
        return read(tx);
      },
      { timeout: ms + 10_000 },
    );
  } catch (error) {
    if (/statement timeout|57014/.test(String((error as Error).message))) throw new BadRequestException(tooSlow);
    throw error;
  }
}
