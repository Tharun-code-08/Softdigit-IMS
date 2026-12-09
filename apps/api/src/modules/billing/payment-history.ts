import { Prisma } from '@prisma/client';

export type PaymentHistoryEntry = { status: string; at: string; source: string };

export function historyEntry(status: string, source: string, at: Date = new Date()): PaymentHistoryEntry {
  return { status, at: at.toISOString(), source };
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
