import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CouponService, MIN_ORDER_PAISE, discountedAmount, normalizeCouponCode } from './coupon.service';

// runOnce (idempotency key + transaction) is covered by its own tests; here the work runs on the mock client.
jest.mock('../platform/platform-once', () => ({
  runOnce: async (prisma: unknown, _args: unknown, work: (tx: unknown) => Promise<unknown>) => ({ replayed: false, value: await work(prisma) }),
}));

const admin = { id: 'a1', email: 'admin@example.com' };
const change = { reason: 'Diwali offer', requestId: '00000000-0000-4000-8000-000000000001' };

const base = {
  id: 'c1',
  code: 'LAUNCH50',
  description: null,
  discountType: 'PERCENT',
  percentOff: 50 as number | null,
  amountOffPaise: null as number | null,
  bonusMonths: null as number | null,
  maxRedemptions: null as number | null,
  plans: [] as string[],
  billingCycles: [] as string[],
  validFrom: null as Date | null,
  validUntil: null as Date | null,
  active: true,
  createdByEmail: 'admin@example.com',
  createdAt: new Date('2026-12-01'),
  updatedAt: new Date('2026-12-01'),
};

function setup(coupon: Partial<typeof base> | null = {}, opts: { usedHere?: number; paidCompanies?: number } = {}) {
  const prisma = {
    subscriptionCoupon: {
      findUnique: jest.fn().mockResolvedValue(coupon ? { ...base, ...coupon } : null),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    subscriptionPayment: {
      count: jest.fn().mockResolvedValue(opts.usedHere ?? 0),
      findMany: jest.fn().mockResolvedValue(Array.from({ length: opts.paidCompanies ?? 0 }, (_, i) => ({ companyId: `co${i}`, couponId: 'c1' }))),
    },
  };
  return { service: new CouponService(prisma as never), prisma };
}

describe('coupon pricing', () => {
  it('normalizes codes to upper case without spaces around them', () => {
    expect(normalizeCouponCode('  launch50 ')).toBe('LAUNCH50');
  });

  it('takes a percentage off', () => {
    expect(discountedAmount({ discountType: 'PERCENT', percentOff: 25, amountOffPaise: null }, 39900)).toBe(29925);
  });

  it('takes a fixed amount off', () => {
    expect(discountedAmount({ discountType: 'AMOUNT', percentOff: null, amountOffPaise: 10000 }, 39900)).toBe(29900);
  });

  it('keeps the price for a bonus-months coupon', () => {
    expect(discountedAmount({ discountType: 'BONUS_MONTHS', percentOff: null, amountOffPaise: null }, 3_000_000)).toBe(3_000_000);
  });

  it('never goes below ₹1, even at 100% off or a larger amount than the price', () => {
    expect(discountedAmount({ discountType: 'PERCENT', percentOff: 100, amountOffPaise: null }, 39900)).toBe(MIN_ORDER_PAISE);
    expect(discountedAmount({ discountType: 'AMOUNT', percentOff: null, amountOffPaise: 999999 }, 39900)).toBe(MIN_ORDER_PAISE);
  });
});

describe('CouponService.quote', () => {
  const args = { code: 'launch50', plan: 'pro' as const, billing: 'monthly' as const, companyId: 'co-x' };

  it('reports free months and no discount for a bonus-months coupon, at the price given', async () => {
    const { service } = setup({ discountType: 'BONUS_MONTHS', percentOff: null, bonusMonths: 2 });
    await expect(service.quote({ ...args, billing: 'yearly', basePaise: 3_000_000 })).resolves.toMatchObject({
      kind: 'BONUS_MONTHS', bonusMonths: 2, baseAmountPaise: 3_000_000, discountPaise: 0, amountPaise: 3_000_000,
    });
  });

  it('prices the order with the discount', async () => {
    const { service, prisma } = setup();
    await expect(service.quote(args)).resolves.toEqual({
      couponId: 'c1', code: 'LAUNCH50', description: null, kind: 'PERCENT', bonusMonths: 0, baseAmountPaise: 39900, discountPaise: 19950, amountPaise: 19950,
    });
    expect(prisma.subscriptionCoupon.findUnique).toHaveBeenCalledWith({ where: { code: 'LAUNCH50' } });
  });

  it.each([
    ['unknown', null, 'not valid'],
    ['switched off', { active: false }, 'not valid'],
    ['not started', { validFrom: new Date(Date.now() + 86_400_000) }, 'not active yet'],
    ['expired', { validUntil: new Date(Date.now() - 1000) }, 'expired'],
    ['for another plan', { plans: ['plus'] }, 'Pro plan'],
    ['for another billing cycle', { billingCycles: ['yearly'] }, 'monthly billing'],
  ])('refuses a code that is %s', async (_label, coupon, message) => {
    const { service } = setup(coupon);
    await expect(service.quote(args)).rejects.toThrow(message);
  });

  it('refuses a workspace that already used the code', async () => {
    const { service } = setup({}, { usedHere: 1 });
    await expect(service.quote(args)).rejects.toThrow('already used');
  });

  it('refuses once the number of workspaces is reached', async () => {
    const { service } = setup({ maxRedemptions: 2 }, { paidCompanies: 2 });
    await expect(service.quote(args)).rejects.toThrow('fully used');
  });

  it('accepts while workspaces are left', async () => {
    const { service } = setup({ maxRedemptions: 3 }, { paidCompanies: 2 });
    await expect(service.quote(args)).resolves.toMatchObject({ amountPaise: 19950 });
  });

  it('asks for a code when the box is empty', async () => {
    const { service } = setup();
    await expect(service.quote({ ...args, code: '   ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('CouponService.create', () => {
  const dto = { ...change, code: ' new10 ', discountType: 'PERCENT' as const, percentOff: 10, maxRedemptions: 5, plans: ['pro' as const] };

  it('stores the code in upper case with the creator', async () => {
    const { service, prisma } = setup(null);
    prisma.subscriptionCoupon.create.mockResolvedValue({ ...base, code: 'NEW10' });
    await expect(service.create(dto, admin)).resolves.toMatchObject({ replayed: false });
    expect(prisma.subscriptionCoupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ code: 'NEW10', percentOff: 10, amountOffPaise: null, maxRedemptions: 5, plans: ['pro'], createdByEmail: 'admin@example.com' }),
    });
  });

  it('reports a code that already exists', async () => {
    const { service } = setup();
    await expect(service.create(dto, admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('reports a duplicate created at the same moment', async () => {
    const { service, prisma } = setup(null);
    prisma.subscriptionCoupon.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    await expect(service.create(dto, admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses an end date before the start date', async () => {
    const { service } = setup();
    await expect(service.create({ ...dto, validFrom: '2027-02-01', validUntil: '2027-01-01' }, admin)).rejects.toThrow('after the start');
  });

  it('refuses an amount coupon without an amount', async () => {
    const { service } = setup();
    await expect(service.create({ ...change, code: 'X10', discountType: 'AMOUNT' }, admin)).rejects.toThrow('Amount off');
  });
});

describe('CouponService.update', () => {
  it('switches a coupon off and returns it before and after', async () => {
    const { service, prisma } = setup();
    prisma.subscriptionCoupon.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...base, ...data }));
    const result = await service.update('c1', { ...change, active: false }, admin);
    expect(result.before.active).toBe(true);
    expect(result.after.active).toBe(false);
    expect(prisma.subscriptionCoupon.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: expect.objectContaining({ active: false, percentOff: 50 }) });
  });

  it('reports a coupon that does not exist', async () => {
    const { service } = setup(null);
    await expect(service.update('nope', { ...change, active: false }, admin)).rejects.toThrow('Coupon not found');
  });
});
