import { Prisma } from '@prisma/client';
import { type ItcDocument, itcFromGstr2b, type Tax } from './gstr2b-itc';
import { buildGstr3b, gstr3bJson } from './gstr3b';
import { type CurrentDocument, type FiledLine, overLedger, reclaimLedger, reclaimsFor, type SourceMonth } from './gstr3b-reclaims';
import { monthsBack, previousMonth } from './gstr3b-reclaims.service';

const D = (v: number) => new Prisma.Decimal(v);
const t = (cgst: number, sgst = cgst, igst = 0, cess = 0): Tax => ({ igst: D(igst), cgst: D(cgst), sgst: D(sgst), cess: D(cess) });
const fixed = (x: Tax) => ({ igst: x.igst.toFixed(2), cgst: x.cgst.toFixed(2), sgst: x.sgst.toFixed(2), cess: x.cess.toFixed(2) });
const ZERO = fixed(t(0));

const reversed = (documentKey: string, tax: Tax, over: Partial<FiledLine> = {}): FiledLine => ({ kind: 'REVERSED', filedMonth: '2026-08', sourceMonth: '2026-08', documentKey, label: documentKey, reason: 'NOT_IN_BOOKS', tax, ...over });
const reclaimed = (documentKey: string, tax: Tax, filedMonth: string): FiledLine => ({ kind: 'RECLAIMED', filedMonth, sourceMonth: '2026-08', documentKey, label: documentKey, reason: 'NOT_IN_BOOKS', tax });
const august = (docs: Record<string, CurrentDocument>): Map<string, SourceMonth> => new Map([['2026-08', new Map(Object.entries(docs))]]);
const never = () => false;

