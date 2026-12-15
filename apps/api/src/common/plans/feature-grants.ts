import { Prisma, SubscriptionPlan } from '@prisma/client';
import { planAllowsFeature, type PlanFeature } from './plan-config';

/** Every plan feature, in the order the Plans page lists them. Kept in step with PlanFeature by the type below. */
export const PLAN_FEATURE_KEYS = [
  'reports',
  'purchase_orders',
  'sales_orders',
  'sales_quotations',
  'invoices',
  'payments',
  'rfqs',
  'contracts',
  'pricing',
  'customer_groups',
  'serials',
  'eway_bills',
  'pos',
  'integrations',
  'supplier_portal',
  'vendor_portal',
  'backups',
  'report_export',
  'accounting',
  'accounting_standard',
  'accounting_advanced',
  'gst_returns',
  'workspace_mail',
  'whatsapp_documents',
  'dispatch',
  'einvoicing',
  'api',
  'audit_rbac',
  'enterprise_reports',
  'customization',
  'backup_automation',
] as const satisfies readonly PlanFeature[];

// Fails to compile if a PlanFeature is added without listing it here.
type Missing = Exclude<PlanFeature, (typeof PLAN_FEATURE_KEYS)[number]>;
const _complete: Missing extends never ? true : Missing = true;
void _complete;

export function isPlanFeature(value: string): value is PlanFeature {
  return (PLAN_FEATURE_KEYS as readonly string[]).includes(value);
}

/** A grant as the plan checks need it. */
export type FeatureGrantRow = { feature: string; endsAt: Date | null; revokedAt: Date | null };

/** The features granted to a workspace that are in force at `now`: not revoked, not past their end date. */
export function grantedFeatures(rows: readonly FeatureGrantRow[], now = new Date()): ReadonlySet<PlanFeature> {
  const out = new Set<PlanFeature>();
  for (const r of rows) {
    if (r.revokedAt) continue;
    if (r.endsAt && r.endsAt.getTime() <= now.getTime()) continue;
    if (isPlanFeature(r.feature)) out.add(r.feature);
  }
  return out;
}

const NONE: ReadonlySet<PlanFeature> = new Set();

/**
 * The one answer to "is this shop entitled to this feature?": its plan includes it, or a platform admin granted it to
 * this shop as a deal. With no grants this is exactly planAllowsFeature, so nothing changes for a shop without one.
 * Whether the subscription is active at all is a separate check (isSubscriptionEntitled), unchanged by grants.
 */
export function entitledTo(plan: SubscriptionPlan, feature: PlanFeature, grants: ReadonlySet<PlanFeature> = NONE): boolean {
  return planAllowsFeature(plan, feature) || grants.has(feature);
}

/** The grants in force for one workspace, read under whatever scope the caller runs in (the workspace may read its own). */
export async function loadGrantedFeatures(
  db: Pick<Prisma.TransactionClient, 'companyFeatureGrant'>,
  companyId: string,
  now = new Date(),
): Promise<ReadonlySet<PlanFeature>> {
  const rows = await db.companyFeatureGrant.findMany({ where: { companyId, revokedAt: null }, select: { feature: true, endsAt: true, revokedAt: true } });
  return grantedFeatures(rows, now);
}
