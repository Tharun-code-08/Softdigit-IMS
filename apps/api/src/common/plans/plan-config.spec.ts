import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { CUSTOM_FIELDS_PER_MODULE, IMPORT_LIMITS, PLAN_LIMITS, TRIAL_DOCUMENT_CAPS, WORKSPACE_MAIL_DAILY_CAP, isSubscriptionEntitled, planAllowsFeature, planNeededFor, type PlanFeature } from './plan-config';

const ALL_FEATURES: PlanFeature[] = [
  'reports', 'purchase_orders', 'integrations', 'api', 'vendor_portal', 'audit_rbac', 'rfqs', 'contracts',
  'sales_orders', 'sales_quotations', 'invoices', 'payments', 'supplier_portal', 'backups', 'accounting',
  'pricing', 'customer_groups', 'serials', 'dispatch', 'eway_bills', 'pos', 'accounting_standard', 'accounting_advanced', 'gst_returns', 'einvoicing',
  'enterprise_reports', 'customization', 'backup_automation', 'report_export', 'workspace_mail', 'whatsapp_documents',
];
const allowed = (plan: SubscriptionPlan) => ALL_FEATURES.filter((feature) => planAllowsFeature(plan, feature)).sort();

describe('planAllowsFeature', () => {
  it('allows all features on Plus', () => {
    expect(allowed(SubscriptionPlan.PLUS)).toEqual([...ALL_FEATURES].sort());
  });

  it('blocks only the Plus features on Pro', () => {
    expect(ALL_FEATURES.filter((feature) => !planAllowsFeature(SubscriptionPlan.PRO, feature)).sort()).toEqual(['api', 'audit_rbac', 'backup_automation', 'customization', 'dispatch', 'einvoicing', 'enterprise_reports']);
    // The counter, e-way bills, price lists, customer groups and serial numbers start at Pro.
    for (const feature of ['pos', 'eway_bills', 'pricing', 'customer_groups', 'serials'] as const) {
      expect(planAllowsFeature(SubscriptionPlan.PRO, feature)).toBe(true);
    }
    // The vendor portal is the supplier portal: one feature, on Pro and Plus.
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'supplier_portal')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'vendor_portal')).toBe(true);
  });

  it('gives Starter all of accounting', () => {
    for (const feature of ['accounting', 'accounting_standard', 'accounting_advanced'] as const) {
      expect(planAllowsFeature(SubscriptionPlan.PRO, feature)).toBe(true);
      expect(planAllowsFeature(SubscriptionPlan.PLUS, feature)).toBe(true);
      expect(planAllowsFeature(SubscriptionPlan.TRIAL, feature)).toBe(false);
    }
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'gst_returns')).toBe(true);
  });

  it('gives Trial everything Starter has except accounting, the workspace address and WhatsApp documents', () => {
    const missing = ALL_FEATURES.filter((feature) => planAllowsFeature(SubscriptionPlan.PRO, feature) && !planAllowsFeature(SubscriptionPlan.TRIAL, feature)).sort();
    expect(missing).toEqual(['accounting', 'accounting_advanced', 'accounting_standard', 'whatsapp_documents', 'workspace_mail']);
    // The trial still stops at Starter: no Growth features.
    for (const feature of ['api', 'audit_rbac', 'dispatch', 'einvoicing', 'enterprise_reports', 'customization', 'backup_automation'] as const) {
      expect(planAllowsFeature(SubscriptionPlan.TRIAL, feature)).toBe(false);
    }
    // The counter, e-way bills and report downloads are open so the trial can show them.
    for (const feature of ['pos', 'eway_bills', 'report_export', 'serials', 'pricing'] as const) {
      expect(planAllowsFeature(SubscriptionPlan.TRIAL, feature)).toBe(true);
    }
  });

  it('never gives a lower plan a feature the next plan lacks', () => {
    for (const feature of ALL_FEATURES) {
      if (planAllowsFeature(SubscriptionPlan.TRIAL, feature)) expect(planAllowsFeature(SubscriptionPlan.PRO, feature)).toBe(true);
      if (planAllowsFeature(SubscriptionPlan.PRO, feature)) expect(planAllowsFeature(SubscriptionPlan.PLUS, feature)).toBe(true);
    }
  });
});

describe('PLAN_LIMITS', () => {
  it('caps every plan: Trial 2 users, Starter 3, Growth 6', () => {
    expect(PLAN_LIMITS.TRIAL).toEqual({ maxUsers: 2, maxWarehouses: 1, maxSkus: 500, maxIntegrations: 1 });
    expect(PLAN_LIMITS.PRO).toEqual({ maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000, maxIntegrations: 1 });
    expect(PLAN_LIMITS.PLUS).toEqual({ maxUsers: 6, maxWarehouses: 10, maxSkus: 50_000, maxIntegrations: 3 });
  });

  it('has no unlimited quota, and each plan allows at least as much as the one below', () => {
    for (const key of ['maxUsers', 'maxWarehouses', 'maxSkus', 'maxIntegrations'] as const) {
      const [trial, pro, plus] = [PLAN_LIMITS.TRIAL[key], PLAN_LIMITS.PRO[key], PLAN_LIMITS.PLUS[key]];
      expect([trial, pro, plus].every((value) => typeof value === 'number')).toBe(true);
      expect(trial!).toBeLessThanOrEqual(pro!);
      expect(pro!).toBeLessThan(plus!);
    }
  });
});