describe('GSTR-3B 4(D)(1) reclaims (slice 9.7)', () => {
  it('takes back what August reversed once the bill is booked and matched in September', () => {
    const r = reclaimsFor('2026-09', [reversed('A', t(90))], august({ A: { reversed: t(0), bookMonth: '2026-09' } }), never);
    expect(fixed(r.total)).toEqual(fixed(t(90)));
    expect(r.documents).toEqual([expect.objectContaining({ sourceMonth: '2026-08', documentKey: 'A', reason: 'NOT_IN_BOOKS' })]);
    expect(fixed(r.documents[0].reclaimed)).toEqual(fixed(t(90)));
    expect(r.notes[0]).toMatch(/^4\(D\)\(1\): credit on 1 document reversed in an earlier month is taken back/);
  });

  it('takes back nothing while the document is still reversed, and only the cleared part of a mismatch', () => {
    const r = reclaimsFor(
      '2026-09',
      [reversed('still', t(50)), reversed('above', t(18), { reason: 'ABOVE_BOOKS' })],
      // The bill was corrected so 8 of the 18 is still above it.
      august({ still: { reversed: t(50), bookMonth: null }, above: { reversed: t(8), bookMonth: '2026-08' } }),
      never,
    );
    expect(fixed(r.total)).toEqual(fixed(t(10)));
    expect(r.documents.map((d) => d.documentKey)).toEqual(['above']);
  });

  it('never takes back twice: what an earlier filed month took back is subtracted', () => {
    const lines = [reversed('A', t(18)), reclaimed('A', t(10), '2026-09')];
    expect(fixed(reclaimsFor('2026-10', lines, august({ A: { reversed: t(8), bookMonth: '2026-08' } }), never).total)).toEqual(ZERO);
    // The rest is cleared in October.
    const r = reclaimsFor('2026-10', lines, august({ A: { reversed: t(0), bookMonth: '2026-08' } }), never);
    expect(fixed(r.total)).toEqual(fixed(t(8)));
    expect(fixed(r.documents[0].reclaimedBefore)).toEqual(fixed(t(10)));
  });

  it('ignores lines of months filed on or after the month asked for', () => {
    const lines = [reversed('A', t(90)), reclaimed('A', t(90), '2026-09')];
    // September itself (as if not yet filed) still takes it back; October does not.
    expect(fixed(reclaimsFor('2026-09', lines, august({ A: { reversed: t(0), bookMonth: '2026-09' } }), never).total)).toEqual(fixed(t(90)));
    expect(fixed(reclaimsFor('2026-10', lines, august({ A: { reversed: t(0), bookMonth: '2026-09' } }), never).total)).toEqual(ZERO);
  });

  it('waits for a bill booked after the month, and skips one whose month took its credit from the books', () => {
    const later = reclaimsFor('2026-09', [reversed('A', t(90))], august({ A: { reversed: t(0), bookMonth: '2026-10' } }), never);
    expect(fixed(later.total)).toEqual(ZERO);
    expect(later.notes).toEqual([expect.stringMatching(/matched to a bill booked after this month; the credit is taken back in the bill's month: A$/)]);

    const books = reclaimsFor('2026-10', [reversed('A', t(90))], august({ A: { reversed: t(0), bookMonth: '2026-09' } }), (m) => m === '2026-09');
    expect(fixed(books.total)).toEqual(ZERO);
    expect(books.notes).toEqual([expect.stringMatching(/whose credit its own month took from the books, so it is not taken back again: A$/)]);
  });

  it("names a 2B no longer uploaded, a document no longer in it, and credit reversed again after it was taken back", () => {
    expect(reclaimsFor('2026-09', [reversed('A', t(90))], new Map([['2026-08', undefined]]), never).notes).toEqual([
      "Credit reversed in Aug 2026 cannot be checked for taking back: that month's GSTR-2B is no longer uploaded here. Upload it again",
    ]);
    expect(reclaimsFor('2026-09', [reversed('A', t(90))], august({}), never).notes[0]).toMatch(/1 document reversed in an earlier month is no longer in its GSTR-2B/);
    const again = reclaimsFor('2026-10', [reversed('A', t(90)), reclaimed('A', t(90), '2026-09')], august({ A: { reversed: t(90), bookMonth: null } }), never);
    expect(fixed(again.total)).toEqual(ZERO);
    expect(again.notes).toEqual([expect.stringMatching(/taken back in an earlier month is reversed again now .* add it to 4\(B\)\(2\) by hand if it should be: A$/)]);
  });

  it('keeps a running ledger of filed months, and flags 4(D)(1) above the balance plus this month', () => {
    const lines = [reversed('A', t(90)), reversed('B', t(10)), reclaimed('A', t(90), '2026-09'), reversed('C', t(5), { filedMonth: '2026-09', sourceMonth: '2026-09' })];
    const ledger = reclaimLedger(lines, ['2026-09', '2026-08']);
    expect(ledger.map((m) => [m.month, fixed(m.reversed).cgst, fixed(m.reclaimed).cgst, fixed(m.balance).cgst])).toEqual([
      ['2026-08', '100.00', '0.00', '100.00'],
      ['2026-09', '5.00', '90.00', '15.00'],
    ]);
    expect(overLedger(t(15), t(10), t(5))).toEqual([]);
    expect(overLedger(t(0, 0, 1), t(10), t(5))).toEqual(['igst']);
  });
});

describe('4(D)(1) in table 4 and the portal JSON', () => {
  it('lists each reclaimable 4(B)(2) reversal with its key, but not credit notes or amendments down', () => {
    const base: ItcDocument = { label: 'L', documentType: 'INVOICE', amended: false, reverseCharge: false, itcAvailable: true, status: 'MATCHED', accepted: false, tax: t(90), original: null, books: t(90), booksReverseCharge: false, takenFromBooks: false, blocked: null };
    const r = itcFromGstr2b([
      { ...base, key: 'missing', status: 'MISSING_IN_BOOKS', books: null },
      { ...base, key: 'above', status: 'MISMATCH', tax: t(100), books: t(82) },
      { ...base, key: 'accepted', status: 'MISMATCH', accepted: true, tax: t(100), books: t(82) },
      { ...base, key: 'note', documentType: 'CREDIT_NOTE' },
      { ...base, key: 'down', amended: true, original: t(120), originalTaken: true },
      { ...base, status: 'MISSING_IN_BOOKS', books: null },
    ]);
    expect(r.reversals.map((x) => [x.key, x.reason, fixed(x.tax).cgst])).toEqual([
      ['missing', 'NOT_IN_BOOKS', '90.00'],
      ['above', 'ABOVE_BOOKS', '18.00'],
    ]);
  });

  it('adds what is taken back to 4(A)(5) and the net, and shows it in 4(D)(1)', () => {
    const fromGstr2b = { others: t(100), blocked: t(0), reversed: t(20), ineligible: t(0) };
    const without = buildGstr3b([], [], fromGstr2b);
    const withReclaim = buildGstr3b([], [], { ...fromGstr2b, reclaimed: t(90) });
    expect(without.itc.reclaimed.cgst).toBe('0.00');
    expect(withReclaim.itc.others.cgst).toBe('190.00');
    expect(withReclaim.itc.net.cgst).toBe('170.00');
    expect(withReclaim.itc.reclaimed).toEqual({ taxable: '0.00', igst: '0.00', cgst: '90.00', sgst: '90.00', cess: '0.00' });
    const json = gstr3bJson(withReclaim, '29AAACW1234K1Z9', '092026') as { itc_elg: { itc_inelg: unknown[] } };
    expect(json.itc_elg.itc_inelg[0]).toEqual({ ty: 'RUL', iamt: 0, camt: 90, samt: 90, csamt: 0 });
  });
});

describe('month arithmetic for 4(D)(1)', () => {
  it('steps back across years', () => {
    expect(previousMonth('2027-01')).toBe('2026-12');
    expect(monthsBack('2026-09', 24)).toBe('2024-09');
  });
});
