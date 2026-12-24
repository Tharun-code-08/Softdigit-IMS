import type { Prisma } from '@prisma/client';
import type { HrChange } from '../employees/hr-history';

/** One change at a time per company and subject, so what was checked still holds when it is written. First in the transaction. */
export async function lockHrSetup(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, companyId: string, subject: 'shops' | 'shifts' | 'holidays' | 'notice'): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hr-setup:${subject}:${companyId}`}, 0))`;
}

/** The first entry of every history line: which shop, shift or holiday it is about. */
export const about = (field: 'shop' | 'shift' | 'holiday', name: string): HrChange => ({ field, from: null, to: name });
