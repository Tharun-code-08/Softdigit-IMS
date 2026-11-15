import { isStaleRate, rateAgeDays, toBase } from './exchange-rates';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('exchange rates', () => {
  it('counts a rate’s age in days on the date it is used, and calls it stale past the allowed days', () => {
    expect(rateAgeDays(day('2026-11-15'), day('2026-11-15'))).toBe(0);
    expect(rateAgeDays(day('2026-11-13'), day('2026-11-16'))).toBe(3);
    expect(isStaleRate(3, 3)).toBe(false);
    expect(isStaleRate(4, 3)).toBe(true);
    expect(isStaleRate(1, 0)).toBe(true);
  });

  it('converts to the base currency, rounding half up to its decimals', () => {
    // 1,250.50 × 83.12345678 = 103,945.8827…
    expect(toBase('1250.50', '83.12345678').toFixed(2)).toBe('103945.88');
    expect(toBase('0.005', '1').toFixed(2)).toBe('0.01');
    expect(toBase('100', '0.0123', 0).toFixed(0)).toBe('1');
    expect(toBase(12, '83.5').toFixed(2)).toBe('1002.00');
  });
});
