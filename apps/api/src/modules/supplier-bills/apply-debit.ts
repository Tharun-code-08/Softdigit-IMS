import { ConflictException } from '@nestjs/common';
import { Prisma, SupplierBillStatus } from '@prisma/client';
import { supplierBillOpenBalance } from '../../common/utils/invoice-balance';
import { roundMoney } from '../../common/utils/money';

/**
 * Set a supplier return's value against the open bill for the same goods receipt
 * (or purchase order), at most that bill's open balance (RET-06, #210). With no open bill nothing
 * is set off and the return stays a credit on the supplier's statement. The bill is updated here; what was set
 * off and against which bill is for the return to record as its debit note (the return is Inventory's row).
 */
export async function applyDebitToSupplierBill(
  tx: Prisma.TransactionClient,
  ret: { shopId: string; supplierId: string | null; goodsReceiptId: string | null; purchaseOrderId: string | null; totalValue: Prisma.Decimal.Value },
  userId: string | null,
): Promise<{ applied: Prisma.Decimal; supplierBillId: string | null }> {
  const links = [
    ...(ret.goodsReceiptId ? [{ goodsReceiptId: ret.goodsReceiptId }] : []),
    ...(ret.purchaseOrderId ? [{ purchaseOrderId: ret.purchaseOrderId }] : []),
  ];
  const none = { applied: new Prisma.Decimal(0), supplierBillId: null };
  if (links.length === 0 || new Prisma.Decimal(ret.totalValue).lte(0)) return none;
  const bills = await tx.supplierBillHeader.findMany({
    where: {
      shopId: ret.shopId,
      ...(ret.supplierId ? { supplierId: ret.supplierId } : {}),
      status: { in: [SupplierBillStatus.ISSUED, SupplierBillStatus.PARTIALLY_PAID] },
      // Not against a foreign-currency bill (only a rate makes one): the return stays a credit on the supplier's account (6.1c).
      fxRateUsed: null,
      OR: links,
    },
    orderBy: [{ billDate: 'asc' }, { createdAt: 'asc' }],
  });
  // Prefer the bill for the same goods receipt.
  const bill =
    bills.find((b) => ret.goodsReceiptId && b.goodsReceiptId === ret.goodsReceiptId && supplierBillOpenBalance(b).gt(0)) ??
    bills.find((b) => supplierBillOpenBalance(b).gt(0));
  if (!bill) return none;

  const applied = Prisma.Decimal.min(roundMoney(new Prisma.Decimal(ret.totalValue)), supplierBillOpenBalance(bill));
  const debited = roundMoney(new Prisma.Decimal(bill.debitedValue).add(applied));
  // Settled once payments and returns cover what the supplier is owed: the bill less its TDS.
  const settled = new Prisma.Decimal(bill.paidValue).add(debited).gte(new Prisma.Decimal(bill.totalValue).sub(bill.tdsAmount ?? 0));
  const updated = await tx.supplierBillHeader.updateMany({
    where: { id: bill.id, paidValue: bill.paidValue, debitedValue: bill.debitedValue },
    data: {
      debitedValue: debited,
      status: settled ? SupplierBillStatus.PAID : SupplierBillStatus.PARTIALLY_PAID,
      updatedById: userId,
    },
  });
  if (updated.count !== 1) throw new ConflictException('Supplier bill changed concurrently; retry');
  return { applied, supplierBillId: bill.id };
}
