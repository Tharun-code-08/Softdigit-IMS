import { ModeOfPaymentType, PaymentEntryStatus, PaymentEntryType, Prisma } from '@prisma/client';
import { roundMoney } from '../../common/utils/money';
import type { PrismaService } from '../../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

/** A payment's method as totals are keyed: upper case, OTHER when empty. */
export const methodKey = (method: string | null | undefined) => (method ?? '').trim().toUpperCase() || 'OTHER';

/** The methods that are cash: CASH, and the company's cash-type modes of payment (the method names once the books are active). */
export async function cashMethods(db: Db, companyId: string): Promise<Set<string>> {
  const modes = await db.modeOfPayment.findMany({ where: { companyId, type: ModeOfPaymentType.CASH }, select: { name: true } });
  return new Set(['CASH', ...modes.map((mode) => methodKey(mode.name))]);
}

export type Takings = { byMethod: Record<string, number>; cash: Prisma.Decimal; total: Prisma.Decimal };

/** Payments totalled by method, with the cash among them. */
export function tally(payments: { method: string | null; amount: Prisma.Decimal | number | string }[], cash: Set<string>): Takings {
  const byMethod = new Map<string, Prisma.Decimal>();
  let cashTotal = new Prisma.Decimal(0);
  let total = new Prisma.Decimal(0);
  for (const payment of payments) {
    const method = methodKey(payment.method);
    const amount = new Prisma.Decimal(payment.amount);
    byMethod.set(method, (byMethod.get(method) ?? new Prisma.Decimal(0)).add(amount));
    total = total.add(amount);
    if (cash.has(method)) cashTotal = cashTotal.add(amount);
  }
  return {
    byMethod: Object.fromEntries([...byMethod].map(([method, amount]) => [method, roundMoney(amount).toNumber()])),
    cash: roundMoney(cashTotal),
    total: roundMoney(total),
  };
}

/**
 * Money taken at a shop on the days from `from` up to (not including) `to`: payment receipts, and payment
 * entries received at the shop (whose allocation receipts are not counted again).
 */
export async function shopTakings(db: Db, companyId: string, shopId: string, from: Date, to: Date): Promise<Takings> {
  const receipts = await db.paymentReceipt.findMany({ where: { shopId, receiptDate: { gte: from, lt: to }, paymentEntryId: null }, select: { method: true, amount: true } });
  const entries = await db.paymentEntry.findMany({
    where: { shopId, paymentType: PaymentEntryType.RECEIVE, status: PaymentEntryStatus.SUBMITTED, postingDate: { gte: from, lt: to } },
    select: { method: true, amount: true },
  });
  return tally([...receipts, ...entries], await cashMethods(db, companyId));
}
