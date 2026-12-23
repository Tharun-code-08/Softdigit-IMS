import { SubscriptionPlan } from '@prisma/client';
import { allowanceLimit, toAllowanceView, UserAllowanceService } from './user-allowance.service';

const USD = 1_000_000;
const now = new Date('2026-12-05T10:00:00Z');

describe('allowanceLimit', () => {
  it('is the platform default for a person with no company', () => {
    expect(allowanceLimit(5 * USD, [], [])).toEqual({ limitMicros: 5 * USD, baseMicros: 5 * USD, topUpMicros: 0 });
  });

  it("uses a company's own default, and the platform default for a company without one", () => {
    expect(allowanceLimit(5 * USD, [20 * USD], []).limitMicros).toBe(20 * USD);
    expect(allowanceLimit(5 * USD, [null], []).limitMicros).toBe(5 * USD);
  });

  it('takes the highest across the person’s companies', () => {
    expect(allowanceLimit(5 * USD, [20 * USD, 10 * USD], []).baseMicros).toBe(20 * USD);
    // A lower company default holds only when no other company gives more.
    expect(allowanceLimit(5 * USD, [2 * USD], []).baseMicros).toBe(2 * USD);
    expect(allowanceLimit(5 * USD, [2 * USD, null], []).baseMicros).toBe(5 * USD);
    expect(allowanceLimit(5 * USD, [0, 0], []).baseMicros).toBe(0);
  });

  it('adds this month’s top-ups on top of the base', () => {
    expect(allowanceLimit(5 * USD, [null], [5 * USD, 10 * USD])).toEqual({ limitMicros: 20 * USD, baseMicros: 5 * USD, topUpMicros: 15 * USD });
    expect(allowanceLimit(5 * USD, [0], [3 * USD]).limitMicros).toBe(3 * USD);
  });
});

describe('toAllowanceView', () => {
  it('shares spending and held turns against the limit', () => {
    expect(toAllowanceView(2 * USD, 0, 10 * USD, now)).toEqual({ percentUsed: 20, state: 'ok', resetsAt: '2026-12-31T18:30:00.000Z' });
    expect(toAllowanceView(7 * USD, 1 * USD, 10 * USD, now)).toMatchObject({ percentUsed: 80, state: 'near' });
    expect(toAllowanceView(10 * USD, 0, 10 * USD, now)).toMatchObject({ percentUsed: 100, state: 'reached' });
  });

  it('drops after a top-up raises the limit', () => {
    expect(toAllowanceView(5 * USD, 0, 5 * USD, now).state).toBe('reached');
    expect(toAllowanceView(5 * USD, 0, 10 * USD, now)).toMatchObject({ percentUsed: 50, state: 'ok' });
  });

  it('reads a limit of nothing as reached instead of dividing by zero', () => {
    expect(toAllowanceView(0, 0, 0, now)).toMatchObject({ percentUsed: 100, state: 'reached' });
  });
});

describe('UserAllowanceService: the allowance by plan', () => {
  const service = (env: Record<string, unknown> = {}, memberships: unknown[] = [], grants: unknown[] = []) =>
    new UserAllowanceService(
      { companyMembership: { findMany: jest.fn().mockResolvedValue(memberships) }, aiAllowanceGrant: { findMany: jest.fn().mockResolvedValue(grants) } } as never,
      { get: (key: string) => env[key] } as never,
    );
  const member = (userId: string, plan: SubscriptionPlan, own: number | null, role = 'SALES') => ({
    userId,
    role: { name: role },
    company: { subscriptionPlan: plan, aiAllowanceLimit: own === null ? null : { limitMicros: BigInt(own) } },
  });

  it('gives a staff login nothing, and keeps what the person has in another company', async () => {
    const limits = await service({}, [member('staff', SubscriptionPlan.PLUS, null, 'STAFF'), member('both', SubscriptionPlan.PLUS, null, 'STAFF'), member('both', SubscriptionPlan.PRO, null)]).limitsFor(['staff', 'both']);
    expect(limits.get('staff')!.limitMicros).toBe(0);
    expect(limits.get('both')!.limitMicros).toBe(5_000_000);
  });

  it('gives each plan its own allowance: Trial 1, Starter 5, Growth 10 US dollars', () => {
    const s = service();
    expect(s.planDefaultMicros(SubscriptionPlan.TRIAL)).toBe(1 * USD);
    expect(s.planDefaultMicros(SubscriptionPlan.PRO)).toBe(5 * USD);
    expect(s.planDefaultMicros(SubscriptionPlan.PLUS)).toBe(10 * USD);
  });

  it('lets an environment value change one plan without a deploy', () => {
    expect(service({ AI_ALLOWANCE_CENTS_PRO: 300 }).planDefaultMicros(SubscriptionPlan.PRO)).toBe(3 * USD);
    expect(service({ AI_ALLOWANCE_CENTS_PRO: 'junk' }).planDefaultMicros(SubscriptionPlan.PRO)).toBe(5 * USD);
  });

  it("counts a company without its own default at its plan's allowance, and its own default above the plan's", async () => {
    const limits = await service({}, [member('a', SubscriptionPlan.TRIAL, null), member('b', SubscriptionPlan.PRO, null), member('c', SubscriptionPlan.PRO, 20 * USD)]).limitsFor(['a', 'b', 'c'], now);
    expect(limits.get('a')!.limitMicros).toBe(1 * USD);
    expect(limits.get('b')!.limitMicros).toBe(5 * USD);
    expect(limits.get('c')!.limitMicros).toBe(20 * USD);
  });

  it('takes the highest plan among a person’s companies, and the platform default for a person with none', async () => {
    const limits = await service({ AI_USER_MONTHLY_COST_CENTS: 700 }, [member('a', SubscriptionPlan.TRIAL, null), member('a', SubscriptionPlan.PLUS, null)]).limitsFor(['a', 'nobody'], now);
    expect(limits.get('a')!.baseMicros).toBe(10 * USD);
    expect(limits.get('nobody')!.baseMicros).toBe(7 * USD);
  });
});
