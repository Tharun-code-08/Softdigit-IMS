import { StatementsService } from './statements.service';

describe('StatementsService', () => {
  const user = { id: 'u1', shopId: 'shop1', tenantShopIds: ['shop1'], companyId: 'company1', permissions: ['report:view'] } as any;
  it('reconciles customer invoices and payments into a running balance', async () => {
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 'shop1', customerCode: 'C1', customerName: 'Customer' }) },
      invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([{ id: 'i1', invoiceNumber: 'INV-1', invoiceDate: new Date('2026-11-05'), totalValue: 100 }]) },
      paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([{ id: 'p1', receiptNumber: 'RCPT-1', receiptDate: new Date('2026-11-06'), amount: 40, method: 'CASH' }]) },
      paymentEntry: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      customerReturn: { findMany: jest.fn().mockResolvedValue([]) },
      customerRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      openingBalanceLine: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const result = await new StatementsService(prisma).customer(user, 'c1', { from: '2026-11-01', to: '2026-11-30' });
    expect(result.openingBalance).toBe(0); expect(result.closingBalance).toBe(60); expect(result.entries).toHaveLength(2);
    // A reversed receipt is in neither the opening balance nor the rows.
    for (const call of [...prisma.paymentReceipt.aggregate.mock.calls, ...prisma.paymentReceipt.findMany.mock.calls]) expect(call[0].where).toMatchObject({ reversedAt: null, paymentEntryId: null });
  });

  it('raises what the customer owes again by the money handed back for a return', async () => {
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 'shop1', customerCode: 'C1', customerName: 'Customer' }) },
      invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentEntry: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 100 } }), findMany: jest.fn().mockResolvedValue([]) },
      customerRefund: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 30 } }),
        findMany: jest.fn().mockResolvedValue([{ id: 'r1', refundDate: new Date('2026-11-04'), amount: 20, method: 'CASH', return: { returnNumber: 'CRT-1' } }]),
      },
      openingBalanceLine: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const result = await new StatementsService(prisma).customer(user, 'c1', { from: '2026-11-01', to: '2026-11-30' });
    expect([result.openingBalance, result.closingBalance]).toEqual([-70, -50]);
    expect(result.entries).toEqual([expect.objectContaining({ type: 'REFUND', reference: 'CRT-1', debit: 20 })]);
  });

  it('includes imported opening balances and their reversals (E21)', async () => {
    const journal = (id: string, date: string, reversalOfId: string | null) => ({ id, journalNumber: id, entryDate: new Date(date), reversalOfId });
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 'shop1', customerCode: 'C1', customerName: 'Customer' }) },
      invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentEntry: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      customerRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      openingBalanceLine: {
        findMany: jest.fn().mockResolvedValue([
          // Before the period: rolls into the opening balance.
          { debit: 500, credit: 0, journal: journal('OB-1', '2026-03-31', null) },
          // In the period: an opening balance and its reversal.
          { debit: 200, credit: 0, journal: journal('OB-2', '2026-11-02', null) },
          { debit: 0, credit: 200, journal: journal('REV-OB-2', '2026-11-03', 'OB-2') },
        ]),
      },
    };
    const result = await new StatementsService(prisma).customer(user, 'c1', { from: '2026-11-01', to: '2026-11-30' });
    expect(result.openingBalance).toBe(500);
    expect(result.entries.map((e) => e.type)).toEqual(['OPENING_BALANCE', 'OPENING_BALANCE_REVERSAL']);
    expect(result.closingBalance).toBe(500);
  });

  it('leaves draft invoices, credit notes and supplier bills out, as the outstanding report does', async () => {
    const prisma: any = {
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', shopId: 'shop1', customerCode: 'C1', customerName: 'Customer' }) },
      supplier: { findUnique: jest.fn().mockResolvedValue({ id: 's1', supplierName: 'Supplier', supplierCode: 'S1', companyId: 'company1' }) },
      invoiceHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentReceipt: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      paymentEntry: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      supplierBillHeader: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0, tdsAmount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      supplierPayment: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      supplierReturn: { aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 0 } }), findMany: jest.fn().mockResolvedValue([]) },
      customerRefund: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }), findMany: jest.fn().mockResolvedValue([]) },
      openingBalanceLine: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new StatementsService(prisma);
    await service.customer(user, 'c1', { from: '2026-11-01', to: '2026-11-30' });
    await service.supplier(user, 's1', { from: '2026-11-01', to: '2026-11-30' });
    const posted = { notIn: ['VOID', 'DRAFT'] };
    for (const call of [...prisma.invoiceHeader.aggregate.mock.calls, ...prisma.invoiceHeader.findMany.mock.calls]) expect(call[0].where.status).toEqual(posted);
    for (const call of [...prisma.creditNote.aggregate.mock.calls, ...prisma.creditNote.findMany.mock.calls]) expect(call[0].where.status).toEqual(posted);
    for (const call of [...prisma.supplierBillHeader.aggregate.mock.calls, ...prisma.supplierBillHeader.findMany.mock.calls]) expect(call[0].where.status).toEqual(posted);
  });
});
