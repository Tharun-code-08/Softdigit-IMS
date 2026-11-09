import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

const positiveInt = (value: string | undefined, fallback: number) => {
  const n = Number(value ?? fallback);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * How many integration connections and vault secrets one company may have
 * (#195): guards against a runaway script or setup, not plan limits.
 * MAX_CONNECTIONS_PER_COMPANY (default 50), MAX_SECRETS_PER_COMPANY (default 100).
 */
export const connectionLimit = (env: NodeJS.ProcessEnv = process.env) => positiveInt(env.MAX_CONNECTIONS_PER_COMPANY, 50);
export const secretLimit = (env: NodeJS.ProcessEnv = process.env) => positiveInt(env.MAX_SECRETS_PER_COMPANY, 100);
/** Scheduled syncs one company may have (MAX_SYNCS_PER_COMPANY, default 20). */
export const syncLimit = (env: NodeJS.ProcessEnv = process.env) => positiveInt(env.MAX_SYNCS_PER_COMPANY, 20);

/**
 * Call inside the transaction that creates the row. It serialises the company's
 * creates of this kind until `tx` ends, then refuses one past `max`: of two
 * concurrent creates the second waits and counts the first.
 */
export async function assertIntegrationLimit(
  tx: Prisma.TransactionClient,
  kind: 'connections' | 'secrets' | 'syncs',
  companyId: string,
  max: number,
  count: () => Promise<number>,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-limit:${kind}:${companyId}`}, 0))`;
  const n = await count();
  if (n >= max) {
    throw new ForbiddenException({
      code: 'INTEGRATION_LIMIT_REACHED',
      message: `This company has ${n} ${kind}, the most it may have. Delete one before adding another.`,
      limit: max,
    });
  }
}
