import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, TENANT_GROUPS } from './navigation';

describe('navigation: leads and Enterprise', () => {
  it('lists Leads with the customer screens, next to Support', () => {
    const customers = NAV_GROUPS.find((g) => g.label === 'Customers')?.items;
    expect(customers).toContainEqual({ to: '/leads', label: 'Leads' });
    const to = customers?.map((i) => i.to) ?? [];
    expect(to.indexOf('/leads')).toBe(to.indexOf('/support') + 1);
  });

  it('lists the Pricing switch-over with the billing screens, after Coupons', () => {
    const billing = NAV_GROUPS.find((g) => g.label === 'Billing')?.items;
    expect(billing).toContainEqual({ to: '/pricing-switchover', label: 'Pricing switch-over' });
    const to = billing?.map((i) => i.to) ?? [];
    expect(to.indexOf('/pricing-switchover')).toBe(to.indexOf('/coupons') + 1);
  });

  it('keeps every tenant page, once each, in seven tabs', () => {
    expect(TENANT_GROUPS).toHaveLength(7);
    const paths = TENANT_GROUPS.flatMap((g) => g.items.map((i) => i.path));
    expect([...paths].sort()).toEqual(
      ['', 'people', 'support-access', 'billing', 'plan-features', 'enterprise', 'lifecycle', 'usage', 'limits', 'ai-allowance', 'modules', 'custom-fields', 'templates', 'features', 'effective', 'crm', 'workflows', 'approval-chain', 'policies', 'publish', 'versions', 'audit'].sort(),
    );
  });

  it('has the CRM tab between Configuration and Workflow', () => {
    expect(TENANT_GROUPS.map((g) => g.label)).toEqual(['Overview', 'People & access', 'Plan & usage', 'Configuration', 'CRM', 'Workflow', 'Releases']);
  });

  it('lists a tenant Enterprise page with billing and lifecycle', () => {
    const group = TENANT_GROUPS.find((g) => g.label === 'Plan & usage');
    expect(group?.items.map((i) => i.path).slice(0, 4)).toEqual(['billing', 'plan-features', 'enterprise', 'lifecycle']);
  });
});
