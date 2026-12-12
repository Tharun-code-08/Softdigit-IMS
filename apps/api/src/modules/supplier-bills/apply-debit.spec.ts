import { ConflictException } from '@nestjs/common';
import { Prisma, SupplierBillStatus } from '@prisma/client';
import { applyDebitToSupplierBill } from './apply-debit';

const D = (v: string | number) => new Prisma.Decimal(v);

const bill = (over: object = {}) => ({
  id: 'bill-1', goodsReceiptId: 'gr-1', purchaseOrderId: null, status: SupplierBillStatus.PARTIALLY_PAID,
  totalValue: D(1000), paidValue: D(900), debitedValue: D(0), tdsAmount: null, ...over,
});

function mockTx(bills: object[], count = 1) {
  return {
    supplierBillHeader: { findMany: jest.fn().mockResolvedValue(bills), updateMany: jest.fn().mockResolvedValue({ count }) },
    // The return is Inventory's row: this function never touches it.
    supplierReturn: { update: jest.fn() },
  };
}
const ret = (over: object = {}) => ({ shopId: 's', supplierId: 'sup', goodsReceiptId: 'gr-1', purchaseOrderId: null, totalValue: D(60), ...over });
const run = (tx: ReturnType<typeof mockTx>, over: object = {}) => applyDebitToSupplierBill(tx as unknown as Prisma.TransactionClient, ret(over), 'u');

describe('applyDebitToSupplierBill (RET-06)', () => {
  it('sets the return off against the open bill and says which bill, without writing the return', async () => {
    const tx = mockTx([bill()]);
    const result = await run(tx);
    expect(result.supplierBillId).toBe('bill-1');
    expect(result.applied.toString()).toBe('60');
    expect(tx.supplierBillHeader.updateMany).toHaveBeenCalledWith({
      where: { id: 'bill-1', paidValue: D(900), debitedValue: D(0) },
      data: { debitedValue: D(60), status: SupplierBillStatus.PARTIALLY_PAID, updatedById: 'u' },
    });
    expect(tx.supplierReturn.update).not.toHaveBeenCalled();
  });

  it('caps what is set off at the bill\'s open balance, which settles the bill', async () => {
    const tx = mockTx([bill({ paidValue: D(950) })]);
    const result = await run(tx, { totalValue: D(200) });
    expect(result.applied.toString()).toBe('50');
    expect(tx.supplierBillHeader.updateMany.mock.calls[0][0].data).toMatchObject({ debitedValue: D(50), status: SupplierBillStatus.PAID });
  });

  it('prefers the bill for the same goods receipt', async () => {
    const tx = mockTx([bill({ id: 'other', goodsReceiptId: null, purchaseOrderId: 'po-1' }), bill()]);
    expect((await run(tx, { purchaseOrderId: 'po-1' })).supplierBillId).toBe('bill-1');
  });

  it('sets nothing off when there is no open bill, no receipt or order to look for, or nothing to set off', async () => {
    expect(await run(mockTx([]))).toEqual({ applied: D(0), supplierBillId: null });
    expect(await run(mockTx([bill({ paidValue: D(1000) })]))).toEqual({ applied: D(0), supplierBillId: null });
    const none = mockTx([bill()]);
    expect(await run(none, { goodsReceiptId: null })).toEqual({ applied: D(0), supplierBillId: null });
    expect(none.supplierBillHeader.findMany).not.toHaveBeenCalled();
    expect(await run(none, { totalValue: D(0) })).toEqual({ applied: D(0), supplierBillId: null });
  });

  it('refuses when the bill changed since it was read', async () => {
    await expect(run(mockTx([bill()], 0))).rejects.toThrow(ConflictException);
  });
});
