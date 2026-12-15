import { ConfigService } from '@nestjs/config';
import { creditNotesEnabled, istMonthRange, refundBreakdown } from './platform-money.service';
import { noticeTerms, termsOf } from './enterprise-terms.service';

describe('money fixes (release 13)', () => {
  it('splits a refund into price and GST in the payment’s own proportion, CGST+SGST inside the state', () => {
    const payment = { amountPaise: 354_000, taxPaise: 54_000 };
    const intra = refundBreakdown(payment, { billingAddressSnapshot: { stateCode: '33' }, placeOfSupply: '33' }, 177_000, '33');
    expect(intra).toEqual({ amountPaise: 177_000, netPaise: 150_000, taxPaise: 27_000, cgstPaise: 13_500, sgstPaise: 13_500, igstPaise: 0 });
    const inter = refundBreakdown(payment, { billingAddressSnapshot: null, placeOfSupply: '29' }, 177_000, '33');
    expect(inter).toMatchObject({ netPaise: 150_000, taxPaise: 27_000, igstPaise: 27_000, cgstPaise: 0 });
    // Never more than was paid.
    expect(refundBreakdown(payment, null, 9_999_999, '33').amountPaise).toBe(354_000);
    // A payment without GST refunds only price.
    expect(refundBreakdown({ amountPaise: 99_900, taxPaise: 0 }, null, 50_000, '33')).toMatchObject({ netPaise: 50_000, taxPaise: 0 });
  });

  it('reads register months in India time', () => {
    const { from, to } = istMonthRange('2026-12');
    expect(from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(to.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(istMonthRange('2026-01').from.toISOString()).toBe('2025-12-31T18:30:00.000Z');
    expect(() => istMonthRange('2026-13')).toThrow();
    expect(() => istMonthRange('Dec 2026')).toThrow();
  });

  it('keeps credit notes off unless PLATFORM_CREDIT_NOTES_ENABLED is exactly true', () => {
    expect(creditNotesEnabled(new ConfigService({}))).toBe(false);
    expect(creditNotesEnabled(new ConfigService({ PLATFORM_CREDIT_NOTES_ENABLED: 'yes' }))).toBe(false);
    expect(creditNotesEnabled(new ConfigService({ PLATFORM_CREDIT_NOTES_ENABLED: 'TRUE' }))).toBe(true);
  });

  it('tells the customer the Enterprise terms but never the internal note', () => {
    const o = { label: 'Enterprise', maxUsers: 40, maxShops: null, maxSkus: 50_000, maxIntegrations: 5, agreedYearlyPaise: 12_000_000, notes: 'Agreed with the owner on a call; 10% off' };
    const lines = noticeTerms(o);
    expect(lines).toEqual([
      ['Shown as', 'Enterprise'],
      ['Users', '40'],
      ['Plants', 'As the plan'],
      ['Products', '50,000'],
      ['Integrations', '5'],
      ['Agreed yearly price', 'INR 1,20,000 + GST'],
    ]);
    expect(JSON.stringify(lines)).not.toContain('10% off');
    expect(termsOf(o)).toMatchObject({ notes: o.notes, maxShops: null });
    expect(termsOf(null)).toBeNull();
  });
});
