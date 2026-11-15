import { Prisma } from '@prisma/client';
import { disposalFigures, disposalLines, partMonth } from './asset-disposal';
import { blockYears, taxYears, type TaxAsset } from './income-tax-depreciation';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

describe('disposing of an asset', () => {
  it('charges the month of disposal by days up to the day', () => {
    const november = { periodStart: d('2026-11-01'), periodEnd: d('2026-11-30'), amount: 3000 };
    expect(partMonth(november, d('2026-11-10')).toFixed(2)).toBe('1000.00');
    expect(partMonth(november, d('2026-11-30')).toFixed(2)).toBe('3000.00');
    expect(partMonth(november, d('2026-12-05')).toFixed(2)).toBe('3000.00');
    expect(partMonth(november, d('2026-10-31')).toFixed(2)).toBe('0.00');
  });

  it('sets what it fetched against its book value', () => {
    const sold = disposalFigures({ grossCost: 60000, depreciated: 20000, proceeds: 45000 });
    expect([sold.bookValue.toFixed(2), sold.gainLoss.toFixed(2)]).toEqual(['40000.00', '5000.00']);
    expect(disposalFigures({ grossCost: 60000, depreciated: 20000, proceeds: 0 }).gainLoss.toFixed(2)).toBe('-40000.00');
  });

  it('builds a balanced voucher: cost out, depreciation out, proceeds in, the gain credited or the loss debited', () => {
    const gain = disposalLines({ grossCost: 60000, depreciated: 20000, proceeds: 45000 });
    expect(gain.map((l) => [l.account, l.amount.toFixed(2)])).toEqual([
      ['ASSET', '-60000.00'],
      ['ACCUMULATED', '20000.00'],
      ['PROCEEDS', '45000.00'],
      ['GAIN_LOSS', '-5000.00'],
    ]);
    const scrap = disposalLines({ grossCost: 60000, depreciated: 57000, proceeds: 0 });
    expect(scrap.map((l) => [l.account, l.amount.toFixed(2)])).toEqual([
      ['ASSET', '-60000.00'],
      ['ACCUMULATED', '57000.00'],
      ['GAIN_LOSS', '3000.00'],
    ]);
    for (const lines of [gain, scrap]) expect(lines.reduce((s, l) => s.add(l.amount), D(0)).toFixed(2)).toBe('0.00');
    // Sold for exactly its book value: no gain or loss line.
    expect(disposalLines({ grossCost: 1000, depreciated: 400, proceeds: 600 }).map((l) => l.account)).toEqual(['ASSET', 'ACCUMULATED', 'PROCEEDS']);
  });
});

describe('Income Tax depreciation on a block', () => {
  const block = { id: 'computers', name: 'Computers', rate: 40 };
  const years = taxYears(d('2026-04-01'), d('2028-04-01'));
  const asset = (over: Partial<TaxAsset>): TaxAsset => ({ blockId: 'computers', purchaseDate: d('2026-05-01'), grossCost: 100000, openingWdv: 0, disposalDate: null, disposalProceeds: null, ...over });
  const show = (rows: ReturnType<typeof blockYears>) => rows.map((r) => [r.opening, r.additionsFull, r.additionsHalf, r.proceeds, r.depreciation, r.closing].map((v) => v.toFixed(2)));

  it('names fiscal years from their start', () => {
    expect(years.map((y) => [y.label, y.end.toISOString().slice(0, 10)])).toEqual([
      ['2026-27', '2027-03-31'],
      ['2027-28', '2028-03-31'],
      ['2028-29', '2029-03-31'],
    ]);
    expect(taxYears(d('2026-01-01'), d('2026-01-01'))[0].label).toBe('2026');
  });

  it('writes the block down at its rate, and at half the rate on additions used under 180 days', () => {
    const rows = blockYears(block, [asset({ openingWdv: 50000, purchaseDate: d('2024-06-01') }), asset({}), asset({ purchaseDate: d('2026-12-01'), grossCost: 60000 })], years);
    expect(show(rows)).toEqual([
      // (50,000 + 100,000) at 40% + 60,000 at 20% = 72,000
      ['50000.00', '100000.00', '60000.00', '0.00', '72000.00', '138000.00'],
      ['138000.00', '0.00', '0.00', '0.00', '55200.00', '82800.00'],
      ['82800.00', '0.00', '0.00', '0.00', '33120.00', '49680.00'],
    ]);
  });

  it('takes what a sale fetched off the block, and other blocks’ assets do not count', () => {
    const rows = blockYears(block, [asset({ openingWdv: 80000, purchaseDate: d('2025-04-10') }), asset({ disposalDate: d('2027-06-01'), disposalProceeds: 30000 }), asset({ blockId: 'vehicles', grossCost: 900000 })], years);
    expect(show(rows).slice(0, 2)).toEqual([
      ['80000.00', '100000.00', '0.00', '0.00', '72000.00', '108000.00'],
      ['108000.00', '0.00', '0.00', '30000.00', '31200.00', '46800.00'],
    ]);
  });

  it('closes the block at nil when proceeds exceed it (a capital gain) or its last asset goes (a capital loss)', () => {
    const gain = blockYears(block, [asset({ disposalDate: d('2027-05-01'), disposalProceeds: 90000 }), asset({ purchaseDate: d('2027-04-15'), grossCost: 10000 })], years);
    // Year 2: 60,000 opening + 10,000 bought − 90,000 fetched = −20,000.
    expect([gain[1].capitalGain.toFixed(2), gain[1].depreciation.toFixed(2), gain[1].closing.toFixed(2), gain[2].opening.toFixed(2)]).toEqual(['20000.00', '0.00', '0.00', '0.00']);
    const loss = blockYears(block, [asset({ disposalDate: d('2027-05-01'), disposalProceeds: 15000 })], years);
    expect([loss[1].capitalLoss.toFixed(2), loss[1].depreciation.toFixed(2), loss[1].closing.toFixed(2)]).toEqual(['45000.00', '0.00', '0.00']);
  });

  it('leaves out an asset sold before the first year reported', () => {
    const rows = blockYears(block, [asset({ openingWdv: 40000, purchaseDate: d('2023-04-01'), disposalDate: d('2026-02-01'), disposalProceeds: 5000 })], years);
    expect(rows[0].opening.toFixed(2)).toBe('0.00');
  });
});
