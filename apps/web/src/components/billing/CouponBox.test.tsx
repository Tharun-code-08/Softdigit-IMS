import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CouponState } from '@/hooks/use-coupon-quotes';
import { CouponBox } from './CouponBox';

const state = (quotes: CouponState['quotes']): CouponState => ({
  code: 'LAUNCH2',
  setCode: vi.fn(),
  applied: 'LAUNCH2',
  quotes,
  planErrors: {},
  checking: false,
  error: '',
  apply: vi.fn(),
  clear: vi.fn(),
  codeFor: vi.fn(),
});

const base = { couponId: 'c1', code: 'LAUNCH2', description: null, baseAmountPaise: 3_000_000 };

describe('CouponBox', () => {
  it('shows money off for a discount code', () => {
    render(<CouponBox coupon={state({ pro: { ...base, kind: 'PERCENT', discountPaise: 1_500_000, amountPaise: 1_500_000 } })} />);
    expect(screen.getByText(/off, pay/)).toBeInTheDocument();
  });

  it('shows free months, with the price unchanged, for a free-months code', () => {
    render(<CouponBox coupon={state({ pro: { ...base, kind: 'BONUS_MONTHS', bonusMonths: 2, discountPaise: 0, amountPaise: 3_000_000 } })} />);
    expect(screen.getByText(/2 free months added, pay/)).toBeInTheDocument();
    expect(screen.queryByText(/₹0.*off/)).not.toBeInTheDocument();
  });
});
