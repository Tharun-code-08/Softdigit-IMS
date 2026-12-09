import { Prisma, SubscriptionPlan } from '@prisma/client';
import { PLAN_LIMITS, type PlanLimits } from './plan-config';

/** The part of an Enterprise record that changes limits; a null field means "as the plan". */
export type LimitOverride = { maxUsers: number | null; maxShops: number | null; maxSkus: number | null; maxIntegrations: number | null };

/**
 * The limits one workspace works under: its plan's, with any Enterprise override on top. Enterprise is the Growth
 * (PLUS) plan plus a per-customer record, so an override applies on PLUS only; on any other plan it is ignored (a
 * downgrade or a trial never keeps the Enterprise numbers). The one place a limit is worked out.
 */
export function limitsFor(plan: SubscriptionPlan, override?: LimitOverride | null): PlanLimits {
  const base = PLAN_LIMITS[plan];
  if (!override || plan !== SubscriptionPlan.PLUS) return base;
  return {
    maxUsers: override.maxUsers ?? base.maxUsers,
    maxWarehouses: override.maxShops ?? base.maxWarehouses,
    maxSkus: override.maxSkus ?? base.maxSkus,
    maxIntegrations: override.maxIntegrations ?? base.maxIntegrations,
  };
}

type Db = Pick<Prisma.TransactionClient, 'companyPlanOverride' | '$queryRaw'>;

export async function loadLimitOverride(db: Pick<Prisma.TransactionClient, 'companyPlanOverride'>, companyId: string): Promise<LimitOverride | null> {
  return db.companyPlanOverride.findUnique({
    where: { companyId },
    select: { maxUsers: true, maxShops: true, maxSkus: true, maxIntegrations: true },
  });
}

/** Active products in the workspace, each counted once however many shops stock it. */
export async function countActiveSkus(db: Db, companyId: string): Promise<number> {
  const [row] = await db.$queryRaw<Array<{ n: bigint | number }>>`
    SELECT COUNT(DISTINCT pp.product_id) AS n
    FROM product_plants pp
    JOIN shops s ON s.id = pp.shop_id
    WHERE s.company_id = ${companyId}::uuid AND pp.is_active = true`;
  return Number(row?.n ?? 0);
}
