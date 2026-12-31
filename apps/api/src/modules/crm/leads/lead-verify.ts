import type { CrmVerify } from '@prisma/client';

/** The states of a lead that still wait for a call. */
export const TO_VERIFY: readonly CrmVerify[] = ['PENDING', 'NO_ANSWER', 'TRY_AGAIN'];
