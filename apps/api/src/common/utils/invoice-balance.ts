import { Prisma } from '@prisma/client';
import { roundMoney } from './money';

/** What is still owed on an invoice: total, less payments, less credit notes applied, never below zero (RET-05). */
export function invoiceOpenBalance(invoice: {
  totalValue: Prisma.Decimal.Value;
  paidValue: Prisma.Decimal.Value;
  creditedValue?: Prisma.Decimal.Value | null;
}): Prisma.Decimal {
  const open = roundMoney(
    new Prisma.Decimal(invoice.totalValue).sub(invoice.paidValue).sub(invoice.creditedValue ?? 0),
  );
  return open.lt(0) ? new Prisma.Decimal(0) : open;
}

/** What is still owed on a supplier bill: total, less payments, less supplier returns debited, never below zero (RET-06). */
export function supplierBillOpenBalance(bill: {
  totalValue: Prisma.Decimal.Value;
  paidValue: Prisma.Decimal.Value;
  debitedValue?: Prisma.Decimal.Value | null;
}): Prisma.Decimal {
  return invoiceOpenBalance({ totalValue: bill.totalValue, paidValue: bill.paidValue, creditedValue: bill.debitedValue });
}
