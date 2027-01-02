import { Prisma } from '@prisma/client';
import { cashMethods, cashPaidOutByDay, methodKey, shopTakings, shopTakingsByDay, tally } from './day-takings';

describe('day takings (B4c)', () => {
  it('keys methods in upper case, OTHER when empty', () => {
    expect(methodKey(' upi ')).toBe('UPI');
    expect(methodKey(null)).toBe('OTHER');
    expect(methodKey('  ')).toBe('OTHER');
  });

  it('totals payments by method and picks out the cash', () => {
    const takings = tally(
      [
        { method: 'cash', amount: '100.10' },
        { method: 'CASH', amount: 50 },
        { method: 'Cash counter', amount: '20' },
        { method: 'UPI', amount: '30.005' },
        { method: null, amount: 5 },
      ],
      new Set(['CASH', 'CASH COUNTER']),
    );
    expect(takings.byMethod).toEqual({ CASH: 150.1, 'CASH COUNTER': 20, UPI: 30.01, OTHER: 5 });
    expect(takings.cash.toString()).toBe('170.1');
    expect(takings.total.toString()).toBe('205.11');
  });

  it("counts the company's cash-type modes of payment as cash", async () => {
    const db: any = { modeOfPayment: { findMany: jest.fn().mockResolvedValue([{ name: 'Cash counter' }, { name: ' petty cash ' }]) } };
    expect([...(await cashMethods(db, 'company1'))]).toEqual(['CASH', 'CASH COUNTER', 'PETTY CASH']);
    expect(db.modeOfPayment.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: 'company1', type: 'CASH' } }));
  });

  it("takes a shop's standing receipts (not a payment entry's) and the payment entries it received", async () => {
    const db: any = {
      paymentReceipt: { findMany: jest.fn().mockResolvedValue([{ method: 'CASH', amount: 40 }]) },
      paymentEntry: { findMany: jest.fn().mockResolvedValue([{ method: 'Cash counter', amount: 60 }, { method: 'NEFT', amount: 100 }]) },
      modeOfPayment: { findMany: jest.fn().mockResolvedValue([{ name: 'Cash counter' }]) },
    };
    const from = new Date('2026-11-23T00:00:00.000Z');
    const to = new Date('2026-11-24T00:00:00.000Z');
    const takings = await shopTakings(db, 'company1', 'shop1', from, to);
    expect(db.paymentReceipt.findMany.mock.calls[0][0].where).toEqual({ shopId: 'shop1', receiptDate: { gte: from, lt: to }, reversedAt: null, paymentEntryId: null });
    expect(db.paymentEntry.findMany.mock.calls[0][0].where).toMatchObject({ shopId: 'shop1', paymentType: 'RECEIVE', status: 'SUBMITTED' });
    expect(takings.cash.toString()).toBe('100');
    expect(takings.total.toString()).toBe('200');
  });

  it('leaves a reversed receipt out of the days as well', async () => {
    const day = new Date('2026-11-23T00:00:00.000Z');
    const db: any = {
      paymentReceipt: { findMany: jest.fn().mockResolvedValue([{ method: 'CASH', amount: 40, receiptDate: day }]) },
      paymentEntry: { findMany: jest.fn().mockResolvedValue([]) },
      modeOfPayment: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const takings = await shopTakingsByDay(db, 'company1', 'shop1', [day]);
    expect(db.paymentReceipt.findMany.mock.calls[0][0].where).toMatchObject({ shopId: 'shop1', reversedAt: null, paymentEntryId: null });
    expect(takings.get(day.getTime())!.total.toString()).toBe('40');
  });
});

describe('cash paid out of the drawer', () => {
  const D = (value: number | string) => new Prisma.Decimal(value);
  const DAY = new Date('2027-01-03T00:00:00.000Z');
  const paid = (amount: number, method: string | null, over: object = {}) => ({ amount: D(amount), method, currency: null, fxRateUsed: null, paymentDate: DAY, ...over });

  function setup(found: { drawer?: string | null; expenses?: object[]; payments?: object[]; entries?: object[]; modes?: object[] } = {}) {
    const db = {
      glAccount: { findFirst: jest.fn().mockResolvedValue(found.drawer === null ? null : { id: found.drawer ?? 'acc-cash' }) },
      journalEntryItem: { findMany: jest.fn().mockResolvedValue(found.expenses ?? []) },
      supplierPayment: { findMany: jest.fn().mockResolvedValue(found.payments ?? []) },
      paymentEntry: { findMany: jest.fn().mockResolvedValue(found.entries ?? []) },
      modeOfPayment: { findMany: jest.fn().mockResolvedValue(found.modes ?? [{ name: 'Cash', accountId: 'acc-cash' }, { name: 'Petty cash', accountId: 'acc-petty' }, { name: 'Counter 2', accountId: 'acc-cash' }, { name: 'UPI', accountId: 'acc-bank' }]) },
      tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) },
    };
    return { db, total: async () => (await cashPaidOutByDay(db as never, 'co1', 's1', [DAY])).get(DAY.getTime())?.toFixed(2) };
  }

  it('is the cash expenses and the suppliers together', async () => {
    const { total } = setup({
      expenses: [{ credit: D(200), entry: { postingDate: DAY } }],
      payments: [paid(1000, 'cash')],
      entries: [{ amount: D(500), tdsAmount: D(50), postingDate: DAY }],
    });
    // The TDS that was kept back did not leave the drawer.
    expect(await total()).toBe('1650.00');
  });

  it('goes by the account a way of paying belongs to, as the payment itself was posted', async () => {
    const { db, total } = setup({ payments: [paid(1, 'Counter 2'), paid(10, 'Petty cash'), paid(100, 'UPI'), paid(1000, null), paid(10000, 'Cheque')] });
    expect(await total()).toBe('1.00');
    expect(db.supplierPayment.findMany.mock.calls[0][0].where).toEqual({ shopId: 's1', paymentDate: { in: [DAY] }, reversedAt: null, paymentEntryId: null });
    expect(db.paymentEntry.findMany.mock.calls[0][0].where).toEqual({ companyId: 'co1', shopId: 's1', accountId: 'acc-cash', paymentType: 'PAY', status: 'SUBMITTED', postingDate: { in: [DAY] } });
  });

  it('leaves the drawer alone when the company keeps "Cash" on another account', async () => {
    expect(await setup({ payments: [paid(100, 'CASH')], modes: [{ name: 'Cash', accountId: 'acc-safe' }] }).total()).toBeUndefined();
  });

  it('takes a payment in another currency at its rate', async () => {
    expect(await setup({ payments: [paid(10, 'Cash', { currency: 'USD', fxRateUsed: D('83.25') })] }).total()).toBe('832.50');
  });

  it('counts what was paid in cash also before the books are set up', async () => {
    const { db, total } = setup({ drawer: null, modes: [], payments: [paid(300, 'CASH'), paid(40, 'UPI')] });
    expect(await total()).toBe('300.00');
    expect(db.journalEntryItem.findMany).not.toHaveBeenCalled();
    expect(db.paymentEntry.findMany).not.toHaveBeenCalled();
  });

  it('asks nothing without a day', async () => {
    const { db } = setup();
    expect((await cashPaidOutByDay(db as never, 'co1', 's1', [])).size).toBe(0);
    expect(db.glAccount.findFirst).not.toHaveBeenCalled();
  });
});
