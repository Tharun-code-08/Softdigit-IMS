import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

/** The three per-shop limit settings an operator can change from the Limits page. */
export const LIMIT_SETTING_KEYS = {
  quotas: 'tenant-quota-overrides-v1',
  rate: 'tenant-rate-overrides-v1',
  alerts: 'tenant-operational-alerts-v1',
} as const;
export type LimitSetting = keyof typeof LIMIT_SETTING_KEYS;

/**
 * A limits save says why (kept in both audit trails), carries one request id per dialog (so a
 * double click or a retried request saves once) and the version the operator was looking at (so
 * a save over someone else's newer change is refused instead of silently replacing it).
 * `expectedVersion` is the setting's last-changed time from the read, or null when it had none.
 */
const envelope = z.strictObject({
  value: z.unknown(),
  reason: z.string().trim().min(3).max(500),
  requestId: z.uuid(),
  expectedVersion: z.iso.datetime({ offset: true }).nullable(),
});
export type LimitsChange<T> = { value: T; reason: string; requestId: string; expectedVersion: string | null };

export function parseLimitsChange<T>(body: unknown, schema: z.ZodType<T>, invalid: string): LimitsChange<T> {
  const outer = envelope.safeParse(body);
  if (!outer.success) {
    throw new BadRequestException({
      code: 'LIMITS_CHANGE_INVALID',
      message: 'Send { value, reason, requestId, expectedVersion }: a reason of 3 to 500 characters, a request id, and the version you edited.',
      details: outer.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
    });
  }
  const inner = schema.safeParse(outer.data.value);
  if (!inner.success) {
    throw new BadRequestException({ code: 'LIMITS_POLICY_INVALID', message: invalid, details: inner.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
  }
  return { ...outer.data, value: inner.data };
}

/** The version a read hands back: when the setting last changed, or null when it was never set. */
export async function limitVersion(db: Pick<Prisma.TransactionClient, 'companySetting'>, companyId: string, setting: LimitSetting): Promise<string | null> {
  const row = await db.companySetting.findUnique({ where: { companyId_key: { companyId, key: LIMIT_SETTING_KEYS[setting] } }, select: { updatedAt: true } });
  return row?.updatedAt.toISOString() ?? null;
}

/**
 * Holds the shop's setting for the rest of the transaction (two admins saving at once go one
 * after the other) and refuses the save when it changed since the operator read it.
 */
export async function assertLimitUnchanged(tx: Prisma.TransactionClient, companyId: string, setting: LimitSetting, expected: string | null) {
  const key = LIMIT_SETTING_KEYS[setting];
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${companyId}:${key}`}))`;
  const current = await limitVersion(tx, companyId, setting);
  if (current !== expected) {
    throw new ConflictException({
      code: 'LIMITS_CHANGED_SINCE_READ',
      message: 'Someone changed this limit after you opened it. Reload to see the current value, then make your change again.',
      details: { setting, expectedVersion: expected, currentVersion: current },
    });
  }
}
