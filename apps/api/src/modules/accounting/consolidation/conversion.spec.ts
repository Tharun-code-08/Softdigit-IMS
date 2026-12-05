import { Prisma } from '@prisma/client';
import { convertBalances, convertDays, convertHistory, convertTotals, dayText, MissingGroupRate, RateTable } from './conversion';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const net = (t?: { debit: Prisma.Decimal; credit: Prisma.Decimal }) => (t ? t.debit.sub(t.credit).toFixed(2) : '0.00');

const rates = () =>
  new RateTable('USD', [
    { rateDate: day('2026-04-10'), rate: D(82) },
    { rateDate: day('2026-04-01'), rate: D(80) },
    { rateDate: day('2026-04-20'), rate: D(85) },
  ]);

describe('group conversion (slice 10.2c)', () => {
  it('uses the latest rate on or before a day, and none before the first', () => {
    const table = rates();
    expect(table.on(day('2026-04-01')).rate.toString()).toBe('80');
    expect(table.on(day('2026-04-15')).rate.toString()).toBe('82');
    expect(table.on(day('2026-12-31')).rate.toString()).toBe('85');
    expect(() => table.on(day('2026-03-31'))).toThrow(MissingGroupRate);
    expect([...table.used.keys()].sort()).toEqual(['2026-04-01', '2026-04-10', '2026-04-20']);
    expect(table.on(day('2026-04-02'), false).rate.toString()).toBe('80');
  });

  it('names the earliest day with no rate, so one rate fixes the report', () => {
    const table = rates();
    expect(() => table.check([day('2026-04-05'), day('2026-03-02'), day('2026-03-20')])).toThrow('No USD rate on or before 2 Mar 2026');
    expect(() => new RateTable('EUR', []).check([day('2026-04-05')])).toThrow('No EUR rate on or before 5 Apr 2026');
    expect(() => table.check([day('2026-04-05')])).not.toThrow();
    expect(dayText(day('2024-04-01'))).toBe('1 Apr 2024');
  });

  it('converts totals at one rate, each side rounded to the cent', () => {
    const out = convertTotals(new Map([['cash', { debit: D('10.005'), credit: D(1) }]]), D('83.123'));
    expect(out.get('cash')!.debit.toFixed(2)).toBe('831.65');
    expect(out.get('cash')!.credit.toFixed(2)).toBe('83.12');
  });

  it('converts balances: the opening at the start rate, the movement at the end rate, the change in value on its side', () => {
    const before = new Map([['bank', { debit: D(1000), credit: D(0) }]]);
    const through = new Map([
      ['bank', { debit: D(1500), credit: D(200) }],
      ['loan', { debit: D(0), credit: D(300) }],
    ]);
    const out = convertBalances(before, through, D(80), D(84));
    expect(net(out.before.get('bank'))).toBe('80000.00');
    // The closing reads as 1,300 at 84; the movement stays 500 and 200 at 84; the opening gains 4,000 in value.
    expect(net(out.through.get('bank'))).toBe('109200.00');
    expect(out.through.get('bank')!.debit.toFixed(2)).toBe('126000.00');
    expect(out.through.get('bank')!.credit.toFixed(2)).toBe('16800.00');
    expect(net(out.before.get('loan'))).toBe('0.00');
    expect(net(out.through.get('loan'))).toBe('-25200.00');
  });

  it('puts a fall in value on the credit side', () => {
    const out = convertBalances(new Map([['bank', { debit: D(100), credit: D(0) }]]), new Map([['bank', { debit: D(100), credit: D(0) }]]), D(84), D(80));
    expect(out.through.get('bank')!.credit.toFixed(2)).toBe('400.00');
    expect(net(out.through.get('bank'))).toBe('8000.00');
  });

  it('converts each day at that day’s rate', () => {
    const out = convertDays(
      [
        { accountId: 'sales', day: day('2026-04-05'), debit: D(0), credit: D(100) },
        { accountId: 'sales', day: day('2026-04-12'), debit: D(0), credit: D(100) },
        { accountId: 'rent', day: day('2026-04-25'), debit: D(50), credit: D(0) },
      ],
      rates(),
    );
    expect(net(out.get('sales'))).toBe('-16200.00');
    expect(net(out.get('rent'))).toBe('4250.00');
  });

  it('closes a year at what its income and expenses were converted to, leaving nothing on them', () => {
    const table = rates();
    const out = convertHistory(
      [
        { accountId: 'capital', day: day('2026-04-01'), debit: D(0), credit: D(1000) },
        { accountId: 'sales', day: day('2026-04-05'), debit: D(0), credit: D(100) },
        { accountId: 'sales', day: day('2026-04-12'), debit: D(0), credit: D(100) },
        { accountId: 'rent', day: day('2026-04-12'), debit: D(40), credit: D(0) },
        { accountId: 'sales', day: day('2026-04-25'), debit: D(0), credit: D(10) },
      ],
      [
        // The year closes on 20 Apr at 85: 200 of sales and 40 of rent into retained profit (160).
        { voucherId: 'v1', accountId: 'sales', rootType: 'INCOME', day: day('2026-04-20'), debit: D(200), credit: D(0) },
        { voucherId: 'v1', accountId: 'rent', rootType: 'EXPENSE', day: day('2026-04-20'), debit: D(0), credit: D(40) },
        { voucherId: 'v1', accountId: 'retained', rootType: 'EQUITY', day: day('2026-04-20'), debit: D(0), credit: D(160) },
      ],
      table,
    );
    expect(net(out.get('capital'))).toBe('-80000.00');
    expect(net(out.get('rent'))).toBe('0.00');
    // Only the sales after the closing remain: 10 at 85.
    expect(net(out.get('sales'))).toBe('-850.00');
    // 8,000 + 8,200 of sales less 3,280 of rent, at their own days' rates (not 160 at 85 = 13,600).
    expect(net(out.get('retained'))).toBe('-12920.00');
  });

  it('closes part of a balance in proportion', () => {
    const out = convertHistory(
      [{ accountId: 'sales', day: day('2026-04-05'), debit: D(0), credit: D(300) }],
      [
        { voucherId: 'v1', accountId: 'sales', rootType: 'INCOME', day: day('2026-04-20'), debit: D(100), credit: D(0) },
        { voucherId: 'v1', accountId: 'retained', rootType: 'EQUITY', day: day('2026-04-20'), debit: D(0), credit: D(100) },
      ],
      rates(),
    );
    expect(net(out.get('sales'))).toBe('-16000.00');
    expect(net(out.get('retained'))).toBe('-8000.00');
  });
});
