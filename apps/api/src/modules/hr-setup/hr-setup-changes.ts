import type { Prisma } from '@prisma/client';
import type { HrChange } from '../employees/hr-history';

/** One change at a time per company and subject, so what was checked still holds when it is written. First in the transaction. */
export async function lockHrSetup(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, companyId: string, subject: 'shops' | 'shifts' | 'holidays' | 'departments' | 'notice' | 'leave' | 'openingTotals' | `setting:${string}`): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hr-setup:${subject}:${companyId}`}, 0))`;
}

/** For a change that waits for the same lock as the import of many people, which holds it for a few seconds. */
export const BEHIND_AN_IMPORT = { timeout: 20_000 };
/** For a change to many people: 500 take a few seconds. */
export const PATIENT = { maxWait: 10_000, timeout: 60_000 };

/** The first entry of every history line: which shop, shift, holiday, setting, department, leave type or place it is about. */
export const about = (field: 'shop' | 'shift' | 'holiday' | 'setting' | 'department' | 'leaveType' | 'place', name: string): HrChange => ({ field, from: null, to: name });
