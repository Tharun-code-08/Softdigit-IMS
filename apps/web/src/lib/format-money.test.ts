import { describe, expect, it } from 'vitest';
import { formatMoney, formatRegionalDate, formatRegionalDateTime } from './format-money';

describe('regional formatting', () => {
  it('formats canonical numeric money without parsing localized input', () => {
    expect(formatMoney(1234.5, { locale: 'de-DE', currency: 'EUR' })).toContain('1.234,50');
  });

  it('renders an instant in the requested IANA time zone', () => {
    expect(formatRegionalDate('2026-03-29T00:30:00.000Z', { locale: 'en-GB', timeZone: 'Europe/London', dateStyle: 'short' })).toBe('29/03/2026');
  });

  it('shows a moment with its time in the workspace time zone, the same in every browser', () => {
    const india = { locale: 'en-IN', timeZone: 'Asia/Kolkata', dateStyle: 'medium' as const };
    expect(formatRegionalDateTime('2026-12-01T06:30:00Z', india)).toMatch(/1 Dec 2026.*12:00\s?pm/i);
    expect(formatRegionalDate('2026-12-01T00:00:00Z', india)).toBe('1 Dec 2026');
  });
});
