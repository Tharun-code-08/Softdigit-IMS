import { Prisma } from '@prisma/client';
import { autoMatchPairs, type MatchEntry, type MatchLine, referenceHit, suggestMatches } from './bank-matching';

const D = (n: number) => new Prisma.Decimal(n);
const day = (d: number) => new Date(Date.UTC(2026, 10, d));
const line = (id: string, amount: number, d: number, text = '', reference: string | null = null, side: 'IN' | 'OUT' = 'IN'): MatchLine => ({ id, side, amount: D(amount), date: day(d), text, reference });
const entry = (id: string, amount: number, d: number, reference: string | null = null, text = '', side: 'IN' | 'OUT' = 'IN'): MatchEntry => ({ id, side, amount: D(amount), date: day(d), reference, text });

describe('referenceHit', () => {
  it('finds a posting named in the bank text, or the bank reference in the posting', () => {
    expect(referenceHit(line('l', 1, 1, 'UPI-ACME TRADERS PAYMENT FOR RCPT-00012'), entry('e', 1, 1, 'RCPT-00012'))).toBe(true);
    expect(referenceHit(line('l', 1, 1, 'NEFT DR-SUPPLIER LTD', 'N306262111'), entry('e', 1, 1, 'JV-2026-27-00003', 'Rent paid, UTR N306262111'))).toBe(true);
    expect(referenceHit(line('l', 1, 1, 'CHQ 000777 PAID', null), entry('e', 1, 1, '000777'))).toBe(true);
    expect(referenceHit(line('l', 1, 1, 'UPI-ACME TRADERS'), entry('e', 1, 1, 'RCPT-00013'))).toBe(false);
    // Short references are too common to count.
    expect(referenceHit(line('l', 1, 1, 'TRANSFER 12'), entry('e', 1, 1, '12'))).toBe(false);
  });
});

describe('suggestMatches', () => {
  it('ranks the exact amount, then a reference, then the nearest date; never more than is left, nor the wrong side', () => {
    const l = line('l', 1000, 10, 'CASH DEP BY RCPT-00020');
    const found = suggestMatches(l, [
      entry('far-exact', 1000, 1),
      entry('near-exact', 1000, 9),
      entry('part', 500, 10, 'RCPT-00020'),
      entry('part-2', 500, 8),
      entry('too-big', 1500, 10),
      entry('wrong-side', 1000, 10, null, '', 'OUT'),
      entry('too-old', 1000, -60),
    ]);
    expect(found.map((e) => e.id)).toEqual(['near-exact', 'far-exact', 'part', 'part-2']);
    expect(found[2]).toMatchObject({ exact: false, referenceHit: true });
  });
});

describe('autoMatchPairs', () => {
  it('matches each line to the one posting of its amount, side and dates', () => {
    expect(
      autoMatchPairs(
        [line('upi', 25000, 3), line('neft', 12500.5, 4, 'NEFT DR', null, 'OUT'), line('chg', 59, 4, 'CHARGES', null, 'OUT')],
        [entry('rcpt', 25000, 2), entry('rent', 12500.5, 1, null, '', 'OUT'), entry('late', 25000, 20)],
      ),
    ).toEqual([
      { lineId: 'upi', entryId: 'rcpt' },
      { lineId: 'neft', entryId: 'rent' },
    ]);
  });

  it('leaves alone what is in doubt, unless a reference settles it', () => {
    // Two receipts of 500 and two bank lines of 500: no telling which is which.
    expect(autoMatchPairs([line('a', 500, 5), line('b', 500, 6)], [entry('r1', 500, 5), entry('r2', 500, 5)])).toEqual([]);
    // One line, two postings: the reference picks one.
    expect(autoMatchPairs([line('a', 500, 5, 'BY RCPT-00031')], [entry('r1', 500, 5, 'RCPT-00030'), entry('r2', 500, 5, 'RCPT-00031')])).toEqual([{ lineId: 'a', entryId: 'r2' }]);
    // Two lines naming the same posting: neither.
    expect(autoMatchPairs([line('a', 500, 5, 'RCPT-00031'), line('b', 500, 6, 'RCPT-00031')], [entry('r2', 500, 5, 'RCPT-00031')])).toEqual([]);
    // A posting dated well after the bank line is not taken.
    expect(autoMatchPairs([line('a', 700, 1)], [entry('r', 700, 12)])).toEqual([]);
  });
});
