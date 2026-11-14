import type { Prisma } from '@prisma/client';
import type { OutboxService } from '../../common/event-platform/outbox.service';

export type SettledInvoice = {
  id: string;
  invoiceNumber: string;
  customerId: string;
  shopId: string;
  totalValue: Prisma.Decimal.Value;
  paidValue: Prisma.Decimal.Value;
};

/**
 * Announce that an invoice is fully settled (`invoice.paid`, registered in
 * event-ownership.ts). The customer-dispatch consumer uses it to stop dunning
 * on payment. Emitted inside the settling transaction, so it is published
 * only if the payment or credit commits.
 */
export async function emitInvoicePaid(
  outbox: Pick<OutboxService, 'emit'>,
  tx: Prisma.TransactionClient,
  invoice: SettledInvoice,
): Promise<void> {
  const shop = await tx.shop.findUnique({ where: { id: invoice.shopId }, select: { companyId: true } });
  if (!shop?.companyId) return;
  await outbox.emit(tx, {
    eventType: 'invoice.paid',
    eventVersion: 1,
    aggregateType: 'invoice',
    aggregateId: invoice.id,
    companyId: shop.companyId,
    payload: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerId: invoice.customerId,
      paidValue: Number(invoice.paidValue),
      totalValue: Number(invoice.totalValue),
    },
  });
}
