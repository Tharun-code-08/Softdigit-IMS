import { describe, expect, it } from 'vitest';
import { formatRate, rateText } from './format-money';
import { combineSplitQty, formatStockQty, splitForInput } from './split-qty';

describe('kg and g, l and ml', () => {
  it('keeps four decimals of the total', () => {
    expect(combineSplitQty('10.1234', '')).toEqual({ main: '10.1234', sub: '', total: 10.1234 });
    expect(combineSplitQty('10', '123.4').total).toBe(10.1234);
    expect(splitForInput(10.1234)).toEqual({ main: '10', sub: '123.4' });
  });

  it('carries 1000 of the small unit', () => {
    expect(combineSplitQty('2', '1250')).toEqual({ main: '3', sub: '250', total: 3.25 });
  });

  it('shows a stock quantity without trailing zeros', () => {
    expect([formatStockQty('10.1234'), formatStockQty(5), formatStockQty('2.5000')]).toEqual(['10.1234', '5', '2.5']);
  });
});

describe('rates', () => {
  it('show two decimals, up to four when they have them', () => {
    expect([7, 7.5, 7.071, 7.0714].map(rateText)).toEqual(['7.00', '7.50', '7.071', '7.0714']);
    expect(formatRate(4.6561, {}, { locale: 'en-IN', currency: 'INR' })).toBe('₹4.6561');
    expect(formatRate(140, { currency: false }, { locale: 'en-IN', currency: 'INR' })).toBe('140.00');
  });
});
