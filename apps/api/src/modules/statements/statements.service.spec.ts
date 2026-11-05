import { StatementsService } from './statements.service';

describe('StatementsService', () => {
  const user = { id: 'u1', shopId: 'shop1', tenantShopIds: ['shop1'], companyId: 'company1', permissions: ['report:view'] } as any;
  it('reconciles customer invoices and payments into a running balance', async () => {
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 'shop1', customerCode: 'C1', customerName: 'Customer' }) },
      invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([{ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: new Date('2026-11-05'), totalValue: 100 }]) },
      paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([{ id: 'p1', receiptNumber: 'RCPT-1', receiptDate: new Date('2026-11-06'), amount: 40, method: 'CASH' }]) },
      creditNote: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      customerReturn: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const result = await new StatementsService(prisma).customer(user, 'c1', { from: '2026-11-01', to: '2026-11-30' });
    expect(result.openingBalance).toBe(0); expect(result.closingBalance).toBe(60); expect(result.entries).toHaveLength(2);
  });
});
