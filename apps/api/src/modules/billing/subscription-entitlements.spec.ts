import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionPlan } from '@prisma/client';
import { REQUIRES_PLAN_FEATURE_KEY } from './decorators/requires-plan-feature.decorator';
import { PlanFeatureGuard } from './guards/plan-feature.guard';
import { SubscriptionService } from './subscription.service';

function service(plan: SubscriptionPlan, grants: { feature: string; endsAt: Date | null; revokedAt: Date | null }[]) {
  const findUnique = jest.fn().mockResolvedValue({ subscriptionPlan: plan, featureGrants: grants });
  const svc = new SubscriptionService({ company: { findUnique } } as never);
  return { svc, findUnique };
}

function ctx(companyId: string): ExecutionContext {
  const handler = () => undefined;
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ method: 'POST', user: { companyId } }) }),
  } as unknown as ExecutionContext;
}

describe('SubscriptionService.entitlements and PlanFeatureGuard with grants', () => {
  const reflector = { getAllAndOverride: (key: string) => (key === REQUIRES_PLAN_FEATURE_KEY ? { feature: 'einvoicing' } : undefined), get: () => undefined } as unknown as Reflector;

  it('refuses a Growth-only feature to a Starter shop without a grant, as before', async () => {
    const { svc } = service(SubscriptionPlan.PRO, []);
    await expect(new PlanFeatureGuard(reflector, svc).canActivate(ctx('c1'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets it through with a grant, from the same single cached lookup as the plan', async () => {
    const { svc, findUnique } = service(SubscriptionPlan.PRO, [{ feature: 'einvoicing', endsAt: null, revokedAt: null }]);
    const guard = new PlanFeatureGuard(reflector, svc);
    await expect(guard.canActivate(ctx('c1'))).resolves.toBe(true);
    await expect(guard.canActivate(ctx('c1'))).resolves.toBe(true);
    expect(await svc.currentPlan('c1')).toBe(SubscriptionPlan.PRO);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('closes when the grant ends, even while the plan is cached', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-03-01T00:00:00Z'));
    try {
      const { svc, findUnique } = service(SubscriptionPlan.PRO, [{ feature: 'einvoicing', endsAt: new Date('2027-03-01T00:00:30Z'), revokedAt: null }]);
      expect(await svc.isEntitled('c1', 'einvoicing')).toBe(true);
      jest.setSystemTime(new Date('2027-03-01T00:00:31Z'));
      expect(await svc.isEntitled('c1', 'einvoicing')).toBe(false);
      expect(findUnique).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads again after a grant change clears the cache', async () => {
    const { svc, findUnique } = service(SubscriptionPlan.PRO, []);
    await svc.entitlements('c1');
    svc.clearWriteBlockCache('c1');
    await svc.entitlements('c1');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('shows a granted feature as open in the snapshot web and desktop read', () => {
    const { svc } = service(SubscriptionPlan.PRO, []);
    const company = { subscriptionPlan: SubscriptionPlan.PRO, billingCycle: null, subscriptionStatus: 'ACTIVE' as const, trialStartsAt: null, trialEndsAt: null, subscriptionEndsAt: null };
    expect(svc.toSnapshot(company).features.einvoicing).toBe(false);
    expect(svc.toSnapshot(company, null, new Set(['einvoicing'])).features.einvoicing).toBe(true);
    expect(svc.toSnapshot(company, null, new Set(['einvoicing'])).features.api).toBe(false);
  });
});
