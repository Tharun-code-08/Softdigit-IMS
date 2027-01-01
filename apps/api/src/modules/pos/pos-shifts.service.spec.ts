import { PosShiftStatus, Prisma } from '@prisma/client';
import { PosShiftsService } from './pos-shifts.service';

const D = (n: number) => new Prisma.Decimal(n);
type Receipt = { method: string; amount: Prisma.Decimal; reversedAt: Date | null; invoice: { posShiftId: string } };

describe('PosShiftsService: the money of a shift', () => {
  const shift = { id: 'shift-1', companyId: 'co-1', shopId: 'shop-1', status: PosShiftStatus.OPEN, openingCash: D(100), openedById: 'u-1', closedById: null };

  function setup(receipts: Receipt[]) {
    const prisma = {
      invoiceHeader: {
        aggregate: jest.fn().mockResolvedValue({ _count: { _all: 2 }, _sum: { totalValue: D(80) } }),
        groupBy: jest.fn().mockResolvedValue([{ posShiftId: shift.id, _count: { _all: 2 }, _sum: { totalValue: D(80) } }]),
      },
      paymentReceipt: { findMany: jest.fn(async ({ where }: { where: { reversedAt?: null } }) => receipts.filter((row) => !('reversedAt' in where) || row.reversedAt === where.reversedAt)) },
      customerRefund: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const billing = { cashPaymentMethods: jest.fn().mockResolvedValue(new Set(['CASH'])) };
    return { prisma, service: new PosShiftsService(prisma as never, {} as never, {} as never, billing as never) };
  }

  it('does not count a reversed receipt, neither while the shift is open nor when it is closed', async () => {
    const receipt = (amount: number, reversedAt: Date | null = null): Receipt => ({ method: 'CASH', amount: D(amount), reversedAt, invoice: { posShiftId: shift.id } });
    const { prisma, service } = setup([receipt(50), receipt(30, new Date())]);
    const atClose = await service.totals(prisma as never, shift);
    expect([atClose.cashSales.toFixed(2), atClose.expectedCash.toFixed(2)]).toEqual(['50.00', '150.00']);
    const [shown] = (await (service as unknown as { present(rows: unknown[]): Promise<(typeof atClose)[]> }).present([shift]));
    expect([shown.paymentTotals, shown.expectedCash.toFixed(2)]).toEqual([{ CASH: 50 }, '150.00']);
  });
});
