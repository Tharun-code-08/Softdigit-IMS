import { SubscriptionPlan } from '@prisma/client';
import { entitledTo, grantedFeatures, isPlanFeature, PLAN_FEATURE_KEYS } from './feature-grants';
import { planAllowsFeature } from './plan-config';

const PLANS = Object.values(SubscriptionPlan);

describe('entitledTo (plan features plus per-shop grants)', () => {
  it('with no grant answers exactly as the plan does, for every plan and feature', () => {
    for (const plan of PLANS) {
      for (const feature of PLAN_FEATURE_KEYS) {
        expect(entitledTo(plan, feature)).toBe(planAllowsFeature(plan, feature));
        expect(entitledTo(plan, feature, new Set())).toBe(planAllowsFeature(plan, feature));
      }
    }
  });

  it('a grant opens exactly the one feature granted, and nothing else', () => {
    const grants = grantedFeatures([{ feature: 'einvoicing', endsAt: null, revokedAt: null }]);
    for (const feature of PLAN_FEATURE_KEYS) {
      const expected = feature === 'einvoicing' ? true : planAllowsFeature(SubscriptionPlan.PRO, feature);
      expect(entitledTo(SubscriptionPlan.PRO, feature, grants)).toBe(expected);
    }
  });

  it('a grant closes at its end date and when revoked', () => {
    const endsAt = new Date('2027-03-01T00:00:00Z');
    const rows = [{ feature: 'api', endsAt, revokedAt: null }];
    expect(grantedFeatures(rows, new Date('2027-02-28T23:59:59Z')).has('api')).toBe(true);
    expect(grantedFeatures(rows, endsAt).has('api')).toBe(false);
    expect(grantedFeatures([{ feature: 'api', endsAt: null, revokedAt: new Date() }]).has('api')).toBe(false);
  });

  it('ignores a stored feature name the code no longer knows', () => {
    expect(grantedFeatures([{ feature: 'teleport', endsAt: null, revokedAt: null }]).size).toBe(0);
    expect(isPlanFeature('teleport')).toBe(false);
  });
});
