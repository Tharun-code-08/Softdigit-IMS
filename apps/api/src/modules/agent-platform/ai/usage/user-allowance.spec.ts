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

describe('UserAllowanceService: one turn at a time', () => {
  type Hold = { id: string; userId: string; turnId: string; createdAt: Date; expiresAt: Date; settledAt: Date | null };
  type Where = { userId?: string; turnId?: string | { not?: string; in?: string[] }; settledAt: null; expiresAt?: { gt: Date }; createdAt?: { lt: Date } };
  const MINUTE = 60_000;

  function harness(...open: Array<Partial<Hold> & { turnId: string }>) {
    const holds: Hold[] = open.map((hold, i) => ({ id: `old-${i}`, userId: 'u1', createdAt: new Date(now.getTime() - MINUTE), expiresAt: new Date(now.getTime() + 9 * MINUTE), settledAt: null, ...hold }));
    const found = ({ userId, turnId, expiresAt, createdAt }: Where) =>
      holds.filter((h) => {
        const turn = typeof turnId === 'string' ? h.turnId === turnId : turnId?.not ? h.turnId !== turnId.not : turnId?.in ? turnId.in.includes(h.turnId) : true;
        return h.settledAt === null && turn && (!userId || h.userId === userId) && (!expiresAt || h.expiresAt > expiresAt.gt) && (!createdAt || h.createdAt < createdAt.lt);
      });
    const prisma = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      aiUsageReservation: {
        count: jest.fn(async ({ where }: { where: Where }) => found(where).length),
        findMany: jest.fn(async ({ where }: { where: Where }) => found(where)),
        create: jest.fn(async ({ data }: { data: Omit<Hold, 'id' | 'settledAt' | 'createdAt'> }) => {
          const hold = { ...data, id: `new-${holds.length}`, createdAt: now, settledAt: null };
          holds.push(hold);
          return hold;
        }),
        updateMany: jest.fn(async ({ where, data }: { where: Where; data: { settledAt: Date } }) => {
          const hit = found(where);
          for (const hold of hit) hold.settledAt = data.settledAt;
          return { count: hit.length };
        }),
      },
      aiUsageLog: { aggregate: jest.fn().mockResolvedValue({ _sum: { costMicros: 0n } }) },
      companyMembership: { findMany: jest.fn().mockResolvedValue([]) },
      aiAllowanceGrant: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma)),
    };
    return { holds, service: new UserAllowanceService(prisma as never, { get: () => undefined } as never) };
  }
  const openTurns = (holds: Hold[]) => holds.filter((h) => h.settledAt === null).map((h) => h.turnId);

  it('takes over the hold that the same turn left behind', async () => {
    const h = harness({ turnId: 't1' });
    await expect(h.service.reserve('u1', 't1', { resumes: true, now })).resolves.toMatchObject({ allowed: true });
    expect(h.holds).toHaveLength(2);
    expect(openTurns(h.holds)).toEqual(['t1']);
  });

  it('refuses beside another turn of the person, and leaves the hold of that turn alone', async () => {
    const h = harness({ turnId: 't1' });
    await expect(h.service.reserve('u1', 't2', { resumes: true, now })).resolves.toMatchObject({ allowed: false, reason: 'turn_in_progress' });
    expect(openTurns(h.holds)).toEqual(['t1']);
  });

  it('refuses the same turn a second time unless the caller says that it runs once at a time', async () => {
    const h = harness({ turnId: 't1' });
    await expect(h.service.reserve('u1', 't1', { now })).resolves.toMatchObject({ allowed: false, reason: 'turn_in_progress' });
    expect(openTurns(h.holds)).toEqual(['t1']);
  });

  it('says whether the person is busy with something else', async () => {
    const h = harness({ turnId: 't1' });
    expect(await h.service.turnInProgress('u1', { now })).toBe(true);
    expect(await h.service.turnInProgress('u1', { exceptTurn: 't1', now })).toBe(false);
    expect(await h.service.turnInProgress('u1', { exceptTurn: 't2', now })).toBe(true);
    expect(await h.service.turnInProgress('u2', { now })).toBe(false);
  });

  it('finds and ends only the holds from before a moment', async () => {
    const before = new Date(now.getTime() - 30_000);
    const h = harness({ turnId: 'old' }, { turnId: 'kept' }, { turnId: 'over', expiresAt: new Date(now.getTime() - 1) }, { turnId: 'new', createdAt: now });
    expect(await h.service.turnsHeldBefore(before, now)).toEqual(['old', 'kept']);
    expect(await h.service.settleTurns(['old', 'new'], before)).toBe(1);
    expect(openTurns(h.holds)).toEqual(['kept', 'over', 'new']);
    expect(await h.service.settleTurns([], before)).toBe(0);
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
