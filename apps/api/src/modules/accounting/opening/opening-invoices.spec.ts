import { checkRows, findShop, parseAmount, parseDate, summarize, type CheckContext } from './opening-invoices';
import { supplierInvoiceKey } from '../../supplier-bills/supplier-bill-lines';

const shops = [
  { id: 's1', shopNumber: '001', shopName: 'Main Street' },
  { id: 's2', shopNumber: '002', shopName: 'Airport' },
];

const invoiceCtx = (over: Partial<CheckContext> = {}): CheckContext => ({
  kind: 'INVOICE',
  booksStart: '2026-11-01',
  shops,
  parties: new Map([
    ['s1:C-1', { id: 'c1', name: 'Asha Traders' }],
    ['s2:C-1', { id: 'c9', name: 'Asha Traders (Airport)' }],
  ]),
  taken: new Map([['s1:INV-OLD-1', 'INV-OLD-1']]),
  billKey: supplierInvoiceKey,
  ...over,
});

describe('opening invoices', () => {
  it('reads amounts and dates as people type them', () => {
    expect(parseAmount('1,25,000.50')!.toFixed(2)).toBe('125000.50');
    expect(parseAmount(4200)!.toFixed(2)).toBe('4200.00');
    expect(parseAmount('₹ 99')!.toFixed(2)).toBe('99.00');
    expect(parseAmount('12a')).toBeNull();
    expect(parseAmount('')).toBeNull();

    expect(parseDate('2026-03-31')).toBe('2026-03-31');
    expect(parseDate('31-03-2026')).toBe('2026-03-31');
    expect(parseDate('5/4/2026')).toBe('2026-04-05');
    expect(parseDate('31.03.2026')).toBe('2026-03-31');
    expect(parseDate('31-02-2026')).toBeNull();
    expect(parseDate('03/31/2026')).toBeNull();
    expect(parseDate('yesterday')).toBeNull();
  });

  it('finds the shop by number or name, or the only one', () => {
    expect(findShop(shops, '002')).toEqual(shops[1]);
    expect(findShop(shops, ' main street ')).toEqual(shops[0]);
    expect(findShop(shops, '')).toBe('Name the shop (number or name): the company has 2 shops');
    expect(findShop([shops[0]], undefined)).toEqual(shops[0]);
    expect(findShop(shops, 'Mall')).toBe('No shop "Mall" in this company');
    expect(findShop([...shops, { id: 's3', shopNumber: '003', shopName: 'airport' }], 'Airport')).toBe('"Airport" names more than one shop: use its number');
  });

  it('checks invoice rows, each problem on its row', () => {
    const rows = checkRows(
      [
        { shop: '001', party: 'c-1', number: 'INV-77', date: '15-09-2026', dueDate: '2026-10-15', amount: '12,500' },
        { shop: '002', party: 'C-1', number: 'INV-77', date: '2026-09-20', amount: 800, remarks: 'Airport counter' },
        { shop: '001', party: 'C-2', number: 'INV-OLD-1', date: '2026-11-01', amount: '0' },
        { shop: '001', party: 'C-1', number: 'INV-77', date: '2026-10-01', dueDate: '2026-09-01', amount: '10.555' },
        { party: '', number: '', date: 'soon', dueDate: 'later', amount: 'lots' },
      ],
      invoiceCtx(),
    );
    expect(rows[0]).toMatchObject({ row: 1, shopId: 's1', partyId: 'c1', partyName: 'Asha Traders', number: 'INV-77', date: '2026-09-15', dueDate: '2026-10-15', amount: '12500.00', errors: [] });
    // The same number at another shop is a different invoice.
    expect(rows[1]).toMatchObject({ shopId: 's2', partyId: 'c9', amount: '800.00', remarks: 'Airport counter', errors: [] });
    expect(rows[2].errors).toEqual([
      'No customer C-2 at Main Street',
      'The date must be before the books start (2026-11-01); later documents are entered as usual',
      'The amount still owed must be more than zero',
      'Invoice number INV-OLD-1 is already used at Main Street',
    ]);
    expect(rows[3].errors).toEqual(['The due date is before the document date', 'The amount has more than 2 decimal places', 'The same number as row 1']);
    expect(rows[4].errors).toEqual([
      'Name the shop (number or name): the company has 2 shops',
      'Give the customer code',
      'Give the document number',
      'The date "soon" is not a date (use YYYY-MM-DD or DD-MM-YYYY)',
      'The due date "later" is not a date',
      'Give the amount still owed, as a number',
    ]);
    expect(summarize(rows)).toEqual({ rows: 5, ready: 2, withProblems: 3, total: '13300.00' });
  });

  it('keeps one bill per supplier invoice, whatever its punctuation', () => {
    const ctx = invoiceCtx({
      kind: 'BILL',
      parties: new Map([
        ['SUP-1', { id: 'p1', name: 'Kaveri Mills' }],
        ['SUP-2', { id: 'p2', name: 'Deccan Paper' }],
      ]),
      taken: new Map([[supplierInvoiceKey('p2', 'DP/9')!, 'SB-2025-26-00031']]),
    });
    const rows = checkRows(
      [
        { shop: 'Airport', party: 'sup-1', number: 'KM/24-25/101', date: '2026-08-01', amount: '5000' },
        { shop: 'Airport', party: 'SUP-1', number: 'km 24-25 101', date: '2026-08-02', amount: '10' },
        { shop: 'Airport', party: 'SUP-2', number: 'dp-9', date: '2026-08-03', amount: '10' },
        { shop: 'Airport', party: 'SUP-2', number: 'KM/24-25/101', date: '2026-08-03', amount: '10' },
        { shop: 'Airport', party: 'SUP-3', number: 'X1', date: '2026-08-03', amount: '10' },
      ],
      ctx,
    );
    expect(rows[0]).toMatchObject({ shopId: 's2', partyId: 'p1', key: 'p1:KM2425101', errors: [] });
    expect(rows[1].errors).toEqual(['The same number as row 1']);
    expect(rows[2].errors).toEqual(["Deccan Paper's invoice dp-9 is already recorded as bill SB-2025-26-00031"]);
    // Another supplier's invoice may carry the same number.
    expect(rows[3].errors).toEqual([]);
    expect(rows[4].errors).toEqual(['No supplier SUP-3']);
  });
});
