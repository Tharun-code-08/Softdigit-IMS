import type { StatusTone } from '@/components/ui/StatusBadge';
import { api, unwrap } from './api';
import { formatRupees as rupees } from '@/lib/format';

export type CouponPlan = 'pro' | 'plus';
export type CouponCycle = 'monthly' | 'yearly';

export type Coupon = {
  id: string;
  code: string;
  description: string | null;
  discountType: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';
  percentOff: number | null;
  amountOffPaise: number | null;
  /** Free months added to the first period (BONUS_MONTHS); the price stays. */
  bonusMonths: number | null;
  /** How many workspaces may use the code; null = no limit. */
  maxRedemptions: number | null;
  /** Workspaces that have paid with it. */
  redemptions: number;
  plans: CouponPlan[];
  billingCycles: CouponCycle[];
  validFrom: string | null;
  validUntil: string | null;
  active: boolean;
  createdByEmail: string | null;
  createdAt: string;
};

export type NewCoupon = {
  code: string;
  description?: string;
  discountType: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';
  percentOff?: number;
  amountOffPaise?: number;
  bonusMonths?: number;
  maxRedemptions?: number;
  plans: CouponPlan[];
  billingCycles: CouponCycle[];
  validFrom?: string;
  validUntil?: string;
};

/** Every platform-admin change carries a reason (kept on the audit trail) and one request id per dialog. */
export type Reasoned = { reason: string; requestId: string };

export const couponsApi = {
  list: async () => unwrap<Coupon[]>((await api.get('/platform/coupons')).data),
  create: async (body: NewCoupon & Reasoned) => unwrap<Coupon>((await api.post('/platform/coupons', body)).data),
  update: async (id: string, body: Partial<Omit<NewCoupon, 'code'>> & Reasoned & { active?: boolean; maxRedemptions?: number | null }) =>
    unwrap<Coupon>((await api.patch(`/platform/coupons/${id}`, body)).data),
};

export function formatRupees(paise: number): string {
  return rupees(paise / 100);
}

export function describeDiscount(c: Pick<Coupon, 'discountType' | 'percentOff' | 'amountOffPaise'> & { bonusMonths?: number | null }): string {
  if (c.discountType === 'BONUS_MONTHS') return `${c.bonusMonths ?? 0} free month${c.bonusMonths === 1 ? '' : 's'}`;
  return c.discountType === 'PERCENT' ? `${c.percentOff}% off` : `${formatRupees(c.amountOffPaise ?? 0)} off`;
}

/** Where a coupon stands today, for the status column. */
export function couponStatus(c: Coupon, now = new Date()): { label: string; tone: StatusTone } {
  if (!c.active) return { label: 'Off', tone: 'neutral' };
  if (c.validUntil && new Date(c.validUntil) < now) return { label: 'Expired', tone: 'danger' };
  if (c.maxRedemptions != null && c.redemptions >= c.maxRedemptions) return { label: 'Used up', tone: 'danger' };
  if (c.validFrom && new Date(c.validFrom) > now) return { label: 'Scheduled', tone: 'warning' };
  return { label: 'Active', tone: 'success' };
}
