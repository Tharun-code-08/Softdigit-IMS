import { Prisma } from '@prisma/client';
import type { RegisterDocument } from './gst-registers';
import { type ItcDocument, itcFromGstr2b, type Tax } from './gstr2b-itc';
import { buildGstr3b, gstr3bJson } from './gstr3b';

const D = (v: number) => new Prisma.Decimal(v);
const t = (cgst: number, sgst = cgst, igst = 0, cess = 0): Tax => ({ igst: D(igst), cgst: D(cgst), sgst: D(sgst), cess: D(cess) });
const fixed = (x: Tax) => ({ igst: x.igst.toFixed(2), cgst: x.cgst.toFixed(2), sgst: x.sgst.toFixed(2), cess: x.cess.toFixed(2) });
const doc = (over: Partial<ItcDocument>): ItcDocument => ({
  label: 'X (29AAFCM4321P1Z2)',
  documentType: 'INVOICE',
  amended: false,
  reverseCharge: false,
  itcAvailable: true,
  status: 'MATCHED',
  accepted: false,
  tax: t(900),
  original: null,
  books: t(900),
  blocked: null,
  ...over,
});

describe('GSTR-3B table 4 from GSTR-2B (slice 9.2)', () => {
  it('takes the 2B credit in 4(A)(5), and reverses what may not be kept in 4(B)', () => {
    const r = itcFromGstr2b([
      doc({ label: 'matched', blocked: t(50) }),
      doc({ label: 'mismatch', status: 'MISMATCH', tax: t(468), books: t(450) }),
      doc({ label: 'accepted', status: 'MISMATCH', accepted: true, tax: t(100), books: t(80) }),
      doc({ label: 'missing', status: 'MISSING_IN_BOOKS', tax: t(270), books: null }),
      doc({ label: 'suggested', status: 'SUGGESTED', tax: t(0, 0, 360), books: null }),
      doc({ label: 'credit note', documentType: 'CREDIT_NOTE', tax: t(90) }),
      doc({ label: 'no credit', itcAvailable: false, tax: t(30) }),
      doc({ label: 'reverse charge', reverseCharge: true, tax: t(500) }),
    ]);
    // 4(A)(5): matched 900, mismatch 468, accepted 100, missing 270 and suggested (IGST 360); not the credit note, the
    // unavailable credit or the reverse charge document.
    expect(fixed(r.others)).toEqual({ igst: '360.00', cgst: '1738.00', sgst: '1738.00', cess: '0.00' });
    // 4(B)(1): the matched bill's blocked credit.
    expect(fixed(r.blocked)).toEqual(fixed(t(50)));
    // 4(B)(2): the credit note, the documents not in the books, and the mismatch's tax above the bill (not the accepted one).
    expect(fixed(r.breakdown.creditNotes)).toEqual(fixed(t(90)));
    expect(fixed(r.breakdown.notInBooks)).toEqual({ igst: '360.00', cgst: '270.00', sgst: '270.00', cess: '0.00' });
    expect(fixed(r.breakdown.aboveBooks)).toEqual(fixed(t(18)));
    expect(fixed(r.reversed)).toEqual({ igst: '360.00', cgst: '378.00', sgst: '378.00', cess: '0.00' });
    // 4(D)(2): credit the portal says is not available.
    expect(fixed(r.ineligible)).toEqual(fixed(t(30)));
    expect(r.notes).toEqual(['Credit on 1 suggested match is reversed until confirmed on the GSTR-2B reconciliation']);
  });

  it('counts an amendment by its change from the original, or in full when the original is not here', () => {
    const r = itcFromGstr2b([
      doc({ label: 'up', amended: true, tax: t(120), original: t(100), books: t(120), blocked: t(10) }),
      doc({ label: 'down', amended: true, tax: t(80), original: t(100), books: t(80) }),
      doc({ label: 'MM/9 (29AAFCM4321P1Z2)', amended: true, tax: t(40), original: null, books: t(40) }),
    ]);
    expect(fixed(r.others)).toEqual(fixed(t(60)));
    expect(fixed(r.breakdown.amendmentsDown)).toEqual(fixed(t(20)));
    // The blocked credit came with the original; only the unmatched-original one brings its own (none here).
    expect(fixed(r.blocked)).toEqual(fixed(t(0)));
    expect(r.notes[0]).toBe('1 amended document is counted in full, as the GSTR-2B with the original is not uploaded here: MM/9 (29AAFCM4321P1Z2)');
  });

  it("puts the 2B's table 4 into GSTR-3B, with reverse charge and its blocked credit still from the books", () => {
    const line = (taxable: number, gst: number, itcEligible = true) => ({ hsn: '4819', description: 'x', uom: 'NOS', quantity: D(1), rate: D(18), taxable: D(taxable), cgst: D(gst), sgst: D(gst), igst: D(0), cess: D(0), itcEligible });
    const purchase = (reverseCharge: boolean, lines: ReturnType<typeof line>[]) =>
      ({ date: '2026-11-05', documentType: 'BILL', documentId: 'b', number: 'B', reference: null, partyId: 'p', partyName: 'P', partyGstin: null, ownGstin: null, placeOfSupply: '29', interState: false, reverseCharge, sign: 1, lines }) as unknown as RegisterDocument;
    const purchases = [purchase(false, [line(10000, 900)]), purchase(true, [line(1000, 25), line(200, 5, false)])];

    const books = buildGstr3b([], purchases);
    expect(books.itc.others).toMatchObject({ cgst: '900.00' });
    expect(books.itc.reversedRules).toMatchObject({ cgst: '5.00' });
    expect(books.itc.ineligible).toMatchObject({ cgst: '0.00' });

    const r = buildGstr3b([], purchases, { others: t(1200), blocked: t(40), reversed: t(270), ineligible: t(30) });
    expect(r.itc.others).toMatchObject({ cgst: '1200.00', sgst: '1200.00' });
    expect(r.itc.reverseCharge).toMatchObject({ cgst: '30.00' });
    expect(r.itc.available).toMatchObject({ cgst: '1230.00' });
    expect(r.itc.reversedRules).toMatchObject({ cgst: '45.00' });
    expect(r.itc.reversedOthers).toMatchObject({ cgst: '270.00' });
    expect(r.itc.net).toMatchObject({ cgst: '915.00' });
    expect(r.itc.ineligible).toMatchObject({ cgst: '30.00' });

    const json = gstr3bJson(r, '29AAACW1234K1Z9', '112026') as { itc_elg: { itc_rev: { ty: string; camt: number }[]; itc_inelg: { ty: string; camt: number }[]; itc_net: { camt: number } } };
    expect(json.itc_elg.itc_rev).toEqual([expect.objectContaining({ ty: 'RUL', camt: 45 }), expect.objectContaining({ ty: 'OTH', camt: 270 })]);
    expect(json.itc_elg.itc_inelg).toEqual([expect.objectContaining({ ty: 'RUL', camt: 0 }), expect.objectContaining({ ty: 'OTH', camt: 30 })]);
    expect(json.itc_elg.itc_net.camt).toBe(915);
  });
});
