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

  it('lists a tenant Enterprise page with billing and lifecycle', () => {
    const group = TENANT_GROUPS.find((g) => g.label === 'Billing & lifecycle');
    expect(group?.items.map((i) => i.path)).toEqual(['billing', 'plan-features', 'enterprise', 'lifecycle']);
  });
});
