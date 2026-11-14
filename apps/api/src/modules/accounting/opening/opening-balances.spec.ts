import { chunk, withTemporaryLine, type OpeningLine } from './opening-balances.service';

const line = (over: Partial<OpeningLine>): OpeningLine => ({
  accountId: 'a',
  accountCode: '1',
  accountName: 'A',
  shopId: null,
  shopName: null,
  partyType: null,
  partyId: null,
  partyName: null,
  debit: '0.00',
  credit: '0.00',
  detail: '',
  ...over,
});

describe('opening balance helpers', () => {
  it('splits lines into entries of at most the given size', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 400)).toEqual([]);
  });

  it('balances an entry against Temporary Opening, on whichever side is short', () => {
    const debits = withTemporaryLine([line({ accountId: 'stock', shopId: 's1', debit: '500.00', detail: '3 products' })], 'temp');
    expect(debits).toEqual([
      { accountId: 'stock', debit: 500, shopId: 's1', remarks: '3 products' },
      { accountId: 'temp', credit: 500, remarks: 'Balancing entry' },
    ]);
    const mixed = withTemporaryLine(
      [line({ accountId: 'debtors', partyType: 'CUSTOMER', partyId: 'c1', debit: '170.00' }), line({ accountId: 'debtors', partyType: 'CUSTOMER', partyId: 'c2', credit: '200.10' })],
      'temp',
    );
    expect(mixed[0]).toMatchObject({ partyType: 'CUSTOMER', partyId: 'c1', debit: 170 });
    expect(mixed[2]).toEqual({ accountId: 'temp', debit: 30.1, remarks: 'Balancing entry' });
  });

  it('adds no Temporary Opening line when the entry already balances', () => {
    expect(withTemporaryLine([line({ debit: '10.00' }), line({ credit: '10.00' })], 'temp')).toHaveLength(2);
  });
});
