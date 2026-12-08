import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type SubscriptionCoupon } from '@prisma/client';
import { orderAmountPaise, type BillingInterval } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { runOnce } from '../platform/platform-once';
import type { CreateCouponDto, UpdateCouponDto } from './dto/coupon.dto';

/** Razorpay will not take an order below ₹1, so a coupon never brings the price under it. */
export const MIN_ORDER_PAISE = 100;

export type PaidPlan = 'pro' | 'plus';

export type CouponQuote = {
  couponId: string;
  code: string;
  description: string | null;
  baseAmountPaise: number;
  discountPaise: number;
  amountPaise: number;
};

export type CouponWithUsage = SubscriptionCoupon & { redemptions: number };

type Admin = { id: string; email: string };

const SCOPE = 'platform-coupons';

/** The coupon fields of a change, without its reason and request id (what the change must repeat to be a replay). */
function changeFields<T extends { reason: string; requestId: string }>(dto: T): Omit<T, 'reason' | 'requestId'> {
  const { reason: _reason, requestId: _requestId, ...fields } = dto;
  return fields;
}

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

/** The price after the coupon, never below MIN_ORDER_PAISE (or the base price, if that is lower). */
export function discountedAmount(
  coupon: Pick<SubscriptionCoupon, 'discountType' | 'percentOff' | 'amountOffPaise'>,
  basePaise: number,
): number {
  const off =
    coupon.discountType === 'PERCENT'
      ? Math.round((basePaise * (coupon.percentOff ?? 0)) / 100)
      : (coupon.amountOffPaise ?? 0);
  return Math.max(Math.min(basePaise, MIN_ORDER_PAISE), basePaise - off);
}

