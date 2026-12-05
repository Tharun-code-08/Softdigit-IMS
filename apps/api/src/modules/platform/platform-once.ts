import type { Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import {
  assertIdempotentPayload,
  getIdempotentResult,
  idempotencyFingerprint,
  lockIdempotencyKey,
  setIdempotentResult,
} from '../../common/utils/idempotency';
import type { PrismaService } from '../../prisma/prisma.service';

/**
 * Runs a platform-admin change once per request id (one id per dialog): a repeat with the same id
 * and payload returns the first result without acting again, and the same id with a different
 * payload is refused with 409. The work runs inside the transaction that holds the key, so two
 * concurrent repeats run one after the other. Work that acts outside the database (BullMQ) must
 * itself refuse a second effect, since a database rollback cannot undo it.
 */
export async function runOnce<T>(
  prisma: PrismaService,
  args: { scope: string; requestId: string; payload: unknown; adminId: string },
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<{ replayed: boolean; value: T }> {
  const fingerprint = idempotencyFingerprint(args.payload);
  return TenantContext.runWithSystemAccess(() =>
    prisma.$transaction(
      async (tx) => {
        await lockIdempotencyKey(tx, args.requestId, args.scope);
        const prior = await getIdempotentResult<{ fingerprint: string; result: T }>(tx, args.requestId, args.scope);
        if (prior) {
          assertIdempotentPayload(prior, fingerprint);
          return { replayed: true, value: prior.result };
        }
        const value = await work(tx);
        await setIdempotentResult(tx, args.requestId, { fingerprint, result: value } as unknown as Prisma.InputJsonValue, args.adminId, args.scope);
        return { replayed: false, value };
      },
      { timeout: 20_000 },
    ),
  );
}
