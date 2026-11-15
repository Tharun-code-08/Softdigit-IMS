import { Prisma } from '@prisma/client';
import { computeTds, isIndividualPan, STANDARD_TDS_SECTIONS, supplierPan } from './tds';

const D = (n: number) => new Prisma.Decimal(n);
const section = (code: string) => STANDARD_TDS_SECTIONS.find((s) => s.code === code)!;
const COMPANY = 'AABCT1332L';
const PERSON = 'ABCPT1234D';
const tds = (code: string, pan: string | null, base: number, priorBase = 0, priorTds = 0, certificate?: { rate: number; remaining: number }) =>
  computeTds(section(code), { pan, base: D(base), priorBase: D(priorBase), priorTds: D(priorTds), certificate: certificate ? { rate: D(certificate.rate), remaining: D(certificate.remaining) } : null });

describe('TDS', () => {
  it("reads a supplier's PAN, else the one inside its GSTIN", () => {
    expect(supplierPan({ vatNumber: ' aabct1332l ', taxId: null })).toBe(COMPANY);
    expect(supplierPan({ vatNumber: null, taxId: '29AABCT1332L1ZA' })).toBe(COMPANY);
    // A VAT number that is not a PAN says nothing; the GSTIN's PAN then applies.
    expect(supplierPan({ vatNumber: 'GB123456789', taxId: null })).toBeNull();
    expect(supplierPan({ vatNumber: 'GB123456789', taxId: '29AABCT1332L1ZA' })).toBe(COMPANY);
    expect(supplierPan(null)).toBeNull();
    expect([isIndividualPan(PERSON), isIndividualPan(COMPANY)]).toEqual([true, false]);
  });

  it('deducts nothing below the thresholds, and on a bill above the single-bill threshold', () => {
    expect(tds('194C', COMPANY, 25000)).toMatchObject({ amount: D(0), note: 'below the 194C thresholds' });
    // A company at 2%, an individual at 1%, no PAN at 20%.
    expect(tds('194C', COMPANY, 40000).amount.toFixed(2)).toBe('800.00');
    expect(tds('194C', PERSON, 40000).amount.toFixed(2)).toBe('400.00');
    expect(tds('194C', null, 40000).amount.toFixed(2)).toBe('8000.00');
  });

  it('once the year passes the yearly threshold, deducts on the year so far, less what earlier bills deducted', () => {
    // Two earlier bills of 25,000 deducted nothing; a third of 60,000 takes the 1,000 they missed.
    const crossing = tds('194C', COMPANY, 60000, 50000, 0);
    expect(crossing.amount.toFixed(2)).toBe('2200.00');
    expect(crossing.note).toBe('194C at 2%, with 1000.00 on earlier bills this year');
    // After that, each bill takes its own.
    expect(tds('194C', COMPANY, 10000, 110000, 2200).amount.toFixed(2)).toBe('200.00');
    // A bill already deducted on the single-bill threshold is not deducted again: 1,10,000 at 2% less its 800.
    expect(tds('194C', COMPANY, 70000, 40000, 800).amount.toFixed(2)).toBe('1400.00');
  });

  it('takes 194J at 10% once the year passes 50,000', () => {
    expect(tds('194J(b)', COMPANY, 30000).amount.toFixed(2)).toBe('0.00');
    expect(tds('194J(b)', COMPANY, 30000, 30000, 0).amount.toFixed(2)).toBe('6000.00');
  });

  it('under 194Q taxes only the purchases above 50 lakh', () => {
    expect(tds('194Q', COMPANY, 200000, 4900000).amount.toFixed(2)).toBe('100.00');
    expect(tds('194Q', COMPANY, 100000, 5100000).amount.toFixed(2)).toBe('100.00');
    expect(tds('194Q', COMPANY, 100000, 1000000).amount.toFixed(2)).toBe('0.00');
  });

  it("applies a lower deduction certificate's rate to what its limit still covers", () => {
    const within = tds('194C', COMPANY, 40000, 0, 0, { rate: 0.5, remaining: 100000 });
    expect([within.amount.toFixed(2), within.rate.toString(), within.certificateUsed]).toEqual(['200.00', '0.5', true]);
    // 1,00,000 at 0.5% and the other 50,000 at 2%.
    expect(tds('194C', COMPANY, 150000, 0, 0, { rate: 0.5, remaining: 100000 }).amount.toFixed(2)).toBe('1500.00');
    // Without a PAN the certificate cannot apply.
    expect(tds('194C', null, 40000, 0, 0, { rate: 0.5, remaining: 100000 })).toMatchObject({ certificateUsed: false, amount: D(8000) });
  });

  it('rounds to whole rupees', () => {
    expect(tds('194C', COMPANY, 30025).amount.toFixed(2)).toBe('601.00');
  });

  describe('a bill partly paid in advance', () => {
    const bill = (base: number, taxedBefore: number, priorBase = 0, priorTds = 0) =>
      computeTds(section('194C'), { pan: COMPANY, base: D(base), taxedBefore: D(taxedBefore), priorBase: D(priorBase), priorTds: D(priorTds) });

    it('does not tax again what the advance was taxed on, though the whole bill meets the single-bill threshold', () => {
      // A 60,000 advance deducted its own TDS; a 50,000 bill against it deducts nothing more.
      expect(bill(50000, 50000, 60000, 1200)).toMatchObject({ amount: D(0) });
      // A 40,000 bill with 10,000 of it advanced: over 30,000, so 2% on the other 30,000.
      const partly = bill(40000, 10000, 60000, 1200);
      expect(partly.amount.toFixed(2)).toBe('600.00');
      expect(partly.note).toBe('194C at 2%; 10000.00 was taxed when paid in advance');
    });

    it('counts the advanced part towards the year once', () => {
      // The year holds the 60,000 advance; a 25,000 bill, 20,000 of it advanced, adds 5,000: 65,000, under 1,00,000.
      expect(bill(25000, 20000, 60000, 1200)).toMatchObject({ amount: D(0) });
      // Taking the year past 1,00,000 catches up on it at 2%, less what the advance deducted.
      expect(bill(25000, 0, 90000, 1200).amount.toFixed(2)).toBe('1100.00');
    });
  });
});
