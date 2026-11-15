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

/**
 * What is still owed on a supplier bill: total, less payments, less supplier returns debited (RET-06), less the TDS
 * it deducted (paid to the government for the supplier), never below zero.
 */
export function supplierBillOpenBalance(bill: {
  totalValue: Prisma.Decimal.Value;
  paidValue: Prisma.Decimal.Value;
  debitedValue?: Prisma.Decimal.Value | null;
  tdsAmount?: Prisma.Decimal.Value | null;
}): Prisma.Decimal {
  return invoiceOpenBalance({ totalValue: bill.totalValue, paidValue: bill.paidValue, creditedValue: supplierBillCredits(bill) });
}

/** What settles a supplier bill besides payments: supplier returns set against it, and the TDS it deducted. */
export function supplierBillCredits(bill: { debitedValue?: Prisma.Decimal.Value | null; tdsAmount?: Prisma.Decimal.Value | null }): Prisma.Decimal {
  return new Prisma.Decimal(bill.debitedValue ?? 0).add(bill.tdsAmount ?? 0);
}
