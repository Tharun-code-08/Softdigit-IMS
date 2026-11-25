import type { Prisma } from '@prisma/client';
import type { DomainEventInput } from '../../common/event-platform/event-envelope';

type CreatedInvoice = {
  id: string;
  invoiceNumber: string;
  kind?: string | null;
  customerId: string;
  shopId: string;
  invoiceDate: Date;
  dueDate?: Date | null;
  totalValue: Prisma.Decimal | number | string;
  currency?: string | null;
  status: string;
};

/**
 * The invoice.created event for an invoice or debit note just issued (B6.2b follow-up): emitted in the creating
 * transaction, so webhooks hear of every invoice that commits, once. Opening-balance invoices and backup restores are
 * setup data and emit nothing.
 */
export function invoiceCreatedEvent(invoice: CreatedInvoice, companyId: string, source: 'INVOICE' | 'POS'): DomainEventInput {
  return {
    eventType: 'invoice.created',
    eventVersion: 1,
    aggregateType: 'invoice',
    aggregateId: invoice.id,
    companyId,
    payload: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      kind: invoice.kind ?? 'INVOICE',
      source,
      status: invoice.status,
      customerId: invoice.customerId,
      shopId: invoice.shopId,
      invoiceDate: invoice.invoiceDate.toISOString().slice(0, 10),
      ...(invoice.dueDate ? { dueDate: invoice.dueDate.toISOString().slice(0, 10) } : {}),
      totalValue: Number(invoice.totalValue),
      currency: invoice.currency ?? 'INR',
    },
  };
}
