import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { CouponState, PaidPlan } from '@/hooks/use-coupon-quotes';

const inr = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);

const PLAN_NAMES: Record<PaidPlan, string> = { pro: 'Pro', plus: 'Plus' };

/** "Have a coupon code?" link that opens a code box; shows what the code takes off each plan. */
export function CouponBox({ coupon, disabled, className }: { coupon: CouponState; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);

  if (coupon.applied) {
    return (
      <div role="status" className={`rounded-xl border border-emerald-300/60 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 ${className ?? ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            Coupon <span className="font-mono font-semibold">{coupon.applied}</span> applied
            {coupon.checking ? ' · updating…' : ''}
          </p>
          <button type="button" className="text-xs underline" disabled={disabled} onClick={coupon.clear}>
            Remove
          </button>
        </div>
        <ul className="mt-1 space-y-0.5 text-xs">
          {(['pro', 'plus'] as const).map((plan) => {
            const quote = coupon.quotes[plan];
            return (
              <li key={plan}>
                {PLAN_NAMES[plan]}:{' '}
                {quote
                  ? quote.kind === 'BONUS_MONTHS'
                    ? `${quote.bonusMonths} free month${quote.bonusMonths === 1 ? '' : 's'} added, pay ${inr(quote.amountPaise)}`
                    : `${inr(quote.discountPaise)} off, pay ${inr(quote.amountPaise)}`
                  : (coupon.planErrors[plan] ?? 'not available')}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" className={`text-sm font-medium text-primary max-md:min-h-10 underline-offset-2 hover:underline ${className ?? ''}`} onClick={() => setOpen(true)}>
        Have a coupon code?
      </button>
    );
  }

  return (
    <form
      className={`space-y-1 ${className ?? ''}`}
      onSubmit={(event) => {
        event.preventDefault();
        coupon.apply();
      }}
    >
      <div className="flex max-w-sm gap-2">
        <Input
          aria-label="Coupon code"
          placeholder="Coupon code"
          className="uppercase"
          value={coupon.code}
          maxLength={32}
          autoFocus
          onChange={(event) => coupon.setCode(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={disabled || coupon.checking || !coupon.code.trim()}>
          {coupon.checking ? 'Checking…' : 'Apply'}
        </Button>
      </div>
      {coupon.error && (
        <p role="alert" className="text-sm text-destructive">
          {coupon.error}
        </p>
      )}
    </form>
  );
}

export { inr as formatPaise };
