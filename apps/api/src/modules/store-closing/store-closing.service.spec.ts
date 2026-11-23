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
    };
    const service = new StoreClosingService(prisma, {} as any, { post: jest.fn().mockResolvedValue(null) } as never);
    await expect(service.submit(user, 'close1', { actualCash: 1 } as any)).rejects.toThrow('discrepancy reason');
  });

  it('prevents non-admin approval', async () => {
    const service = new StoreClosingService({} as any, {} as any, { post: jest.fn().mockResolvedValue(null) } as never);
    await expect(service.approve(user, 'close1')).rejects.toThrow('Only an owner or admin');
  });
});
