import { Prisma } from '@prisma/client';
import { exportDetails, financialYearOf, financialYearRange, gstr1InvoiceType, invoiceEndorsement } from '../../../common/utils/gst-invoice-type';
import type { RegisterDocument, RegisterLine } from './gst-registers';
import { buildGstr1, gstr1Json } from './gstr1';
import { buildGstr3b, gstr3bJson } from './gstr3b';

const D = (v: number) => new Prisma.Decimal(v);
const line = (taxable: number, rate: number, tax: { igst?: number; cgst?: number; sgst?: number } = {}, hsn = '6109'): RegisterLine => ({
  hsn,
  description: 'Cotton T-shirts',
  quantity: D(100),
  uom: 'PCS',
  rate: D(rate),
  taxable: D(taxable),
  igst: D(tax.igst ?? 0),
  cgst: D(tax.cgst ?? 0),
  sgst: D(tax.sgst ?? 0),
  cess: D(0),
});
const doc = (over: Partial<RegisterDocument>): RegisterDocument => ({
  date: '2026-11-10',
  documentType: 'INVOICE',
  documentId: over.number ?? 'd',
  number: 'INV-1',
  reference: null,
  partyId: 'p',
  partyName: 'Buyer',
  partyGstin: null,
  ownGstin: '29AAACW1234K1Z9',
  placeOfSupply: '29',
  interState: false,
  reverseCharge: false,
  sign: 1,
  lines: [],
  ...over,
});

const exportWithTax = doc({ number: 'EXP-1', placeOfSupply: '96', interState: true, invoiceType: 'EXPORT_WITH_TAX', lines: [line(200000, 5, { igst: 10000 })], exportDetails: { portCode: 'INMAA1', shippingBillNumber: '1234567', shippingBillDate: '2026-11-12' } });
const exportUnderLut = doc({ number: 'EXP-2', placeOfSupply: '96', interState: true, invoiceType: 'EXPORT_UNDER_LUT', lines: [line(300000, 5), line(1000, 0, {}, '9965')], exportDetails: { portCode: null, shippingBillNumber: null, shippingBillDate: null } });
const sezUnderLut = doc({ number: 'SEZ-1', partyGstin: '29AAACS1234E1ZX', interState: true, invoiceType: 'SEZ_UNDER_LUT', lines: [line(50000, 18)] });
const deemed = doc({ number: 'DE-1', partyGstin: '27AAACE5678F1ZY', placeOfSupply: '27', interState: true, invoiceType: 'DEEMED_EXPORT', lines: [line(10000, 18, { igst: 1800 })] });
const creditOnExport = doc({ number: 'CN-1', documentType: 'CREDIT_NOTE', sign: -1, reference: 'EXP-1', placeOfSupply: '96', interState: true, invoiceType: 'EXPORT_WITH_TAX', lines: [line(20000, 5, { igst: 1000 })] });
const regularB2c = doc({ number: 'INV-9', lines: [line(1000, 5, { cgst: 25, sgst: 25 })] });

