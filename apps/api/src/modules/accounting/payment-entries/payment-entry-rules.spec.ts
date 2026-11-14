import { Prisma } from '@prisma/client';
import { checkAllocations, entryLines, partyTypeFor, settlementStatus } from './payment-entry-rules';

const D = (n: number) => new Prisma.Decimal(n);

describe('payment entry rules', () => {
  it('posts money received against the customer, and money paid against the supplier', () => {
    const received = entryLines({ paymentType: 'RECEIVE', accountId: 'bank', shopId: 's1', partyId: 'c1', amount: D(1000) });
    expect(received.map((l) => [l.key ?? l.accountId, l.amount.toFixed(2), l.partyType ?? null, l.partyId ?? null])).toEqual([
      ['bank', '1000.00', null, null],
      ['debtors', '-1000.00', 'CUSTOMER', 'c1'],
    ]);
    const paid = entryLines({ paymentType: 'PAY', accountId: 'cash', shopId: 's1', partyId: 'v1', amount: D(250.5) });
    expect(paid.map((l) => [l.key ?? l.accountId, l.amount.toFixed(2), l.partyType ?? null])).toEqual([
      ['creditors', '250.50', 'SUPPLIER'],
      ['cash', '-250.50', null],
    ]);
    expect(partyTypeFor('RECEIVE')).toBe('CUSTOMER');
    expect(partyTypeFor('PAY')).toBe('SUPPLIER');
  });

  it('accepts allocations up to what is left, each document once', () => {
    const out = checkAllocations('RECEIVE', D(1000), [
      { documentType: 'INVOICE', documentId: 'i1', amount: 600 },
      { documentType: 'INVOICE', documentId: 'i2', amount: '400' },
    ]);
    expect(out.map((a) => a.amount.toFixed(2))).toEqual(['600.00', '400.00']);
  });

  it('refuses allocations that overrun, repeat, are not positive, or name the wrong kind of document', () => {
    expect(() => checkAllocations('RECEIVE', D(500), [{ documentType: 'INVOICE', documentId: 'i1', amount: 500.01 }])).toThrow(/more than the 500.00 left/);
    expect(() =>
      checkAllocations('RECEIVE', D(500), [
        { documentType: 'INVOICE', documentId: 'i1', amount: 100 },
        { documentType: 'INVOICE', documentId: 'i1', amount: 100 },
      ]),
    ).toThrow(/listed twice/);
    expect(() => checkAllocations('PAY', D(500), [{ documentType: 'SUPPLIER_BILL', documentId: 'b1', amount: 0 }])).toThrow(/more than zero/);
    expect(() => checkAllocations('PAY', D(500), [{ documentType: 'INVOICE', documentId: 'i1', amount: 10 }])).toThrow(/supplier bills/);
  });

  it('works out the settled status', () => {
    expect(settlementStatus(D(100), D(0))).toBe('ISSUED');
    expect(settlementStatus(D(100), D(40))).toBe('PARTIALLY_PAID');
    expect(settlementStatus(D(100), D(100))).toBe('PAID');
  });
});
