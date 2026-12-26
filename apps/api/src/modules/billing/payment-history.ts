import { Prisma } from '@prisma/client';

export type PaymentHistoryEntry = { status: string; at: string; source: string };

export function historyEntry(status: string, source: string, at: Date = new Date()): PaymentHistoryEntry {
  return { status, at: at.toISOString(), source };
}

/** A line of the history about a refund. Those of before can be without the amount and the id. */
export type RefundLine = { status: string; source: string; reference?: string; amountPaise?: number };

const REFUND_STATUSES = ['refunded', 'partially_refunded', 'refund_removed'];

/**
 * What is refunded in all once the refund `reference` has another amount. The history is added up again: the last line of
 * each refund counts, and only the sum ends at what was paid. With lines without an amount, the difference is taken.
 */
export function correctedRefundSum(payment: { amountPaise: number; refundedPaise: number; statusHistory: unknown }, reference: string, recordedPaise: number, amountPaise: number): number {
  const lines = (payment.statusHistory as RefundLine[]).filter((line) => REFUND_STATUSES.includes(line.status));
  const amounts = new Map(lines.map((line, i) => [line.reference ?? `line ${i}`, line.amountPaise]));
  amounts.set(reference, amountPaise);
  const sum = lines.some((line) => line.amountPaise === undefined)
    ? payment.refundedPaise - recordedPaise + amountPaise
    : [...amounts.values()].reduce<number>((all, amount) => all + (amount ?? 0), 0);
  return Math.max(0, Math.min(payment.amountPaise, sum));
}

type Executor = { $executeRaw: (query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) => Promise<number> };

/**
 * Adds a line to a payment's status history in one statement, so two events landing together (the browser's callback
 * and the webhook) both stay in the record. A line with the same status and source is not added twice.
 */
export async function appendPaymentStatus(db: Executor, orderId: string, status: string, source: string): Promise<void> {
  const entry = JSON.stringify(historyEntry(status, source));
  await db.$executeRaw(Prisma.sql`
    UPDATE subscription_payments
       SET status_history = status_history || ${entry}::jsonb
     WHERE razorpay_order_id = ${orderId}
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(status_history) e
          WHERE e->>'status' = ${status} AND e->>'source' = ${source})`);
}
