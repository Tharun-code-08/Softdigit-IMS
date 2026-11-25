import { Prisma } from '@prisma/client';
import { addMonths, cleanSerials, lineSerials } from './serial-numbers.service';

describe('serial numbers helpers (B3.7)', () => {
  it('adds warranty months, ending on the last day of a shorter month', () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(addMonths(d('2026-11-25'), 12).toISOString().slice(0, 10)).toBe('2027-11-25');
    expect(addMonths(d('2027-01-31'), 1).toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(addMonths(d('2028-01-31'), 1).toISOString().slice(0, 10)).toBe('2028-02-29');
    expect(addMonths(d('2026-12-15'), 3).toISOString().slice(0, 10)).toBe('2027-03-15');
  });

  it('cleans typed serials and takes a one-unit line’s single serial', () => {
    expect(cleanSerials([' A1 ', '', null, 'B2'])).toEqual(['A1', 'B2']);
    expect(lineSerials({ serialNumbers: [], serialNumber: 'X9', quantity: new Prisma.Decimal(1) })).toEqual(['X9']);
    expect(lineSerials({ serialNumbers: [], serialNumber: 'X9', quantity: 2 })).toEqual([]);
    expect(lineSerials({ serialNumbers: ['A', 'B'], serialNumber: 'X9', quantity: 2 })).toEqual(['A', 'B']);
  });
});
