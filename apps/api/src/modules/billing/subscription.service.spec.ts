import { BillingCycle, SubscriptionPlan } from '@prisma/client';
import { SubscriptionService } from './subscription.service';

describe('SubscriptionService.applyBoundPayment', () => {
  function setup(payment: Record<string, unknown> | null) {
    const prisma = {
      signupIntent: { findUnique: jest.fn().mockResolvedValue(null) },
      subscriptionPayment: { findUnique: jest.fn().mockResolvedValue(payment) },
    } as any;
    const service = new SubscriptionService(prisma);
    const activate = jest.spyOn(service, 'activatePaidPlan').mockResolvedValue(undefined);
    return { service, activate };
  }

  const paid = {
    companyId: 'c1',
    status: 'paid',
    consumedAt: null,
    plan: SubscriptionPlan.PRO,
    billingCycle: BillingCycle.MONTHLY,
    amountPaise: 99900,
  };

  it('activates the plan for the organisation the order was created for', async () => {
    const { service, activate } = setup(paid);
    await expect(service.applyBoundPayment('order_1', 'pay_1')).resolves.toBe('c1');
    expect(activate).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'c1', orderId: 'order_1', paymentId: 'pay_1', plan: SubscriptionPlan.PRO }),
    );
  });

  it.each([
    ['unbound (signup) orders', { ...paid, companyId: null }],
    ['already consumed orders', { ...paid, consumedAt: new Date() }],
    ['unpaid orders', { ...paid, status: 'created' }],
    ['unknown orders', null],
  ])('leaves %s alone', async (_label, payment) => {
    const { service, activate } = setup(payment);
    await expect(service.applyBoundPayment('order_1', 'pay_1')).resolves.toBeNull();
    expect(activate).not.toHaveBeenCalled();
  });

  it('returns null when a concurrent request already applied it', async () => {
    const { service, activate } = setup(paid);
    const { BadRequestException } = require('@nestjs/common');
    activate.mockRejectedValue(new BadRequestException('Payment already consumed by a concurrent request'));
    await expect(service.applyBoundPayment('order_1', 'pay_1')).resolves.toBeNull();
  });
});

describe('SubscriptionService.endedLately', () => {
  const NOW = Date.parse('2026-12-24T06:30:00Z');
  const days = (n: number) => new Date(NOW + n * 86_400_000);
  const plan = (subscriptionEndsAt: Date | null, subscriptionStatus = 'ACTIVE') => ({ subscriptionPlan: 'PLUS', subscriptionStatus, billingCycle: 'MONTHLY', trialStartsAt: null, trialEndsAt: null, subscriptionEndsAt });
  const trial = (trialEndsAt: Date | null, subscriptionStatus = 'EXPIRED') => ({ ...plan(null, subscriptionStatus), subscriptionPlan: 'TRIAL', trialEndsAt });
  beforeEach(() => { jest.useFakeTimers({ now: NOW }); });
  afterEach(() => { jest.useRealTimers(); });

  it.each<[string, object | null, boolean]>([
    ['a plan that ended now', plan(days(0)), true],
    ['a plan, a moment before 30 days are over', plan(new Date(days(-30).getTime() + 1), 'EXPIRED'), true],
    ['a plan that ended 30 days ago', plan(days(-30), 'EXPIRED'), false],
    ['an unpaid renewal', plan(days(-14), 'SUSPENDED'), true],
    ['a plan that still runs', plan(days(1)), false],
    ['suspended while its time still runs', plan(days(100), 'SUSPENDED'), false],
    ['ended without a day', plan(null, 'EXPIRED'), false],
    ['a trial that ended yesterday', trial(days(-1)), true],
    ['a trial that ended yesterday, before the job has marked it', trial(days(-1), 'ACTIVE'), true],
    ['a trial that ended 30 days ago', trial(days(-30)), false],
    ['no company', null, false],
  ])('%s', async (_label, company, expected) => {
    const findUnique = jest.fn().mockResolvedValue(company);
    const service = new SubscriptionService({ company: { findUnique } } as any);
    expect(await service.endedLately('c1')).toBe(expected);
    // Together with the reason, in one lookup.
    await service.writeBlockReason('c1');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  it('is over on time, also between two lookups', async () => {
    const service = new SubscriptionService({ company: { findUnique: jest.fn().mockResolvedValue(plan(new Date(days(-30).getTime() + 1000), 'EXPIRED')) } } as any);
    expect(await service.endedLately('c1')).toBe(true);
    jest.setSystemTime(NOW + 1000);
    expect(await service.endedLately('c1')).toBe(false);
  });
});

describe('Subscription entitlement state enforcement', () => {
  const company = (extra = {}) => ({ subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'MONTHLY', trialStartsAt: null, trialEndsAt: null, subscriptionEndsAt: new Date(Date.now() + 86400000), ...extra });
  it('removes paid feature flags for SUSPENDED subscriptions', () => {
    const service = new SubscriptionService({} as any);
    const snapshot = service.toSnapshot(company({ subscriptionStatus: 'SUSPENDED' }) as any);
    expect(Object.values(snapshot.features).every(enabled => enabled === false)).toBe(true);
  });
  it('removes paid feature flags for EXPIRED subscriptions, except taking data out (manual backups, report downloads)', () => {
    const service = new SubscriptionService({} as any);
    const { features } = service.toSnapshot(company({ subscriptionStatus: 'EXPIRED' }) as any);
    expect(features).toMatchObject({ backups: true, reportExport: true });
    const rest = Object.entries(features).filter(([key]) => key !== 'backups' && key !== 'reportExport');
    expect(rest.every(([, enabled]) => enabled === false)).toBe(true);
  });
  it('enforces suspension on the backend even if the browser claims a paid plan', async () => {
    const service = new SubscriptionService({ company: { findUnique: jest.fn().mockResolvedValue(company({ subscriptionStatus: 'SUSPENDED' })) } } as any);
    await expect(service.assertFeature('company', 'reports')).rejects.toThrow();
  });
  it('blocks paid entitlements after the existing expiration grace period', async () => {
    const expired = company({ subscriptionEndsAt: new Date(0) });
    const service = new SubscriptionService({ company: { findUnique: jest.fn().mockResolvedValue(expired) } } as any);
    expect(service.toSnapshot(expired as any).features.api).toBe(false);
    await expect(service.assertFeature('company', 'reports')).rejects.toThrow();
  });
});
