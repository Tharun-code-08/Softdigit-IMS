import { ConflictException } from '@nestjs/common';
import type { AccountingSettings, Prisma } from '@prisma/client';

/** The company's books settings; refuses when the books have not been set up yet. */
export async function assertBooksSetUp(tx: Prisma.TransactionClient, companyId: string): Promise<AccountingSettings> {
  const settings = await tx.accountingSettings.findUnique({ where: { companyId } });
  if (!settings) throw new ConflictException('Set up the books first');
  return settings;
}

/**
 * Serialise work that changes a company's books configuration (setup, and
 * later period close and activation) for the rest of the transaction.
 */
export async function lockBooksConfig(tx: Prisma.TransactionClient, companyId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`accounting-books:${companyId}`}, 0))`;
}