describe('exports and SEZ supplies (slice 9.3)', () => {
  it('puts exports in table 6A, SEZ supplies and deemed exports in B2B with their type, and notes on exports in CDNUR', () => {
    const r = buildGstr1([exportWithTax, exportUnderLut, sezUnderLut, deemed, creditOnExport, regularB2c], []);
    expect(r.exp.map((e) => [e.number, e.exportType, e.portCode, e.shippingBillNumber, e.items.map((i) => `${i.rate}:${i.taxable}:${i.igst}`).join(' ')])).toEqual([
      ['EXP-1', 'WPAY', 'INMAA1', '1234567', '5:200000.00:10000.00'],
      // Under LUT: the rate kept, no IGST; a 0% line of a zero-rated supply stays in the export, not nil-rated.
      ['EXP-2', 'WOPAY', null, null, '0:1000.00:0.00 5:300000.00:0.00'],
    ]);
    expect(r.b2b.map((i) => [i.number, i.invoiceType])).toEqual([
      ['SEZ-1', 'SEWOP'],
      ['DE-1', 'DE'],
    ]);
    expect(r.cdnur.map((n) => [n.number, n.exportType])).toEqual([['CN-1', 'EXPWP']]);
    expect(r.nil).toEqual([]);
    expect(r.b2cs.map((x) => x.taxable)).toEqual(['1000.00']);
    expect(r.summary.find((x) => x.section === 'EXP')).toMatchObject({ documents: 2, taxable: '501000.00', igst: '10000.00' });
    expect(r.warnings).toContain('1 export of goods has no port code or shipping bill yet; add them on the invoice before filing.');

    const json = gstr1Json(r, '29AAACW1234K1Z9', '112026') as {
      exp: { exp_typ: string; inv: { inum: string; sbpcode?: string; sbnum?: string; sbdt?: string; itms: { txval: number; rt: number; iamt: number; csamt: number }[] }[] }[];
      b2b: { ctin: string; inv: { inum: string; inv_typ: string }[] }[];
      cdnur: { typ: string; pos?: string }[];
    };
    expect(json.exp).toEqual([
      { exp_typ: 'WPAY', inv: [{ inum: 'EXP-1', idt: '10-11-2026', val: 210000, sbpcode: 'INMAA1', sbnum: '1234567', sbdt: '12-11-2026', itms: [{ txval: 200000, rt: 5, iamt: 10000, csamt: 0 }] }] },
      { exp_typ: 'WOPAY', inv: [{ inum: 'EXP-2', idt: '10-11-2026', val: 301000, itms: [{ txval: 1000, rt: 0, iamt: 0, csamt: 0 }, { txval: 300000, rt: 5, iamt: 0, csamt: 0 }] }] },
    ]);
    expect(json.b2b.flatMap((b) => b.inv.map((i) => i.inv_typ))).toEqual(['SEWOP', 'DE']);
    expect(json.cdnur).toEqual([expect.objectContaining({ typ: 'EXPWP' })]);
    expect(json.cdnur[0].pos).toBeUndefined();
  });

  it('reports exports and SEZ supplies as zero-rated in GSTR-3B 3.1(b), never in 3.1(a) or 3.2', () => {
    const r = buildGstr3b([exportWithTax, exportUnderLut, sezUnderLut, deemed, creditOnExport, regularB2c], []);
    // 3.1(b): 200000 + 301000 + 50000 − 20000; IGST 10000 − 1000.
    expect(r.outward.zeroRated).toEqual({ taxable: '531000.00', igst: '9000.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
    // 3.1(a): the deemed export and the regular sale.
    expect(r.outward.taxable).toEqual({ taxable: '11000.00', igst: '1800.00', cgst: '25.00', sgst: '25.00', cess: '0.00' });
    expect(r.outward.nilExempt.taxable).toBe('0.00');
    expect(r.interStateUnregistered).toEqual([]);
    const json = gstr3bJson(r, '29AAACW1234K1Z9', '112026') as { sup_details: { osup_zero: { txval: number; iamt: number } } };
    expect(json.sup_details.osup_zero).toEqual({ txval: 531000, iamt: 9000, csamt: 0 });
  });

  it('checks export details: country, port code, shipping bill number and date together, not before the invoice', () => {
    const on = new Date('2026-11-10T00:00:00.000Z');
    expect(exportDetails({ exportCountry: ' us ', exportPortCode: 'inmaa1', shippingBillNumber: '1234567', shippingBillDate: '2026-11-12' }, on)).toEqual({
      exportCountry: 'US',
      exportPortCode: 'INMAA1',
      shippingBillNumber: '1234567',
      shippingBillDate: new Date('2026-11-12T00:00:00.000Z'),
    });
    expect(exportDetails({ exportCountry: 'AE' }, on)).toEqual({ exportCountry: 'AE', exportPortCode: null, shippingBillNumber: null, shippingBillDate: null });
    expect(() => exportDetails({ exportCountry: 'IN' }, on)).toThrow('not a country of destination');
    expect(() => exportDetails({ exportCountry: 'USA' }, on)).toThrow('not a country of destination');
    expect(() => exportDetails({ exportPortCode: 'MAA' }, on)).toThrow('not a port code');
    expect(() => exportDetails({ shippingBillNumber: '12345678', shippingBillDate: '2026-11-12' }, on)).toThrow('up to 7 digits');
    expect(() => exportDetails({ shippingBillNumber: '1234567' }, on)).toThrow('number and date together');
    expect(() => exportDetails({ shippingBillNumber: '1234567', shippingBillDate: '2026-11-09' }, on)).toThrow('dated before the invoice');
  });

  it('names financial years, the endorsement rule 46 asks for, and the GSTR-1 invoice types', () => {
    expect(financialYearOf(new Date('2026-04-01T00:00:00Z'))).toBe('2026-27');
    expect(financialYearOf(new Date('2027-03-31T00:00:00Z'))).toBe('2026-27');
    expect(financialYearOf(new Date('2099-12-31T00:00:00Z'))).toBe('2099-00');
    expect(financialYearRange('2026-27')).toEqual({ from: new Date('2026-04-01T00:00:00Z'), to: new Date('2027-03-31T00:00:00Z') });
    expect(financialYearRange('2026-28')).toBeNull();
    expect(invoiceEndorsement('EXPORT_UNDER_LUT')).toBe('SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX');
    expect(invoiceEndorsement('SEZ_WITH_TAX')).toBe('SUPPLY MEANT FOR SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX');
    expect(invoiceEndorsement('DEEMED_EXPORT')).toBeNull();
    expect([gstr1InvoiceType('REGULAR'), gstr1InvoiceType('SEZ_WITH_TAX'), gstr1InvoiceType('SEZ_UNDER_LUT'), gstr1InvoiceType('DEEMED_EXPORT')]).toEqual(['R', 'SEWP', 'SEWOP', 'DE']);
  });
});