describe('IMPORT_LIMITS', () => {
  it('grows with the plan and keeps every import domain open, so a trial can onboard', () => {
    expect([IMPORT_LIMITS.TRIAL.maxRowsPerImport, IMPORT_LIMITS.PRO.maxRowsPerImport, IMPORT_LIMITS.PLUS.maxRowsPerImport]).toEqual([500, 5_000, 20_000]);
    expect([IMPORT_LIMITS.TRIAL.maxImportsPerMonth, IMPORT_LIMITS.PRO.maxImportsPerMonth, IMPORT_LIMITS.PLUS.maxImportsPerMonth]).toEqual([10, 100, 500]);
    expect([IMPORT_LIMITS.TRIAL.maxConcurrentImports, IMPORT_LIMITS.PRO.maxConcurrentImports, IMPORT_LIMITS.PLUS.maxConcurrentImports]).toEqual([1, 3, 5]);
    for (const limits of Object.values(IMPORT_LIMITS)) {
      expect(limits.domains).toHaveLength(5);
      expect(limits.templates).toBe(true);
    }
  });
});

describe('planNeededFor', () => {
  it('asks for any paid plan when Pro has the feature, and for Plus when only Plus has it', () => {
    expect(planNeededFor('contracts')).toBe('a paid plan');
    expect(planNeededFor('integrations')).toBe('a paid plan');
    expect(planNeededFor('supplier_portal')).toBe('a paid plan');
    expect(planNeededFor('audit_rbac')).toBe('a higher plan');
    expect(planNeededFor('api')).toBe('a higher plan');
    expect(planNeededFor('pos')).toBe('a paid plan');
    expect(planNeededFor('dispatch')).toBe('a higher plan');
    expect(planNeededFor('accounting_standard')).toBe('a paid plan');
    expect(planNeededFor('accounting_advanced')).toBe('a paid plan');
    expect(planNeededFor('einvoicing')).toBe('a higher plan');
    expect(planNeededFor('report_export')).toBe('a paid plan');
  });
});

describe('TRIAL_DOCUMENT_CAPS', () => {
  it('lets a trial try the books end to end, in small numbers', () => {
    expect(Object.fromEntries(Object.entries(TRIAL_DOCUMENT_CAPS).map(([kind, cap]) => [kind, cap.limit]))).toEqual({
      invoices: 100,
      supplier_bills: 100,
      payments: 100,
      sales_orders: 100,
      purchase_orders: 100,
      journal_entries: 50,
      bank_accounts: 1,
      fiscal_years: 1,
    });
  });
});

describe('CUSTOM_FIELDS_PER_MODULE', () => {
  it('grows with the plan, up to the platform cap on Plus', () => {
    expect(CUSTOM_FIELDS_PER_MODULE).toEqual({ TRIAL: 5, PRO: 20, PLUS: 100 });
  });
});

describe('workspace_mail', () => {
  it('starts at Pro, with a daily cap of 200 on Pro and 500 on Plus', () => {
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'workspace_mail')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'workspace_mail')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PLUS, 'workspace_mail')).toBe(true);
    expect(planNeededFor('workspace_mail')).toBe('a paid plan');
    expect(WORKSPACE_MAIL_DAILY_CAP).toEqual({ TRIAL: 0, PRO: 200, PLUS: 500 });
  });
});

describe('whatsapp_documents', () => {
  it('starts at Starter, with no cap (Meta bills the workspace)', () => {
    expect(planAllowsFeature(SubscriptionPlan.TRIAL, 'whatsapp_documents')).toBe(false);
    expect(planAllowsFeature(SubscriptionPlan.PRO, 'whatsapp_documents')).toBe(true);
    expect(planAllowsFeature(SubscriptionPlan.PLUS, 'whatsapp_documents')).toBe(true);
    expect(planNeededFor('whatsapp_documents')).toBe('a paid plan');
  });
});

describe('isSubscriptionEntitled', () => {
  const now = Date.parse('2027-02-04T00:00:00Z');
  const day = 86_400_000;
  const paid = { subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, trialEndsAt: null, subscriptionEndsAt: new Date(now + 10 * day) };
  const trial = { subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, trialEndsAt: new Date(now + day), subscriptionEndsAt: null };

  it('holds for an active paid period and through the grace days after it ends', () => {
    expect(isSubscriptionEntitled(paid, now)).toBe(true);
    expect(isSubscriptionEntitled({ ...paid, subscriptionEndsAt: new Date(now - 2 * day) }, now)).toBe(true);
    expect(isSubscriptionEntitled({ ...paid, subscriptionEndsAt: new Date(now - 4 * day) }, now)).toBe(false);
    expect(isSubscriptionEntitled({ ...paid, subscriptionEndsAt: null }, now)).toBe(true);
  });

  it('ends with the trial, and with a suspended or expired subscription', () => {
    expect(isSubscriptionEntitled(trial, now)).toBe(true);
    expect(isSubscriptionEntitled({ ...trial, trialEndsAt: new Date(now - day) }, now)).toBe(false);
    expect(isSubscriptionEntitled({ ...trial, subscriptionStatus: SubscriptionStatus.EXPIRED }, now)).toBe(false);
    expect(isSubscriptionEntitled({ ...paid, subscriptionStatus: SubscriptionStatus.SUSPENDED }, now)).toBe(false);
    expect(isSubscriptionEntitled({ ...paid, subscriptionStatus: SubscriptionStatus.EXPIRED }, now)).toBe(false);
  });
});