@Injectable()
export class CouponService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Checks a code for this plan, billing cycle and workspace and prices the order.
   * Throws a BadRequestException whose message can be shown to the customer.
   * The coupon table is platform data, so this runs with system access.
   */
  quote(args: { code: string; plan: PaidPlan; billing: BillingInterval; companyId?: string | null; now?: Date }): Promise<CouponQuote> {
    return TenantContext.runWithSystemAccess(async () => {
      const code = normalizeCouponCode(args.code);
      if (!code) throw new BadRequestException('Enter a coupon code.');
      const coupon = await this.prisma.subscriptionCoupon.findUnique({ where: { code } });
      if (!coupon || !coupon.active) throw new BadRequestException('This coupon code is not valid.');
      const now = args.now ?? new Date();
      if (coupon.validFrom && coupon.validFrom > now) throw new BadRequestException('This coupon is not active yet.');
      if (coupon.validUntil && coupon.validUntil < now) throw new BadRequestException('This coupon has expired.');
      if (coupon.plans.length > 0 && !coupon.plans.includes(args.plan)) {
        throw new BadRequestException(`This coupon does not apply to the ${args.plan === 'pro' ? 'Pro' : 'Plus'} plan.`);
      }
      if (coupon.billingCycles.length > 0 && !coupon.billingCycles.includes(args.billing)) {
        throw new BadRequestException(`This coupon does not apply to ${args.billing} billing.`);
      }
      if (args.companyId) {
        const usedHere = await this.prisma.subscriptionPayment.count({
          where: { couponId: coupon.id, companyId: args.companyId, status: 'paid' },
        });
        if (usedHere > 0) throw new BadRequestException('This workspace has already used this coupon.');
      }
      if (coupon.maxRedemptions != null) {
        const used = await this.countRedemptions(coupon.id);
        if (used >= coupon.maxRedemptions) throw new BadRequestException('This coupon has been fully used.');
      }
      const baseAmountPaise = orderAmountPaise(args.plan, args.billing);
      const amountPaise = discountedAmount(coupon, baseAmountPaise);
      return {
        couponId: coupon.id,
        code: coupon.code,
        description: coupon.description,
        baseAmountPaise,
        discountPaise: baseAmountPaise - amountPaise,
        amountPaise,
      };
    });
  }

  /** Workspaces that have paid with the coupon (each workspace can use a code once). */
  private async countRedemptions(couponId: string): Promise<number> {
    const rows = await this.prisma.subscriptionPayment.findMany({
      where: { couponId, status: 'paid' },
      distinct: ['companyId'],
      select: { companyId: true },
    });
    return rows.length;
  }

  list(): Promise<CouponWithUsage[]> {
    return TenantContext.runWithSystemAccess(async () => {
      const coupons = await this.prisma.subscriptionCoupon.findMany({ orderBy: { createdAt: 'desc' } });
      if (coupons.length === 0) return [];
      const paid = await this.prisma.subscriptionPayment.findMany({
        where: { couponId: { in: coupons.map((c) => c.id) }, status: 'paid' },
        distinct: ['couponId', 'companyId'],
        select: { couponId: true },
      });
      const counts = new Map<string, number>();
      for (const row of paid) if (row.couponId) counts.set(row.couponId, (counts.get(row.couponId) ?? 0) + 1);
      return coupons.map((c) => ({ ...c, redemptions: counts.get(c.id) ?? 0 }));
    });
  }

  /** Creates a coupon once per request id; a repeat returns the first result with replayed: true. */
  async create(dto: CreateCouponDto, admin: Admin): Promise<{ coupon: SubscriptionCoupon; replayed: boolean }> {
    const fields = changeFields(dto);
    const data = this.validated(fields);
    const code = normalizeCouponCode(dto.code);
    try {
      const outcome = await runOnce(
        this.prisma,
        { scope: SCOPE, requestId: dto.requestId, payload: { op: 'create', ...fields, reason: dto.reason }, adminId: admin.id },
        async (tx) => {
          if (await tx.subscriptionCoupon.findUnique({ where: { code }, select: { id: true } })) {
            throw new ConflictException('A coupon with this code already exists.');
          }
          return tx.subscriptionCoupon.create({ data: { ...data, code, createdByEmail: admin.email } });
        },
      );
      return { coupon: outcome.value, replayed: outcome.replayed };
    } catch (err) {
      // Two admins creating the same code at once: the unique index refuses the second.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('A coupon with this code already exists.');
      }
      throw err;
    }
  }

  /** Changes a coupon (or switches it on/off) once per request id. */
  async update(
    id: string,
    dto: UpdateCouponDto,
    admin: Admin,
  ): Promise<{ before: SubscriptionCoupon; after: SubscriptionCoupon; replayed: boolean }> {
    const fields = changeFields(dto);
    const outcome = await runOnce(
      this.prisma,
      { scope: SCOPE, requestId: dto.requestId, payload: { op: 'update', id, ...fields, reason: dto.reason }, adminId: admin.id },
      async (tx) => {
      const before = await tx.subscriptionCoupon.findUnique({ where: { id } });
      if (!before) throw new NotFoundException('Coupon not found');
      const merged = this.validated({
        discountType: dto.discountType ?? (before.discountType as 'PERCENT' | 'AMOUNT'),
        percentOff: dto.percentOff !== undefined ? dto.percentOff : before.percentOff,
        amountOffPaise: dto.amountOffPaise !== undefined ? dto.amountOffPaise : before.amountOffPaise,
        maxRedemptions: dto.maxRedemptions !== undefined ? dto.maxRedemptions : before.maxRedemptions,
        plans: dto.plans ?? (before.plans as PaidPlan[]),
        billingCycles: dto.billingCycles ?? (before.billingCycles as BillingInterval[]),
        validFrom: dto.validFrom !== undefined ? dto.validFrom : before.validFrom?.toISOString() ?? null,
        validUntil: dto.validUntil !== undefined ? dto.validUntil : before.validUntil?.toISOString() ?? null,
        description: dto.description !== undefined ? dto.description : before.description,
      });
      const after = await tx.subscriptionCoupon.update({
        where: { id },
        data: { ...merged, ...(dto.active !== undefined ? { active: dto.active } : {}) },
      });
      return { before, after };
      },
    );
    return { ...outcome.value, replayed: outcome.replayed };
  }

  /** Checks the combination of fields and returns the columns to write (code excluded). */
  private validated(dto: Omit<CreateCouponDto, 'code' | 'reason' | 'requestId'>) {
    const isPercent = dto.discountType === 'PERCENT';
    if (isPercent && !(dto.percentOff && dto.percentOff >= 1 && dto.percentOff <= 100)) {
      throw new BadRequestException('Percent off must be between 1 and 100.');
    }
    if (!isPercent && !(dto.amountOffPaise && dto.amountOffPaise > 0)) {
      throw new BadRequestException('Amount off must be more than ₹0.');
    }
    const validFrom = dto.validFrom ? new Date(dto.validFrom) : null;
    const validUntil = dto.validUntil ? new Date(dto.validUntil) : null;
    if (validFrom && validUntil && validUntil <= validFrom) {
      throw new BadRequestException('The end date must be after the start date.');
    }
    return {
      description: dto.description?.trim() || null,
      discountType: dto.discountType,
      percentOff: isPercent ? dto.percentOff! : null,
      amountOffPaise: isPercent ? null : dto.amountOffPaise!,
      maxRedemptions: dto.maxRedemptions ?? null,
      plans: [...new Set(dto.plans ?? [])],
      billingCycles: [...new Set(dto.billingCycles ?? [])],
      validFrom,
      validUntil,
    };
  }
}
