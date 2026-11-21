import { Prisma } from '@prisma/client';
import type { RegisterDocument, RegisterLine } from './gst-registers';
import { buildGstr3b, gstr3bJson } from './gstr3b';

const D = (n: number) => new Prisma.Decimal(n);
const intra = (taxable: number, rate = 5, over: Partial<RegisterLine> = {}): RegisterLine => ({
  hsn: '5007',
  description: 'Silk',
  quantity: D(1),
  uom: 'NOS',
  rate: D(rate),
  taxable: D(taxable),
  cgst: D((taxable * rate) / 200),
  sgst: D((taxable * rate) / 200),
  igst: D(0),
  cess: D(0),
  ...over,
});
const inter = (taxable: number, rate = 5, over: Partial<RegisterLine> = {}): RegisterLine => ({ ...intra(taxable, rate), cgst: D(0), sgst: D(0), igst: D((taxable * rate) / 100), ...over });
const doc = (over: Partial<RegisterDocument>): RegisterDocument => ({
  date: '2026-11-10',
  documentType: 'INVOICE',
  documentId: 'd',
  number: 'N',
  reference: null,
  partyId: 'p',
  partyName: 'Party',
  partyGstin: null,
  ownGstin: '29AAACW1234K1ZB',
  placeOfSupply: '29',
  interState: false,
  reverseCharge: false,
  sign: 1,
  lines: [],
  ...over,
});

