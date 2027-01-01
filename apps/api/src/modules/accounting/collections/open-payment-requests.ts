import type { Prisma } from '@prisma/client';

/** An invoice that is void is not asked for any more: its open payment requests end with it. Answers how many there were. */
export async function cancelOpenPaymentRequests(tx: Pick<Prisma.TransactionClient, 'paymentRequest'>, invoiceId: string): Promise<number> {
  const { count } = await tx.paymentRequest.updateMany({ where: { invoiceId, status: 'OPEN' }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
  return count;
}
