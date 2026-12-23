import type { Prisma } from '@prisma/client';
import { referenceWritten } from '../../common/cache/reference-cache';

/**
 * Starts every plan that was paid for in advance and is now due: a workspace that renewed on a different plan keeps
 * its current plan until the period it already paid for ends (planSwitchAt), then this moves it to the new one. One
 * statement, so a workspace is switched once however many times or on however many servers this runs; the paid-until
 * date was already set when the order was paid. Returns the workspaces switched.
 */
export async function applyDuePlanSwitches(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  now: Date = new Date(),
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE companies
       SET subscription_plan = pending_plan,
           billing_cycle = COALESCE(pending_billing_cycle, billing_cycle),
           pending_plan = NULL,
           pending_billing_cycle = NULL,
           plan_switch_at = NULL,
           updated_at = now()
     WHERE pending_plan IS NOT NULL
       AND plan_switch_at IS NOT NULL
       AND plan_switch_at <= ${now}
    RETURNING id`;
  // Raw SQL: PrismaService does not see this write to companies.
  if (rows.length) referenceWritten('Company');
  return rows.map((r) => r.id);
}
