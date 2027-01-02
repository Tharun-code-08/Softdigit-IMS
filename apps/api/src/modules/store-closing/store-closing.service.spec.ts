import { Prisma } from '@prisma/client';
import { StoreClosingService } from './store-closing.service';

const D = (value: number) => new Prisma.Decimal(value);

/** What a day asks for beside its takings, when nothing was paid from the drawer. */
const nothingPaidOut = () => ({
  $executeRaw: jest.fn(),
  glAccount: { findFirst: jest.fn().mockResolvedValue({ id: 'acc-cash' }) },
  journalEntryItem: { findMany: jest.fn().mockResolvedValue([]) },
  supplierPayment: { findMany: jest.fn().mockResolvedValue([]) },
  tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR' }) },
});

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
      ...nothingPaidOut(),
    };
    prisma.$transaction = jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma));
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
      ...nothingPaidOut(),
      $transaction: jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma)),
    };
    const service = new StoreClosingService(prisma, {} as any, { post: jest.fn() } as never);
    const submitted = await service.submit(user, 'close1', { actualCash: 120 } as any);
    expect([Number(submitted.cashRefunds), Number(submitted.expectedCash), Number(submitted.variance)]).toEqual([30, 120, 0]);
  });

  describe('what was paid from the drawer', () => {
    const day = new Date('2027-01-03T00:00:00.000Z');
    const session = (over: object = {}) => ({ id: 'close1', shopId: 'shop1', companyId: 'company1', closingDate: day, status: 'DRAFT', openingCash: 5000, cashExpenses: 0, cashDeposits: 0, cashWithdrawals: 0, ...over });

    function setup(...sessions: object[]) {
      const findUnique = jest.fn();
      for (const one of sessions) findUnique.mockResolvedValueOnce(one);
      const prisma: any = {
        ...nothingPaidOut(),
        storeClosingSession: { findUnique, findMany: jest.fn().mockResolvedValue(sessions), update: jest.fn(async ({ data }: { data: object }) => data) },
        journalEntryItem: { findMany: jest.fn().mockResolvedValue([{ credit: D(200), entry: { postingDate: day } }]) },
        supplierPayment: { findMany: jest.fn().mockResolvedValue([{ amount: D(1000), method: 'Cash', currency: null, fxRateUsed: null, paymentDate: day }]) },
        paymentReceipt: { findMany: jest.fn().mockResolvedValue([]) },
        paymentEntry: { findMany: jest.fn().mockResolvedValue([]) },
        posShift: { findMany: jest.fn().mockResolvedValue([]) },
        modeOfPayment: { findMany: jest.fn().mockResolvedValue([]) },
        customerRefund: { findMany: jest.fn().mockResolvedValue([]) },
      };
      prisma.$transaction = jest.fn(async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma));
      return { prisma, service: new StoreClosingService(prisma, {} as any, { post: jest.fn() } as never) };
    }

    it('leaves no difference when the drawer holds what is left', async () => {
      const { service } = setup(session(), session());
      const kept = await service.submit(user, 'close1', { actualCash: 3800 } as any);
      expect([Number(kept.cashExpenses), Number(kept.expectedCash), Number(kept.variance)]).toEqual([1200, 3800, 0]);
    });

    it('is taken off once when a day that was sent back is counted again', async () => {
      const again = session({ status: 'REJECTED', cashExpenses: 1200, expectedCash: 3800 });
      const { service } = setup(again, again);
      const kept = await service.submit(user, 'close1', { actualCash: 3800 } as any);
      expect([Number(kept.cashExpenses), Number(kept.expectedCash)]).toEqual([1200, 3800]);
    });

    it('is read after the day is held, so that an expense saved in the same moment is in it', async () => {
      const { prisma, service } = setup(session(), session());
      await service.submit(user, 'close1', { actualCash: 3800 } as any);
      const [held] = prisma.$executeRaw.mock.invocationCallOrder;
      for (const read of [prisma.journalEntryItem.findMany, prisma.supplierPayment.findMany, prisma.paymentReceipt.findMany]) expect(read.mock.invocationCallOrder[0]).toBeGreaterThan(held);
      expect(prisma.$executeRaw.mock.calls[0][1]).toBe('store-day:shop1:2027-01-03');
    });

    it('does not count a day twice that somebody else submitted meanwhile', async () => {
      const { prisma, service } = setup(session(), session({ status: 'PENDING_APPROVAL' }));
      await expect(service.submit(user, 'close1', { actualCash: 3800 } as any)).rejects.toThrow('cannot be submitted');
      expect(prisma.storeClosingSession.update).not.toHaveBeenCalled();
    });

    it('is live in the list while the day is open, and as it was counted afterwards', async () => {
      const counted = session({ id: 'close0', status: 'COMPLETED', closingDate: new Date('2027-01-02T00:00:00.000Z'), cashExpenses: 70, expectedCash: 4930 });
      const { prisma, service } = setup(session(), counted);
      const [open, closed] = await service.list(user, 'shop1');
      expect([Number(open.cashExpenses), Number(open.expectedCash)]).toEqual([1200, 3800]);
      expect([Number(closed.cashExpenses), Number(closed.expectedCash)]).toEqual([70, 4930]);
      expect(prisma.supplierPayment.findMany.mock.calls[0][0].where.paymentDate).toEqual({ in: [day] });
    });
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
