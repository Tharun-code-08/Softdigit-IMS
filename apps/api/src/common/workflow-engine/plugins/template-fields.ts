import type { PrismaService } from '@/prisma/prisma.service';
import type { TemplateFields, TemplateRoot } from './payload-template';

/** The run a webhook body is filled in for. */
export type TemplateRun = {
  readonly companyId: string;
  readonly invoiceId?: string;
  readonly customerId?: string;
  readonly correlationId?: string;
  readonly workflowKey?: string;
  readonly workflowVersion?: number;
  readonly nodeKey?: string;
};

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const amount = (d: { toString(): string } | null | undefined) => (d == null ? null : Number(d.toString()));

/**
 * The field values a body template uses (see TEMPLATE_FIELDS), read for this
 * run only: the invoice and customer are loaded only when the template names
 * them, and only within the run's company (its tenant context, and an explicit
 * company filter as well).
 */
export async function loadTemplateFields(
  db: Pick<PrismaService, 'invoiceHeader' | 'customer'>,
  run: TemplateRun,
  roots: ReadonlySet<TemplateRoot>,
): Promise<TemplateFields> {
  const fields: TemplateFields = {
    'workflow.key': run.workflowKey ?? null,
    'workflow.version': run.workflowVersion ?? null,
    'workflow.node': run.nodeKey ?? null,
    correlationId: run.correlationId ?? null,
  };
  let customerId = run.customerId;
  if (roots.has('invoice') && run.invoiceId) {
    const invoice = await db.invoiceHeader.findFirst({
      where: { id: run.invoiceId, shop: { companyId: run.companyId } },
      select: {
        invoiceNumber: true,
        invoiceDate: true,
        dueDate: true,
        currency: true,
        status: true,
        totalValue: true,
        taxAmount: true,
        discountAmount: true,
        paidValue: true,
        creditedValue: true,
        customerId: true,
      },
    });
    if (invoice) {
      const total = amount(invoice.totalValue) ?? 0;
      const paid = amount(invoice.paidValue) ?? 0;
      const credited = amount(invoice.creditedValue) ?? 0;
      Object.assign(fields, {
        'invoice.number': invoice.invoiceNumber,
        'invoice.date': day(invoice.invoiceDate),
        'invoice.dueDate': day(invoice.dueDate),
        'invoice.currency': invoice.currency,
        'invoice.status': invoice.status,
        'invoice.total': total,
        'invoice.tax': amount(invoice.taxAmount),
        'invoice.discount': amount(invoice.discountAmount),
        'invoice.paid': paid,
        'invoice.credited': credited,
        'invoice.balance': Math.round((total - paid - credited) * 100) / 100,
      } satisfies TemplateFields);
      customerId ??= invoice.customerId;
    }
  }
  if (roots.has('customer') && customerId) {
    const customer = await db.customer.findFirst({
      where: { id: customerId, shop: { companyId: run.companyId } },
      select: { customerCode: true, customerName: true, email: true, phone: true, taxId: true, pan: true, city: true, state: true, postalCode: true, country: true },
    });
    if (customer) {
      Object.assign(fields, {
        'customer.code': customer.customerCode,
        'customer.name': customer.customerName,
        'customer.email': customer.email,
        'customer.phone': customer.phone,
        'customer.taxId': customer.taxId,
        'customer.pan': customer.pan,
        'customer.city': customer.city,
        'customer.state': customer.state,
        'customer.postalCode': customer.postalCode,
        'customer.country': customer.country,
      } satisfies TemplateFields);
    }
  }
  return fields;
}
