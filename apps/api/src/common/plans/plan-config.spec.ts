import { SubscriptionPlan } from '@prisma/client';
import { PLAN_LIMITS, planAllowsFeature, planNeededFor } from './plan-config';

describe('planAllowsFeature', () => {
  it('allows all features on Plus', () => {
    expect(planAllowsFeature(SubscriptionPlan.PLUS, 'api')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PLUS, 'purchase_orders')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PLUS, 'supplier_portal')).toBe(true);
  });

  it('blocks API, vendor portal, and audit RBAC on Pro', () => {
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'api')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'vendor_portal')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'audit_rbac')).toBe(false);
    // The vendor portal is the supplier portal: Plus only, as the pricing says (#240).
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'supplier_portal')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'integrations')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'sales_orders')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'purchase_orders')).toBe(true);
  });

  it('blocks all gated features on Trial', () => {
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'purchase_orders')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'reports')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'invoices')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'backups')).toBe(false);
  });
});

describe('PLAN_LIMITS integrations (#240)', () => {
  it('gives Trial no integrations, Pro two and Plus no limit', () => {
    expect(PLAN_LIMITS.TRIAL.maxIntegrations).toBe(0);
    expect(PLAN_LIMITS.PRO.maxIntegrations).toBe(2);
    expect(PLAN_LIMITS.PLUS.maxIntegrations).toBeNull();
  });
});

describe('planNeededFor', () => {
  it('asks for any paid plan when Pro has the feature, and for Plus when only Plus has it', () => {
    expect(planNeededFor('purchase_orders')).toBe('a paid plan');
    expect(planNeededFor('integrations')).toBe('a paid plan');
    expect(planNeededFor('audit_rbac')).toBe('the Plus plan');
    expect(planNeededFor('supplier_portal')).toBe('the Plus plan');
  });
});