describe('GSTR-3B', () => {
  const sales = [
    doc({ partyGstin: '29AABCT1332L1ZA', lines: [intra(20000), intra(500, 0)] }),
    doc({ placeOfSupply: '33', interState: true, lines: [inter(10000)] }),
    doc({ placeOfSupply: '27', interState: true, lines: [inter(4000, 18)] }),
    doc({ documentType: 'CREDIT_NOTE', sign: -1, placeOfSupply: '33', interState: true, lines: [inter(1000)] }),
  ];
  const purchases = [
    doc({ documentType: 'BILL', lines: [intra(4000), intra(2000, 5, { itcEligible: false }), intra(300, 0)] }),
    doc({ documentType: 'BILL', reverseCharge: true, interState: true, lines: [inter(10000)] }),
    doc({ documentType: 'RETURN', sign: -1, lines: [intra(1000)] }),
  ];

  it('totals outward supplies, nil-rated sales, reverse charge purchases and inter-state B2C by state', () => {
    const r = buildGstr3b(sales, purchases);
    expect(r.outward.taxable).toEqual({ taxable: '33000.00', igst: '1170.00', cgst: '500.00', sgst: '500.00', cess: '0.00' });
    expect(r.outward.nilExempt.taxable).toBe('500.00');
    expect(r.outward.reverseCharge).toEqual({ taxable: '10000.00', igst: '500.00', cgst: '0.00', sgst: '0.00', cess: '0.00' });
    expect(r.interStateUnregistered).toEqual([
      { placeOfSupply: '27', taxable: '4000.00', igst: '720.00' },
      { placeOfSupply: '33', taxable: '9000.00', igst: '450.00' },
    ]);
  });

  it('takes credit on purchases and reverse charge, net of returns, and reverses blocked credit', () => {
    const r = buildGstr3b(sales, purchases);
    expect(r.itc.reverseCharge).toMatchObject({ igst: '500.00' });
    // 4,000 and 2,000 at 5% less the 1,000 returned: 250 of CGST and SGST.
    expect(r.itc.others).toMatchObject({ cgst: '125.00', sgst: '125.00' });
    expect(r.itc.available).toMatchObject({ igst: '500.00', cgst: '125.00', sgst: '125.00' });
    expect(r.itc.reversedRules).toMatchObject({ cgst: '50.00', sgst: '50.00' });
    expect(r.itc.net).toMatchObject({ igst: '500.00', cgst: '75.00', sgst: '75.00' });
    expect(r.inwardExempt).toEqual({ interState: '0.00', intraState: '300.00' });
    expect(r.reverseChargeCash).toMatchObject({ igst: '500.00' });
  });

  it("writes the GST portal's JSON", () => {
    const json = gstr3bJson(buildGstr3b(sales, purchases), '29AAACW1234K1ZB', '112026') as {
      sup_details: { osup_det: unknown; osup_nil_exmp: unknown; isup_rev: unknown };
      inter_sup: { unreg_details: unknown[] };
      itc_elg: { itc_avl: { ty: string }[]; itc_rev: { ty: string; camt: number }[]; itc_net: unknown };
      inward_sup: { isup_details: unknown[] };
    };
    expect(json).toMatchObject({ gstin: '29AAACW1234K1ZB', ret_period: '112026' });
    expect(json.sup_details.osup_det).toEqual({ txval: 33000, iamt: 1170, camt: 500, samt: 500, csamt: 0 });
    expect(json.sup_details.osup_nil_exmp).toEqual({ txval: 500 });
    expect(json.inter_sup.unreg_details).toEqual([
      { pos: '27', txval: 4000, iamt: 720 },
      { pos: '33', txval: 9000, iamt: 450 },
    ]);
    expect(json.itc_elg.itc_avl.map((a) => a.ty)).toEqual(['IMPG', 'IMPS', 'ISRC', 'ISD', 'OTH']);
    expect(json.itc_elg.itc_rev[0]).toMatchObject({ ty: 'RUL', camt: 50 });
    expect(json.itc_elg.itc_net).toEqual({ iamt: 500, camt: 75, samt: 75, csamt: 0 });
    expect(json.inward_sup.isup_details).toEqual([
      { ty: 'GST', inter: 0, intra: 300 },
      { ty: 'NONGST', inter: 0, intra: 0 },
    ]);
  });

  it('takes imports of goods from bills of entry (4(A)(1)) and imports of services under reverse charge (4(A)(2)), and leaves imports out of table 5 (slice 9.4)', () => {
    const imports = [
      // Customs: 5% IGST on 2,77,500 (assessable value plus duty); uniforms with blocked credit; a 0% line.
      doc({ documentType: 'BILL_OF_ENTRY', imported: true, interState: true, lines: [inter(277500), inter(1200, 12, { itcEligible: false, cess: D(30) }), inter(5000, 0)] }),
      // A software subscription from abroad under reverse charge, part of it blocked.
      doc({ documentType: 'BILL', imported: true, reverseCharge: true, interState: true, lines: [inter(50000, 18), inter(2000, 18, { itcEligible: false })] }),
      // The overseas supplier's bill for the goods: no GST on it, and not an inward supply for table 5.
      doc({ documentType: 'BILL', imported: true, interState: true, lines: [inter(80000, 0)] }),
      // Domestic reverse charge stays 4(A)(3).
      doc({ documentType: 'BILL', reverseCharge: true, interState: true, lines: [inter(10000)] }),
    ];
    const r = buildGstr3b([], imports);
    expect(r.itc.importGoods).toEqual({ taxable: '0.00', igst: '14019.00', cgst: '0.00', sgst: '0.00', cess: '30.00' });
    expect(r.itc.importServices).toMatchObject({ igst: '9360.00', cess: '0.00' });
    expect(r.itc.reverseCharge).toMatchObject({ igst: '500.00' });
    expect(r.outward.reverseCharge).toMatchObject({ taxable: '62000.00', igst: '9860.00' });
    expect(r.itc.reversedRules).toMatchObject({ igst: '504.00', cess: '30.00' });
    expect(r.itc.available).toMatchObject({ igst: '23879.00', cess: '30.00' });
    expect(r.itc.net).toMatchObject({ igst: '23375.00', cess: '0.00' });
    expect(r.inwardExempt).toEqual({ interState: '0.00', intraState: '0.00' });
    const json = gstr3bJson(r, '29AAACW1234K1ZB', '112026') as { itc_elg: { itc_avl: unknown[] } };
    expect(json.itc_elg.itc_avl.slice(0, 3)).toEqual([
      { ty: 'IMPG', iamt: 14019, camt: 0, samt: 0, csamt: 30 },
      { ty: 'IMPS', iamt: 9360, camt: 0, samt: 0, csamt: 0 },
      { ty: 'ISRC', iamt: 500, camt: 0, samt: 0, csamt: 0 },
    ]);
  });

  it('takes 4(A)(1) and the bills of entry\'s blocked credit from the GSTR-2B when its import section was read (slice 9.4b)', () => {
    const tax = (igst: number, cess = 0) => ({ igst: D(igst), cgst: D(0), sgst: D(0), cess: D(cess) });
    const nothing = tax(0);
    const books = [doc({ documentType: 'BILL_OF_ENTRY', imported: true, interState: true, lines: [inter(277500), inter(1200, 12, { itcEligible: false })] })];
    // The books' bills of entry would give 14,019 (144 blocked); the 2B shows 13,875 and 40 of cess, 100 blocked on the matched one.
    const r = buildGstr3b([], books, { others: nothing, blocked: nothing, reversed: nothing, ineligible: nothing, importGoods: tax(13875, 40), importBlocked: tax(100) });
    expect(r.itc.importGoods).toMatchObject({ igst: '13875.00', cess: '40.00' });
    expect(r.itc.reversedRules).toMatchObject({ igst: '100.00' });
    expect(r.itc.available).toMatchObject({ igst: '13875.00', cess: '40.00' });
    // A 2B uploaded before its import section was read leaves 4(A)(1) to the books.
    const before = buildGstr3b([], books, { others: nothing, blocked: nothing, reversed: nothing, ineligible: nothing });
    expect(before.itc.importGoods).toMatchObject({ igst: '14019.00' });
    expect(before.itc.reversedRules).toMatchObject({ igst: '144.00' });
  });
});
