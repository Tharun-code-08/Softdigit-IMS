import { describe, expect, it } from 'vitest';
import { formatMoney, formatRegionalDate } from './format-money';

describe('regional formatting', () => {
  it('formats canonical numeric money without parsing localized input', () => {
    expect(formatMoney(1234.5, { locale: 'de-DE', currency: 'EUR' })).toContain('1.234,50');
  });

  it('renders an instant in the requested IANA time zone', () => {
    expect(formatRegionalDate('2026-03-29T00:30:00.000Z', { locale: 'en-GB', timeZone: 'Europe/London', dateStyle: 'short' })).toBe('29/03/2026');
  });
});
