import { SubscriptionPlan } from '@prisma/client';
import { IMPORT_LIMITS, PLAN_LIMITS, planAllowsFeature, type PlanFeature } from './plan-config';

const PLANS = [SubscriptionPlan.TRIAL, SubscriptionPlan.PRO, SubscriptionPlan.PLUS];
const FEATURES: PlanFeature[] = [
  'reports',
  'purchase_orders',
  'integrations',
  'api',
  'vendor_portal',
  'audit_rbac',
  'rfqs',
  'contracts',
  'sales_orders',
  'sales_quotations',
  'invoices',
  'payments',
  'supplier_portal',
  'backups',
  'accounting',
];

describe('every plan includes every feature', () => {
  it.each(PLANS)('allows every feature on %s', (plan) => {
    for (const feature of FEATURES) expect(planAllowsFeature(plan, feature)).toBe(true);
  });
});

describe('PLAN_LIMITS', () => {
  it.each(PLANS)('gives %s unlimited users, warehouses, SKUs and integrations', (plan) => {
    expect(PLAN_LIMITS[plan]).toEqual({ maxUsers: null, maxWarehouses: null, maxSkus: null, maxIntegrations: null });
  });
});

describe('IMPORT_LIMITS', () => {
  it('gives every plan the same import limits, with every domain and templates', () => {
    expect(IMPORT_LIMITS.TRIAL).toEqual(IMPORT_LIMITS.PLUS);
    expect(IMPORT_LIMITS.PRO).toEqual(IMPORT_LIMITS.PLUS);
    expect(IMPORT_LIMITS.TRIAL.domains).toEqual(['PRODUCTS', 'SUPPLIERS', 'CUSTOMERS', 'OPENING_STOCK', 'OPENING_BALANCES']);
    expect(IMPORT_LIMITS.TRIAL.templates).toBe(true);
    expect(IMPORT_LIMITS.TRIAL.maxRowsPerImport).toBe(50_000);
  });
});
