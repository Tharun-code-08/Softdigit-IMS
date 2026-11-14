import { Prisma } from '@prisma/client';
import { compareBalances } from './ledger-health.service';

const D = (v: number) => new Prisma.Decimal(v);

describe('compareBalances', () => {
  it('lists only the keys that differ, largest difference first, missing keys counted as zero', () => {
    const ledger = new Map([['a', D(100)], ['b', D(50)], ['c', D(10)]]);
    const documents = new Map([['a', D(100)], ['b', D(80)], ['d', D(5)]]);
    expect(compareBalances(ledger, documents, (k) => k.toUpperCase())).toEqual([
      { label: 'B', ledger: '50.00', documents: '80.00', difference: '-30.00' },
      { label: 'C', ledger: '10.00', documents: '0.00', difference: '10.00' },
      { label: 'D', ledger: '0.00', documents: '5.00', difference: '-5.00' },
    ]);
  });

  it('finds nothing when everything agrees', () => {
    expect(compareBalances(new Map([['a', D(1)]]), new Map([['a', D(1)]]), (k) => k)).toEqual([]);
  });
});
