import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';
import type { BillingInterval } from '@/lib/plans';

export type PaidPlan = 'pro' | 'plus';

export type CouponQuote = {
  couponId: string;
  code: string;
  description: string | null;
  /** PERCENT or AMOUNT take money off; BONUS_MONTHS adds free months at the same price. */
  kind?: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';
  bonusMonths?: number;
  baseAmountPaise: number;
  discountPaise: number;
  amountPaise: number;
};

const PLANS: PaidPlan[] = ['pro', 'plus'];

/**
 * A coupon code typed at checkout, checked against both paid plans for the chosen
 * billing period. `endpoint` is '/welcome/coupon-quote' (sign-up) or
 * '/billing/coupon-quote' (in-app upgrade). The server checks the code again when
 * the order is created, so this only shows the price.
 */
export function useCouponQuotes(endpoint: string, billing: BillingInterval) {
  const [code, setCode] = useState('');
  const [applied, setApplied] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<Partial<Record<PaidPlan, CouponQuote>>>({});
  const [planErrors, setPlanErrors] = useState<Partial<Record<PaidPlan, string>>>({});
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);

  const check = useCallback(
    async (value: string, interval: BillingInterval) => {
      const id = ++request.current;
      setChecking(true);
      setError('');
      const results = await Promise.allSettled(
        PLANS.map((plan) => api.post(endpoint, { code: value, plan, billing: interval })),
      );
      if (id !== request.current) return;
      const nextQuotes: Partial<Record<PaidPlan, CouponQuote>> = {};
      const nextErrors: Partial<Record<PaidPlan, string>> = {};
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') nextQuotes[PLANS[i]] = apiData<CouponQuote>(result.value);
        else nextErrors[PLANS[i]] = getApiErrorMessage(result.reason, 'This coupon code is not valid.');
      });
      setChecking(false);
      if (Object.keys(nextQuotes).length === 0) {
        setApplied(null);
        setQuotes({});
        setPlanErrors({});
        setError(nextErrors.pro ?? nextErrors.plus ?? 'This coupon code is not valid.');
        return;
      }
      setApplied(value.trim().toUpperCase());
      setQuotes(nextQuotes);
      setPlanErrors(nextErrors);
    },
    [endpoint],
  );

  const apply = useCallback(() => {
    const value = code.trim();
    if (!value) {
      setError('Enter a coupon code.');
      return;
    }
    void check(value, billing);
  }, [billing, check, code]);

  const clear = useCallback(() => {
    request.current += 1;
    setApplied(null);
    setQuotes({});
    setPlanErrors({});
    setError('');
    setCode('');
    setChecking(false);
  }, []);

  // A different billing period has a different price (and the code may not apply to it).
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  useEffect(() => {
    if (appliedRef.current) void check(appliedRef.current, billing);
  }, [billing, check]);

  /** The code to send with the order for this plan, when it applies to it. */
  const codeFor = (plan: PaidPlan) => (applied && quotes[plan] ? applied : undefined);

  return { code, setCode, applied, quotes, planErrors, checking, error, apply, clear, codeFor };
}

export type CouponState = ReturnType<typeof useCouponQuotes>;
