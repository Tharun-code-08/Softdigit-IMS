import { Prisma } from '@prisma/client';
import {
  autoMatch,
  type BookDocument,
  booksTax,
  compareDocuments,
  creditTakenFromBooks,
  Gstr2bFileError,
  Gstr2bTooLargeError,
  importsRead,
  numberKey,
  parseGstr2b,
  type PortalDocument,
  reconcile,
  reconciliationCsv,
  suggestMatches,
  summarise,
} from './gstr2b';

const D = (v: number | string) => new Prisma.Decimal(v);
const SUPPLIER = '29AAFCM4321P1ZX';
const OTHER = '27AABCE2207R1Z5';

/** A GSTR-2B as the portal gives it: {"chksum", "data": {...}}. */
const portalFile = (docdata: object, extra: object = {}) => JSON.stringify({ chksum: 'x', data: { gstin: '29AAACW1234K1Z9', rtnprd: '102026', gendt: '14-11-2026', version: '4.0', docdata, ...extra } });
const invoice = (inum: string, dt: string, txval: number, tax: { igst?: number; cgst?: number; sgst?: number }, more: object = {}) => ({
  inum,
  typ: 'R',
  dt,
  val: txval + (tax.igst ?? 0) + (tax.cgst ?? 0) + (tax.sgst ?? 0),
  pos: '29',
  rev: 'N',
  itcavl: 'Y',
  rsn: '',
  txval,
  igst: tax.igst ?? 0,
  cgst: tax.cgst ?? 0,
  sgst: tax.sgst ?? 0,
  cess: 0,
  ...more,
});

const portal = (over: Partial<PortalDocument> & { id: string }): PortalDocument => ({
  documentType: 'INVOICE',
  supplierGstin: SUPPLIER,
  supplierName: 'Mysore Mills',
  number: 'MM/101',
  numberKey: 'MM101',
  date: '2026-10-05',
  reverseCharge: false,
  itcAvailable: true,
  taxable: D(10000),
  igst: D(0),
  cgst: D(900),
  sgst: D(900),
  cess: D(0),
  supplierBillId: null,
  supplierReturnId: null,
  accepted: false,
  ...over,
});

const bill = (over: Partial<BookDocument> & { id: string }): BookDocument => ({
  kind: 'BILL',
  number: 'BILL-00001',
  supplierNumber: 'mm-101',
  date: '2026-10-05',
  supplierId: 's1',
  supplierName: 'Mysore Mills',
  supplierGstin: SUPPLIER,
  reverseCharge: false,
  taxable: D(10000),
  igst: D(0),
  cgst: D(900),
  sgst: D(900),
  cess: D(0),
  matchedIn: null,
  ...over,
});

