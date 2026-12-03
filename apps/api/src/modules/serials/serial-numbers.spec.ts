import { Prisma } from '@prisma/client';
import { SerialNumberStatus } from '@prisma/client';
import { addMonths, cleanSerials, lineSerials, SerialNumbersService } from './serial-numbers.service';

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

describe('serials sold or moved come back in the order chosen', () => {
  // The database returns the rows in its own order (here reversed); the answer follows the order typed, spelled as stored.
  const tx = () =>
    ({
      product: { findUnique: jest.fn().mockResolvedValue({ isSerialised: true, productCode: 'PHONE', warrantyMonths: 12 }) },
      serialNumber: {
        findMany: jest.fn().mockResolvedValue([
          { id: '2', serial: 'S-2', status: SerialNumberStatus.IN_STOCK, shopId: 'shop', customerId: null },
          { id: '1', serial: 'S-1', status: SerialNumberStatus.IN_STOCK, shopId: 'shop', customerId: null },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      serialNumberEvent: { create: jest.fn().mockResolvedValue({}) },
    }) as unknown as Prisma.TransactionClient;
  const service = new SerialNumbersService(...([] as unknown as ConstructorParameters<typeof SerialNumbersService>));
  const common = { companyId: 'co', productId: 'p', quantity: 2, serials: ['s-1', 'S-2'], document: { type: 'X', id: 'x', number: 'X-1' }, userId: null };

  it('on a sale', async () => {
    const sold = await service.sell(tx(), { ...common, shopId: 'shop', customerId: null, date: new Date('2026-12-03T00:00:00Z') });
    expect(sold).toEqual(['S-1', 'S-2']);
  });

  it('on a return or write-off', async () => {
    const moved = await service.move(tx(), { ...common, from: [SerialNumberStatus.IN_STOCK], to: { status: SerialNumberStatus.SCRAPPED }, event: 'SCRAPPED' });
    expect(moved).toEqual(['S-1', 'S-2']);
  });
});
