import type { Prisma } from '@prisma/client';
import type { OutboxService } from '../../common/event-platform/outbox.service';

export const QUOTATION_STATUS_EVENT = 'sales-quotation.status-changed';

type CrmLink = { crmDealId: string | null; crmLeadId: string | null };
type Told = CrmLink & { id: string; quoteNumber: string; status: string; totalValue: Prisma.Decimal | null; refusedAt: Date | null; shopId: string };

/** Says where a quotation of a CRM deal or lead stands. One from outside the CRM says nothing. */
export async function tellCrm(outbox: OutboxService | undefined, tx: Prisma.TransactionClient, row: Told, how: { deleted?: boolean } = {}): Promise<void> {
  if (!outbox || (!row.crmDealId && !row.crmLeadId)) return;
  const shop = await tx.shop.findUnique({ where: { id: row.shopId }, select: { companyId: true } });
  if (!shop?.companyId) return;
  await outbox.emit(tx, {
    eventType: QUOTATION_STATUS_EVENT,
    eventVersion: 1,
    aggregateType: 'sales_quotation',
    aggregateId: row.id,
    companyId: shop.companyId,
    payload: { dealId: row.crmDealId, leadId: row.crmLeadId, quotationId: row.id, number: row.quoteNumber, status: row.refusedAt ? 'REFUSED' : row.status, total: row.totalValue?.toString() ?? '0', ...(how.deleted ? { deleted: true } : {}) },
  });
}

/** Writes a new status, and for a quotation of the CRM says so in the same transaction. */
export async function withCrmNews<T extends Told>(
  prisma: Prisma.TransactionClient & { $transaction: <R>(fn: (tx: Prisma.TransactionClient) => Promise<R>) => Promise<R> },
  outbox: OutboxService | undefined,
  of: CrmLink,
  write: (db: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if ((!of.crmDealId && !of.crmLeadId) || !outbox) return write(prisma);
  return prisma.$transaction(async (tx) => {
    const row = await write(tx);
    await tellCrm(outbox, tx, row);
    return row;
  });
}
