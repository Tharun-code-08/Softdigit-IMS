import type { Prisma } from '@prisma/client';
import type { OutboxService } from '../../common/event-platform/outbox.service';

export const QUOTATION_STATUS_EVENT = 'sales-quotation.status-changed';

type Told = { id: string; crmDealId: string | null; quoteNumber: string; status: string; totalValue: Prisma.Decimal | null; refusedAt: Date | null; shopId: string };

/** Says where a quotation of a CRM deal stands. One without a deal says nothing. */
export async function tellDeal(outbox: OutboxService | undefined, tx: Prisma.TransactionClient, row: Told): Promise<void> {
  if (!outbox || !row.crmDealId) return;
  const shop = await tx.shop.findUnique({ where: { id: row.shopId }, select: { companyId: true } });
  if (!shop?.companyId) return;
  await outbox.emit(tx, {
    eventType: QUOTATION_STATUS_EVENT,
    eventVersion: 1,
    aggregateType: 'sales_quotation',
    aggregateId: row.id,
    companyId: shop.companyId,
    payload: { dealId: row.crmDealId, quotationId: row.id, number: row.quoteNumber, status: row.refusedAt ? 'REFUSED' : row.status, total: row.totalValue?.toString() ?? '0' },
  });
}

/** Writes a new status, and for a deal's quotation says so in the same transaction. */
export async function withDealNews<T extends Told>(
  prisma: Prisma.TransactionClient & { $transaction: <R>(fn: (tx: Prisma.TransactionClient) => Promise<R>) => Promise<R> },
  outbox: OutboxService | undefined,
  dealId: string | null | undefined,
  write: (db: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!dealId || !outbox) return write(prisma);
  return prisma.$transaction(async (tx) => {
    const row = await write(tx);
    await tellDeal(outbox, tx, row);
    return row;
  });
}
