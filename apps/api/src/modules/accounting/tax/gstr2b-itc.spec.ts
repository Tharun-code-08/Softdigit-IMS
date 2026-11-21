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
  booksReverseCharge: false,
  takenFromBooks: false,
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
      doc({ label: 'reverse charge', reverseCharge: true, booksReverseCharge: true, tax: t(500) }),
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
      doc({ label: 'up', amended: true, tax: t(120), original: t(100), originalTaken: true, books: t(120), blocked: t(10) }),
      doc({ label: 'down', amended: true, tax: t(80), original: t(100), originalTaken: true, books: t(80) }),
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
    const purchase = (reverseCharge: boolean, lines: ReturnType<typeof line>[], partyGstin: string | null = '29AAFCM4321P1Z2') =>
      ({ date: '2026-11-05', documentType: 'BILL', documentId: 'b', number: 'B', reference: null, partyId: 'p', partyName: 'P', partyGstin, ownGstin: null, placeOfSupply: '29', interState: false, reverseCharge, sign: 1, lines }) as unknown as RegisterDocument;
    const purchases = [purchase(false, [line(10000, 900)]), purchase(true, [line(1000, 25), line(200, 5, false)], null)];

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

  it("leaves out a document whose bill a month filed from the books already took credit on, and says so", () => {
    const r = itcFromGstr2b([doc({ label: 'now' }), doc({ label: 'MM/7 (29AAFCM4321P1Z2)', takenFromBooks: true, blocked: t(10) }), doc({ label: 'credit', documentType: 'CREDIT_NOTE', takenFromBooks: true, tax: t(50) })]);
    expect(fixed(r.others)).toEqual(fixed(t(900)));
    expect(fixed(r.blocked)).toEqual(fixed(t(0)));
    expect(fixed(r.breakdown.creditNotes)).toEqual(fixed(t(0)));
    expect(r.notes).toEqual([expect.stringMatching(/^2 documents are for bills booked in an earlier month whose GSTR-3B took credit from the books .*: MM\/7/)]);
  });

  it('takes no credit on a document the 2B and the bill disagree on as reverse charge, either way, and names it', () => {
    const r = itcFromGstr2b([
      // Forward charge in the 2B, reverse charge in the books: the books put it in 4(A)(3); not again in 4(A)(5), nor its blocked credit.
      doc({ label: 'RC/1 (29AAFCM4321P1Z2)', booksReverseCharge: true, blocked: t(20) }),
      // Reverse charge in the 2B, forward charge in the books: not taken until the bill is corrected.
      doc({ label: 'RC/2 (29AAFCM4321P1Z2)', reverseCharge: true, booksReverseCharge: false }),
      doc({ label: 'ok' }),
    ]);
    expect(fixed(r.others)).toEqual(fixed(t(900)));
    expect(fixed(r.blocked)).toEqual(fixed(t(0)));
    expect(r.notes).toHaveLength(2);
    expect(r.notes[0]).toContain('RC/2');
    expect(r.notes[1]).toContain('RC/1');
    expect(r.notes[0]).toContain('under reverse charge in GSTR-2B but not in the books');
    expect(r.notes[1]).toContain('under reverse charge in the books but not in GSTR-2B');
  });

  it("counts an amendment's rise though the amendment itself is not matched (its original's bill is, earlier), and caps blocked credit at what is taken", () => {
    const r = itcFromGstr2b([
      doc({ label: 'raised', amended: true, status: 'MISSING_IN_BOOKS', tax: t(130), original: t(100), originalTaken: true, books: null, booksReverseCharge: null }),
      doc({ label: 'short', status: 'MISMATCH', accepted: true, tax: t(30), books: t(60), blocked: t(50) }),
    ]);
    expect(fixed(r.others)).toEqual(fixed(t(60)));
    expect(fixed(r.breakdown.notInBooks)).toEqual(fixed(t(0)));
    // The bill's blocked credit (50) is more than the 2B brings (30): no more than 30 is reversed.
    expect(fixed(r.blocked)).toEqual(fixed(t(30)));
  });

  it('takes an amendment in full when its original was never taken (not in the books then, say): reversed while not in the books now', () => {
    const r = itcFromGstr2b([doc({ label: 'KC/9', amended: true, status: 'MISSING_IN_BOOKS', tax: t(1000), original: t(900), originalTaken: false, books: null, booksReverseCharge: null })]);
    expect(fixed(r.others)).toEqual(fixed(t(1000)));
    expect(fixed(r.breakdown.notInBooks)).toEqual(fixed(t(1000)));
    expect(fixed(r.reversed)).toEqual(fixed(t(1000)));
  });

  it('caps blocked credit in the heads the 2B brings when the bill has others (IGST in the 2B, CGST and SGST in the books)', () => {
    const r = itcFromGstr2b([doc({ label: 'heads', status: 'MISMATCH', accepted: true, tax: t(0, 0, 180), books: t(90), blocked: t(20) })]);
    // 40 blocked (20 + 20) of 180 IGST brought: 40, in IGST, not zero.
    expect(fixed(r.blocked)).toEqual(fixed(t(0, 0, 40)));
  });

  it('keeps the credit on bills from suppliers with no GSTIN (imports, not in any 2B) from the books', () => {
    const line = (taxable: number, igst: number) => ({ hsn: '8471', description: 'x', uom: 'NOS', quantity: D(1), rate: D(18), taxable: D(taxable), cgst: D(0), sgst: D(0), igst: D(igst), cess: D(0), itcEligible: true });
    const imported = { date: '2026-11-05', documentType: 'BILL', documentId: 'i', number: 'I', reference: null, partyId: 'p', partyName: 'Foreign', partyGstin: null, ownGstin: null, placeOfSupply: '29', interState: true, reverseCharge: false, sign: 1, lines: [line(50000, 9000)] } as unknown as RegisterDocument;
    // A registered supplier whose GSTIN is mistyped has a tax id: its bill waits for the 2B like any other.
    const mistyped = { ...imported, documentId: 'm', partyName: 'Typo Traders', partyTaxIdGiven: true, lines: [line(1000, 180)] } as unknown as RegisterDocument;
    const r = buildGstr3b([], [imported, mistyped], { others: t(100), blocked: t(0), reversed: t(0), ineligible: t(0) });
    expect(r.itc.others).toMatchObject({ igst: '9000.00', cgst: '100.00' });
  });

  describe('imports of goods from the 2B\'s import section (slice 9.4b)', () => {
    const entry = (over: Partial<ItcDocument>) => doc({ label: 'bill of entry 4567890 (INMAA1)', documentType: 'BILL_OF_ENTRY', kind: 'IMPORT', tax: t(0, 0, 13875), books: t(0, 0, 13875), ...over });

    it('takes a bill of entry\'s IGST and cess in 4(A)(1), never 4(A)(5), and reverses what the books lack in 4(B)(2)', () => {
      const r = itcFromGstr2b([
        entry({ label: 'matched', blocked: t(0, 0, 144) }),
        entry({ label: 'mismatch', status: 'MISMATCH', tax: t(0, 0, 14000, 40), books: t(0, 0, 13875, 40) }),
        entry({ label: 'missing', status: 'MISSING_IN_BOOKS', tax: t(0, 0, 9000), books: null }),
        doc({ label: 'invoice', tax: t(900) }),
      ]);
      expect(fixed(r.importGoods)).toEqual(fixed(t(0, 0, 36875, 40)));
      expect(fixed(r.others)).toEqual(fixed(t(900)));
      // The matched one's blocked credit is the imports' own part of 4(B)(1).
      expect(fixed(r.importBlocked)).toEqual(fixed(t(0, 0, 144)));
      expect(fixed(r.blocked)).toEqual(fixed(t(0)));
      expect(fixed(r.breakdown.notInBooks)).toEqual(fixed(t(0, 0, 9000)));
      expect(fixed(r.breakdown.aboveBooks)).toEqual(fixed(t(0, 0, 125)));
    });

    it('counts an amended bill of entry by its change once the original\'s credit was taken, and skips one whose month was filed from the books', () => {
      const r = itcFromGstr2b([
        entry({ label: 'amended up', amended: true, tax: t(0, 0, 15000), original: t(0, 0, 13875), originalTaken: true, books: t(0, 0, 15000) }),
        entry({ label: 'amended down', amended: true, tax: t(0, 0, 1000), original: t(0, 0, 1200), originalTaken: true }),
        entry({ takenFromBooks: true }),
      ]);
      expect(fixed(r.importGoods)).toEqual(fixed(t(0, 0, 1125)));
      expect(fixed(r.breakdown.amendmentsDown)).toEqual(fixed(t(0, 0, 200)));
      expect(r.notes.join(' ')).toContain('bill of entry 4567890 (INMAA1)');
    });
  });
});
