import { cashMethods, methodKey, shopTakings, shopTakingsByDay, tally } from './day-takings';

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
