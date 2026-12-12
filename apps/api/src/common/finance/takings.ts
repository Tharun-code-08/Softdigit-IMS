import { Prisma } from '@prisma/client';
import { roundMoney } from '../utils/money';

/** A payment's method as totals are keyed: upper case, OTHER when empty. */
export const methodKey = (method: string | null | undefined) => (method ?? '').trim().toUpperCase() || 'OTHER';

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
