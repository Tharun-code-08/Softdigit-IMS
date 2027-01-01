import { StoreClosingService } from './store-closing.service';

describe('StoreClosingService', () => {
  const user = { id: 'u1', role: 'STAFF', shopId: 'shop1', companyId: 'company1', tenantShopIds: ['shop1'], permissions: ['shop:write'] } as any;
  it('requires a reason for a cash discrepancy', async () => {
    const prisma: any = {
      storeClosingSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 'close1', shopId: 'shop1', closingDate: new Date('2026-11-05'), status: 'DRAFT', openingCash: 100, cashRefunds: 0, cashExpenses: 0, cashDeposits: 0, cashWithdrawals: 0 }),
      },
      paymentReceipt: { findMany: jest.fn().mockResolvedValue([{ method: 'CASH', amount: 50 }]) },
      paymentEntry: { findMany: jest.fn().mockResolvedValue([]) },
      posShift: { findMany: jest.fn().mockResolvedValue([]) },
      modeOfPayment: { findMany: jest.fn().mockResolvedValue([]) },
      customerRefund: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new StoreClosingService(prisma, {} as any, { post: jest.fn().mockResolvedValue(null) } as never);
    await expect(service.submit(user, 'close1', { actualCash: 1 } as any)).rejects.toThrow('discrepancy reason');
  });

  it('takes the cash handed back for returns out of what the drawer should hold', async () => {
    const day = new Date('2026-11-05T00:00:00.000Z');
    const prisma: any = {
      storeClosingSession: {
        findUnique: jest.fn().mockResolvedValue({ id: 'close1', shopId: 'shop1', companyId: 'company1', closingDate: day, status: 'DRAFT', openingCash: 100, cashExpenses: 0, cashDeposits: 0, cashWithdrawals: 0 }),
        update: jest.fn(async ({ data }: { data: object }) => data),
      },
      paymentReceipt: { findMany: jest.fn().mockResolvedValue([{ method: 'CASH', amount: 50 }]) },
      paymentEntry: { findMany: jest.fn().mockResolvedValue([]) },
      posShift: { findMany: jest.fn().mockResolvedValue([]) },
      modeOfPayment: { findMany: jest.fn().mockResolvedValue([]) },
      // Money handed back another way never was in the drawer.
      customerRefund: { findMany: jest.fn().mockResolvedValue([{ amount: 30, method: 'CASH', refundDate: day }, { amount: 20, method: 'UPI', refundDate: day }]) },
      $transaction: jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma)),
    };
    const service = new StoreClosingService(prisma, {} as any, { post: jest.fn() } as never);
    const submitted = await service.submit(user, 'close1', { actualCash: 120 } as any);
    expect([Number(submitted.cashRefunds), Number(submitted.expectedCash), Number(submitted.variance)]).toEqual([30, 120, 0]);
  });

  it('prevents non-admin approval', async () => {
    const service = new StoreClosingService({} as any, {} as any, { post: jest.fn().mockResolvedValue(null) } as never);
    await expect(service.approve(user, 'close1')).rejects.toThrow('Only an owner or admin');
  });

  it("opens the shop's today in its company's time zone when no date is given", async () => {
    jest.useFakeTimers({ now: new Date('2026-12-03T20:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const prisma: any = {
        shop: {
          findFirst: jest.fn().mockResolvedValue({ id: 'shop1' }),
          findUnique: jest.fn().mockResolvedValue({ company: { regionalSettings: { timeZone: 'Asia/Kolkata' } } }),
        },
        storeClosingSession: { findUnique: jest.fn().mockResolvedValue({ id: 'existing' }) },
      };
      const service = new StoreClosingService(prisma, {} as any, { post: jest.fn() } as never);
      await expect(service.create(user, {} as any)).resolves.toEqual({ id: 'existing' });
      expect(prisma.storeClosingSession.findUnique).toHaveBeenCalledWith({
        where: { shopId_closingDate: { shopId: 'shop1', closingDate: new Date('2026-12-04T00:00:00Z') } },
      });
    } finally {
      jest.useRealTimers();
    }
  });
});
