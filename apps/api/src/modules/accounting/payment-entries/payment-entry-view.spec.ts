import { PaymentAllocationDocType, PaymentEntryStatus, PaymentEntryType, Prisma } from '@prisma/client';
import { PaymentEntryService } from './payment-entry.service';

const D = (value: string) => new Prisma.Decimal(value);

describe('a payment entry waiting for approval', () => {
  it('says which bills it asks to be set against, by their numbers', async () => {
    const db = {
      supplier: { findMany: jest.fn().mockResolvedValue([{ id: 'sup-1', supplierName: 'Rao Supplies' }]) },
      glAccount: { findMany: jest.fn().mockResolvedValue([{ id: 'acc-1', name: 'Current account' }]) },
      supplierBillHeader: { findMany: jest.fn().mockResolvedValue([{ id: 'bill-1', billNumber: 'B-12' }]) },
    };
    const entry = {
      id: 'pe-1', paymentType: PaymentEntryType.PAY, partyId: 'sup-1', accountId: 'acc-1', status: PaymentEntryStatus.PENDING_APPROVAL,
      amount: D('1000'), tdsAmount: D('0'), tdsSectionId: null, allocations: [],
      requestedAllocations: [{ documentType: PaymentAllocationDocType.SUPPLIER_BILL, documentId: 'bill-1', amount: '600.00' }],
    };
    const { views } = PaymentEntryService.prototype as unknown as { views: (db: unknown, entries: unknown[]) => Promise<Array<Record<string, unknown>>> };

    const [view] = await views.call({}, db, [entry]);

    expect(view.requestedAllocations).toEqual([{ documentType: 'SUPPLIER_BILL', documentId: 'bill-1', amount: '600.00', documentNumber: 'B-12' }]);
    expect(view.allocations).toEqual([]);
    expect(db.supplierBillHeader.findMany).toHaveBeenCalledWith({ where: { id: { in: ['bill-1'] } }, select: { id: true, billNumber: true } });
  });
});