describe('GSTR-2B (slice 9.1)', () => {
  describe('reading the portal JSON', () => {
    it('reads supplier invoices and notes, with dates, amounts and credit availability', () => {
      const parsed = parseGstr2b([
        {
          name: 'oct.json',
          content: portalFile({
            b2b: [{ ctin: SUPPLIER, trdnm: 'Mysore Mills', supfildt: '11-11-2026', supprd: '102026', inv: [invoice('MM/101', '05-10-2026', 10000, { cgst: 900, sgst: 900 }), invoice('MM/102', '20-10-2026', 500, { cgst: 45, sgst: 45 }, { itcavl: 'N', rsn: 'P' })] }],
            cdnr: [{ ctin: SUPPLIER, trdnm: 'Mysore Mills', nt: [{ ntnum: 'CN-7', typ: 'C', suptyp: 'R', dt: '25-10-2026', val: 1180, pos: '29', rev: 'N', itcavl: 'Y', txval: 1000, igst: 0, cgst: 90, sgst: 90, cess: 0 }, { ntnum: 'DN-1', typ: 'D', suptyp: 'R', dt: '26-10-2026', val: 118, rev: 'N', itcavl: 'Y', txval: 100, cgst: 9, sgst: 9 }] }],
          }),
        },
      ]);
      expect(parsed).toMatchObject({ gstin: '29AAACW1234K1Z9', period: '2026-10', generatedOn: '2026-11-14', skipped: {} });
      expect(parsed.documents).toHaveLength(4);
      const [first, second, credit, debit] = parsed.documents;
      expect(first).toMatchObject({ section: 'b2b', documentType: 'INVOICE', supplierGstin: SUPPLIER, supplierName: 'Mysore Mills', number: 'MM/101', numberKey: 'MM101', date: '2026-10-05', supplierFiledOn: '2026-11-11', supplierPeriod: '102026', itcAvailable: true, reverseCharge: false, placeOfSupply: '29' });
      expect(first.taxable.toFixed(2)).toBe('10000.00');
      expect(first.cgst.toFixed(2)).toBe('900.00');
      expect(second).toMatchObject({ itcAvailable: false, itcReason: 'P' });
      expect(credit).toMatchObject({ section: 'cdnr', documentType: 'CREDIT_NOTE', number: 'CN-7', date: '2026-10-25' });
      expect(debit.documentType).toBe('DEBIT_NOTE');
    });

    it('adds up the items when a document has no totals of its own, and reads reverse charge and amendments', () => {
      const parsed = parseGstr2b([
        {
          name: 'b.json',
          content: portalFile({
            b2ba: [{ ctin: SUPPLIER, inv: [{ inum: 'MM/110', oinum: 'MM/109', dt: '01-10-2026', val: 2360, rev: 'Y', itcavl: 'Y', items: [{ num: 1, rt: 18, txval: 1000, igst: 180 }, { num: 2, rt: 18, txval: 1000, igst: 180 }] }] }],
          }),
        },
      ]);
      const [doc] = parsed.documents;
      expect(doc).toMatchObject({ section: 'b2ba', originalNumber: 'MM/109', reverseCharge: true });
      expect(doc.taxable.toFixed(2)).toBe('2000.00');
      expect(doc.igst.toFixed(2)).toBe('360.00');
    });

    it('reads a 2B that comes in several files together, and counts the sections it does not reconcile', () => {
      const parsed = parseGstr2b([
        { name: '1.json', content: portalFile({ b2b: [{ ctin: SUPPLIER, inv: [invoice('A1', '01-10-2026', 100, { igst: 18 })] }], ecom: [{ etin: OTHER, inv: [{ inum: 'E1' }, { inum: 'E2' }] }] }) },
        { name: '2.json', content: portalFile({ b2b: [{ ctin: OTHER, inv: [invoice('B1', '02-10-2026', 200, { igst: 36 }), invoice('A1', '01-10-2026', 100, { igst: 18 })] }], isd: [{ ctin: OTHER, doclist: [{ docnum: 'I1' }] }] }) },
      ]);
      expect(parsed.documents.map((d) => `${d.supplierGstin}:${d.number}`)).toEqual([`${SUPPLIER}:A1`, `${OTHER}:B1`, `${OTHER}:A1`]);
      expect(parsed.skipped).toEqual({ ecom: 2, isd: 1 });
    });

    it('refuses files that are not a GSTR-2B, or are for different GSTINs or months, or have bad dates', () => {
      expect(() => parseGstr2b([])).toThrow(Gstr2bFileError);
      expect(() => parseGstr2b([{ name: 'x.json', content: 'not json' }])).toThrow('x.json is not a JSON file');
      expect(() => parseGstr2b([{ name: 'x.json', content: '{"data":{"gstin":"29AAACW1234K1Z9"}}' }])).toThrow('has no GSTIN or return period');
      expect(() => parseGstr2b([{ name: 'a.json', content: portalFile({}) }, { name: 'b.json', content: portalFile({}, { rtnprd: '112026' }) }])).toThrow('Upload one GSTIN and month at a time');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ b2b: [{ ctin: SUPPLIER, inv: [invoice('A', '31-02-2026', 1, {})] }] }) }])).toThrow('"31-02-2026" is not a date');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ b2b: [{ ctin: SUPPLIER, inv: [invoice('A', '2026-10-01', 1, {})] }] }) }])).toThrow('is not a date (dd-mm-yyyy)');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ b2b: [{ ctin: SUPPLIER, inv: [invoice('A', '01-10-2026', 1, { igst: 'lots' as unknown as number })] }] }) }])).toThrow('is not an amount');
    });

    it('reads one file at a time, and stops at the first document past the most it may hold', () => {
      const many = (prefix: string, n: number) => portalFile({ b2b: [{ ctin: SUPPLIER, inv: Array.from({ length: n }, (_, i) => invoice(`${prefix}${i}`, '01-10-2026', 1, { igst: 0.18 })) }] });
      const second = jest.fn(() => many('B', 5));
      // The first file alone holds more than the limit: the second is never even turned into text.
      expect(() => parseGstr2b([{ name: 'a.json', content: () => many('A', 4) }, { name: 'b.json', content: second }], 3)).toThrow(Gstr2bTooLargeError);
      expect(() => parseGstr2b([{ name: 'a.json', content: many('A', 4) }], 3)).toThrow('more than 3 documents');
      expect(second).not.toHaveBeenCalled();
      // At the limit, across files, it reads them all.
      expect(parseGstr2b([{ name: 'a.json', content: () => many('A', 2) }, { name: 'b.json', content: () => many('B', 1) }], 3).documents).toHaveLength(3);
    });

    it('compares numbers with case, spaces and punctuation ignored', () => {
      expect(numberKey(' mm/ 101-a ')).toBe('MM101A');
      expect(numberKey(null)).toBe('');
    });
  });

  describe('matching', () => {
    it('links by supplier GSTIN and number, the nearest in date, never a year apart or across suppliers or kinds', () => {
      const docs = [portal({ id: 'p1' }), portal({ id: 'p2', number: 'X-9', numberKey: 'X9' }), portal({ id: 'p3', documentType: 'CREDIT_NOTE', number: 'CN-1', numberKey: 'CN1' })];
      const books = [
        bill({ id: 'b-old', date: '2025-09-01' }), // same number, more than a year earlier
        bill({ id: 'b-near', date: '2026-10-07' }),
        bill({ id: 'b-far', date: '2026-08-01' }),
        bill({ id: 'b-other', supplierGstin: OTHER, supplierNumber: 'X-9' }),
        bill({ id: 'b-cn', supplierNumber: 'CN-1' }), // a bill is not a credit note
        bill({ id: 'r-cn', kind: 'RETURN', supplierNumber: 'cn 1' }),
      ];
      expect(Object.fromEntries(autoMatch(docs, books))).toEqual({ p1: 'b-near', p3: 'r-cn' });
    });

    it('leaves documents already linked, and bills matched in another month, alone', () => {
      const docs = [portal({ id: 'p1', supplierBillId: 'b1' }), portal({ id: 'p2' })];
      expect([...autoMatch(docs, [bill({ id: 'b1' }), bill({ id: 'b2', matchedIn: '2026-09' })])]).toEqual([]);
    });

    it('suggests a bill with the same amounts and the same digits in its number, or a date within 3 days', () => {
      const docs = [portal({ id: 'p1', number: 'MM/0101', numberKey: 'MM0101' }), portal({ id: 'p2', number: 'Z-55', numberKey: 'Z55', date: '2026-10-20' }), portal({ id: 'p3', number: 'Q-1', numberKey: 'Q1', date: '2026-10-28' })];
      const books = [
        bill({ id: 'digits', supplierNumber: '101', date: '2026-10-25' }),
        bill({ id: 'close', supplierNumber: 'unrelated', date: '2026-10-22' }),
        bill({ id: 'too-far', supplierNumber: 'unrelated-2', date: '2026-11-15' }),
        bill({ id: 'wrong-amount', supplierNumber: 'Q-1x', date: '2026-10-28', taxable: D(9000) }),
      ];
      expect([...suggestMatches(docs, books)]).toEqual([
        ['p1', 'digits'],
        ['p2', 'close'],
      ]);
    });

    it('finds the differences: date, each amount beyond a rupee, reverse charge', () => {
      const p = portal({ id: 'p' });
      expect(compareDocuments(p, bill({ id: 'b', cgst: D('900.60'), sgst: D('899.40') }))).toEqual([]);
      expect(compareDocuments(p, bill({ id: 'b', date: '2026-10-06', igst: D(1800), cgst: D(0), sgst: D(0), reverseCharge: true }))).toEqual([
        { field: 'date', portal: '2026-10-05', books: '2026-10-06' },
        { field: 'igst', portal: '0.00', books: '1800.00' },
        { field: 'cgst', portal: '900.00', books: '0.00' },
        { field: 'sgst', portal: '900.00', books: '0.00' },
        { field: 'reverseCharge', portal: 'No', books: 'Yes' },
      ]);
    });
  });

  describe('where each document stands', () => {
    it('matched, mismatched, suggested, voided and matched elsewhere', () => {
      const docs = [
        portal({ id: 'match', supplierBillId: 'b1' }),
        portal({ id: 'mismatch', number: 'MM/102', numberKey: 'MM102', supplierBillId: 'b2', accepted: true }),
        portal({ id: 'suggest', number: 'MM/0103', numberKey: 'MM0103' }),
        portal({ id: 'voided', number: 'MM/104', numberKey: 'MM104', supplierBillId: 'gone' }),
        portal({ id: 'elsewhere', number: 'MM/105', numberKey: 'MM105', taxable: D(1) }),
      ];
      const books = [
        bill({ id: 'b1' }),
        bill({ id: 'b2', number: 'BILL-00002', supplierNumber: 'MM/102', taxable: D(10500) }),
        bill({ id: 'b3', number: 'BILL-00003', supplierNumber: '103', date: '2026-10-30' }),
        bill({ id: 'b5', number: 'BILL-00005', supplierNumber: 'MM/105', matchedIn: '2026-09' }),
      ];
      const { rows } = reconcile(docs, books, new Map([['gone', 'BILL-00004']]));
      const by = Object.fromEntries(rows.map((r) => [r.id, r]));
      expect(by.match).toMatchObject({ status: 'MATCHED', bookId: 'b1', differences: [], accepted: false });
      expect(by.mismatch).toMatchObject({ status: 'MISMATCH', bookId: 'b2', accepted: true, differences: [{ field: 'taxable', portal: '10000.00', books: '10500.00' }] });
      expect(by.suggest).toMatchObject({ status: 'SUGGESTED', bookId: 'b3' });
      expect(by.voided).toMatchObject({ status: 'MISSING_IN_BOOKS', bookId: null, note: 'It was matched to BILL-00004, which has since been voided' });
      expect(by.elsewhere).toMatchObject({ status: 'MISSING_IN_BOOKS', note: 'BILL-00005 has this number but is already matched in the GSTR-2B for Sep 2026' });
    });

    it('counts the credit in the 2B and the part matched, credit notes taken off and unavailable credit left out', () => {
      const docs = [
        portal({ id: 'a', supplierBillId: 'b1' }),
        portal({ id: 'b', number: 'N', numberKey: 'N', itcAvailable: false, cgst: D(50), sgst: D(50) }),
        portal({ id: 'c', documentType: 'CREDIT_NOTE', number: 'CN', numberKey: 'CN', cgst: D(90), sgst: D(90), taxable: D(1000) }),
      ];
      const { rows } = reconcile(docs, [bill({ id: 'b1' })]);
      const summary = summarise(docs, rows, 2);
      expect(summary.counts).toEqual({ MATCHED: 1, MISMATCH: 0, SUGGESTED: 0, MISSING_IN_BOOKS: 2, accepted: 0, missingIn2b: 2 });
      expect(summary.itcIn2b).toEqual({ igst: '0.00', cgst: '810.00', sgst: '810.00', cess: '0.00', total: '1620.00' });
      expect(summary.itcMatched.total).toBe('1800.00');
    });

    it("totals the books' tax for the month, returns taken off", () => {
      const books = [bill({ id: '1' }), bill({ id: '2', date: '2026-09-30' }), bill({ id: '3', kind: 'RETURN', cgst: D(90), sgst: D(90) })];
      expect(booksTax(books, '2026-10-01', '2026-10-31')).toEqual({ igst: '0.00', cgst: '810.00', sgst: '810.00', cess: '0.00', total: '1620.00' });
    });

    it('writes the reconciliation as CSV with the differences in words', () => {
      const csv = reconciliationCsv([
        { status: 'MISMATCH', accepted: false, documentType: 'Invoice', supplierGstin: SUPPLIER, supplierName: 'Mysore Mills', number: 'MM/102', date: '2026-10-05', taxable: '10000.00', igst: '0.00', cgst: '900.00', sgst: '900.00', cess: '0.00', itcAvailable: true, bookNumber: 'BILL-00002', differences: [{ field: 'taxable', portal: '10000.00', books: '10500.00' }], note: null },
        { status: 'MISSING_IN_2B', accepted: false, documentType: 'Bill', supplierGstin: SUPPLIER, supplierName: '=cmd', number: 'MM/200', date: '2026-10-09', taxable: '100.00', igst: '18.00', cgst: '0.00', sgst: '0.00', cess: '0.00', itcAvailable: null, bookNumber: 'BILL-00009', differences: [], note: null },
      ]);
      const lines = csv.trim().split('\n');
      expect(lines[0]).toContain('"Status","Accepted","Document"');
      expect(lines[1]).toContain('"Mismatch"');
      expect(lines[1]).toContain('"Taxable value: 2B 10000.00, books 10500.00"');
      expect(lines[2]).toContain('"Not in GSTR-2B"');
      expect(lines[2]).toContain(`"'=cmd"`);
    });
  });

  describe('credit already taken from the books (slice 9.4b)', () => {
    it('reads an import section unless the upload only counted it', () => {
      expect(importsRead({})).toBe(true);
      expect(importsRead({ isd: 2 })).toBe(true);
      expect(importsRead(null)).toBe(true);
      expect(importsRead({ impg: 1 })).toBe(false);
      expect(importsRead({ impgsez: 3, ecom: 1 })).toBe(false);
    });

    it("counts a month's GSTR-3B from the books when it had no 2B, and for bills of entry when its 2B's import section was not read", () => {
      // September had no 2B; October's was uploaded before import sections were read; November's read them.
      const months2b = new Set(['2026-10', '2026-11']);
      const importsReadIn = new Set(['2026-11']);
      const taken = (kind: BookDocument['kind'], bookedOn: string) => creditTakenFromBooks({ kind, date: bookedOn, bookedOn }, '2026-12', months2b, importsReadIn);
      expect(taken('BILL', '2026-09-20')).toBe(true);
      expect(taken('BILL', '2026-10-20')).toBe(false);
      expect(taken('BILL_OF_ENTRY', '2026-09-20')).toBe(true);
      expect(taken('BILL_OF_ENTRY', '2026-10-20')).toBe(true);
      expect(taken('BILL_OF_ENTRY', '2026-11-20')).toBe(false);
      // The month itself, or later: not an earlier month's.
      expect(taken('BILL', '2026-12-02')).toBe(false);
      expect(taken('BILL_OF_ENTRY', '2026-12-02')).toBe(false);
      // A bill under the supplier's earlier date is filed under the date it was booked.
      expect(creditTakenFromBooks({ kind: 'BILL', date: '2026-09-28', bookedOn: '2026-12-01' }, '2026-12', months2b, importsReadIn)).toBe(false);
    });
  });

  describe('import sections (slice 9.4b)', () => {
    const boe = (boenum: string | number, boedt: string, txval: number, igst: number, more: object = {}) => ({ refdt: '20-10-2026', portcode: 'inmaa1', boenum, boedt, isamd: 'N', txval, igst, cess: 0, ...more });
    const entry = (over: Partial<PortalDocument> & { id: string }) =>
      portal({ documentType: 'BILL_OF_ENTRY', supplierGstin: null, supplierName: null, number: '4567890', numberKey: '4567890', portCode: 'INMAA1', date: '2026-10-18', taxable: D(277500), igst: D(13875), cgst: D(0), sgst: D(0), ...over });
    const booked = (over: Partial<BookDocument> & { id: string }) =>
      bill({ kind: 'BILL_OF_ENTRY', number: '4567890', supplierNumber: '4567890', date: '2026-10-18', supplierId: null, supplierName: 'Customs', supplierGstin: null, portCode: 'INMAA1', taxable: D(277500), igst: D(13875), cgst: D(0), sgst: D(0), ...over });

    it('reads bills of entry from abroad (impg) and from SEZ units (impgsez), and no longer counts them as skipped', () => {
      const parsed = parseGstr2b([
        {
          name: '1.json',
          content: portalFile({
            impg: [boe(4567890, '18-10-2026', 277500, 13875), boe('0045678', '19-10-2026', 1000, 180, { isamd: 'Y', cess: 15 })],
            impgsez: [{ ctin: OTHER, trdnm: 'Pune SEZ Unit', boe: [boe('7654321', '20-10-2026', 50000, 9000, { portcode: 'INPNQ6' })] }],
          }),
        },
      ]);
      expect(parsed.skipped).toEqual({});
      expect(parsed.documents.map((d) => [d.section, d.documentType, d.number, d.numberKey, d.portCode, d.date, d.supplierGstin, d.supplierName, d.amended])).toEqual([
        ['impg', 'BILL_OF_ENTRY', '4567890', '4567890', 'INMAA1', '2026-10-18', null, null, false],
        ['impg', 'BILL_OF_ENTRY', '0045678', '45678', 'INMAA1', '2026-10-19', null, null, true],
        ['impgsez', 'BILL_OF_ENTRY', '7654321', '7654321', 'INPNQ6', '2026-10-20', OTHER, 'Pune SEZ Unit', false],
      ]);
      const [first, second] = parsed.documents;
      expect([first.taxable.toFixed(2), first.igst.toFixed(2), first.value.toFixed(2), String(first.itcAvailable), String(first.reverseCharge)]).toEqual(['277500.00', '13875.00', '291375.00', 'true', 'false']);
      expect(second.cess.toFixed(2)).toBe('15.00');
    });

    it('keeps one bill of entry listed twice in a 2B: its amendment in place of the original, else the first', () => {
      const parsed = parseGstr2b([
        {
          name: '1.json',
          content: portalFile({
            impg: [boe(4567890, '18-10-2026', 277500, 13875), boe('4567890', '18-10-2026', 300000, 15000, { isamd: 'Y' }), boe(4567890, '18-10-2026', 1, 1), boe(1111111, '18-10-2026', 1000, 50)],
          }),
        },
      ]);
      expect(parsed.documents.map((d) => [d.number, d.amended, d.igst.toFixed(2)])).toEqual([
        ['4567890', true, '15000.00'],
        ['1111111', false, '50.00'],
      ]);
    });

    it('refuses a bill of entry without its number, port or date', () => {
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ impg: [boe('', '18-10-2026', 1, 0)] }) }])).toThrow('the bill of entry has no number');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ impg: [boe('1', '18-10-2026', 1, 0, { portcode: '' })] }) }])).toThrow('the bill of entry has no port code');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ impg: [boe('1', '', 1, 0)] }) }])).toThrow('the bill of entry has no date');
      expect(() => parseGstr2b([{ name: 'x.json', content: portalFile({ impgsez: [{ trdnm: 'No GSTIN', boe: [] }] }) }])).toThrow('an SEZ unit in impgsez has no GSTIN');
    });

    it('matches a bill of entry by port, number (leading zeros aside) and the same date, never across ports or dates or kinds', () => {
      const docs = [entry({ id: 'p1' }), entry({ id: 'p2', number: '0045678', numberKey: '45678', date: '2026-10-19' }), entry({ id: 'p3', number: '1111111', numberKey: '1111111' })];
      const books = [
        booked({ id: 'b1' }),
        booked({ id: 'b2', number: '45678', supplierNumber: '45678', date: '2026-10-19' }),
        // Same number, another port; same number and port, another day; a bill with the number.
        booked({ id: 'b3', number: '1111111', supplierNumber: '1111111', portCode: 'INNSA1' }),
        booked({ id: 'b4', number: '1111111', supplierNumber: '1111111', date: '2026-10-17' }),
        bill({ id: 'b5', supplierNumber: '1111111', supplierGstin: null }),
      ];
      expect([...autoMatch(docs, books)]).toEqual([
        ['p1', 'b1'],
        ['p2', 'b2'],
      ]);
    });

    it('stands a bill of entry matched, mismatched on its values, suggested, or missing in the books', () => {
      const docs = [entry({ id: 'p1', billOfEntryId: 'b1' }), entry({ id: 'p2', billOfEntryId: 'b2', number: '2', numberKey: '2', igst: D(14000) }), entry({ id: 'p3', number: '3', numberKey: '3', date: '2026-10-20' }), entry({ id: 'p4', number: '4', numberKey: '4', taxable: D(5) })];
      const books = [booked({ id: 'b1' }), booked({ id: 'b2', number: '2', supplierNumber: '2' }), booked({ id: 'b3', number: '33', supplierNumber: '33', date: '2026-10-19' })];
      const { rows } = reconcile(docs, books);
      expect(rows.map((r) => [r.id, r.status, r.bookId, r.differences.map((d) => d.field).join(',')])).toEqual([
        ['p1', 'MATCHED', 'b1', ''],
        ['p2', 'MISMATCH', 'b2', 'igst'],
        // Same port and values, a day apart: suggested, never linked on its own.
        ['p3', 'SUGGESTED', 'b3', 'date'],
        ['p4', 'MISSING_IN_BOOKS', null, ''],
      ]);
    });
  });
});
