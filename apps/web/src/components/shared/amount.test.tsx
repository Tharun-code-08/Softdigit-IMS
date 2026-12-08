import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Amount } from './amount';
import { formatCompactMoney } from '@/lib/format-money';

describe('Amount', () => {
  it('formats money with two decimals and tabular figures', () => {
    render(<Amount value={123456.5} />);
    const el = screen.getByText('₹1,23,456.50');
    expect(el).toHaveClass('tabular-nums');
  });

  it('marks negatives in brackets and colour when signed', () => {
    const { container } = render(<Amount value={-500} signed />);
    expect(container.textContent).toContain('(₹500.00)');
    expect(container.firstChild).toHaveClass('text-destructive');
    expect(screen.getByText('minus ₹500.00')).toHaveClass('sr-only');
  });

  it('can blank zero and drop the symbol', () => {
    const { container, rerender } = render(<Amount value={0} blankZero />);
    expect(container.textContent).toBe('');
    rerender(<Amount value={42} currency={false} />);
    expect(container.textContent).toBe('42.00');
  });
});

describe('formatCompactMoney', () => {
  it('uses thousand, lakh and crore for Indian locales', () => {
    const inr = { locale: 'en-IN', currency: 'INR' };
    expect(formatCompactMoney(950, inr)).toBe('₹950');
    expect(formatCompactMoney(12_500, inr)).toBe('₹12.5K');
    expect(formatCompactMoney(340_000, inr)).toBe('₹3.4 L');
    expect(formatCompactMoney(12_000_000, inr)).toBe('₹1.2 Cr');
    expect(formatCompactMoney(-250_000, inr)).toBe('-₹2.5 L');
  });

  it('uses compact notation elsewhere', () => {
    expect(formatCompactMoney(1_200_000, { locale: 'en-US', currency: 'USD' })).toBe('$1.2M');
  });
});
