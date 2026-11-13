import type { PrismaService } from '@/prisma/prisma.service';
import { loadTemplateFields } from './template-fields';

const decimal = (n: number) => ({ toString: () => String(n) });

function db(invoice: Record<string, unknown> | null, customer: Record<string, unknown> | null) {
  return {
    invoiceHeader: { findFirst: jest.fn(async () => invoice) },
    customer: { findFirst: jest.fn(async () => customer) },
  };
}

describe('loadTemplateFields', () => {
  const run = { companyId: 'co-1', invoiceId: 'inv-1', correlationId: 'c-1', workflowKey: 'invoice-dunning', workflowVersion: 3, nodeKey: 'tell-erp' };
  const invoice = {
    invoiceNumber: 'INV-7',
    invoiceDate: new Date('2026-11-01T10:00:00Z'),
    dueDate: new Date('2026-11-15T00:00:00Z'),
    currency: 'INR',
    status: 'ISSUED',
    totalValue: decimal(1180),
    taxAmount: decimal(180),
    discountAmount: decimal(0),
    paidValue: decimal(500.25),
    creditedValue: decimal(100),
    customerId: 'cust-1',
  };

  it('reads the invoice and its customer within the company, and works out the balance', async () => {
    const source = db(invoice, { customerCode: 'C-1', customerName: 'Acme', email: 'a@acme.example', phone: null, taxId: '29ABCDE1234F1Z5', pan: null, city: 'Bengaluru', state: 'KA', postalCode: '560001', country: 'IN' });
    const fields = await loadTemplateFields(source as unknown as PrismaService, run, new Set(['invoice', 'customer']));
    expect(fields).toMatchObject({
      'invoice.number': 'INV-7',
      'invoice.date': '2026-11-01',
      'invoice.dueDate': '2026-11-15',
      'invoice.total': 1180,
      'invoice.balance': 579.75,
      'customer.name': 'Acme',
      'customer.taxId': '29ABCDE1234F1Z5',
      'workflow.key': 'invoice-dunning',
      'workflow.version': 3,
      correlationId: 'c-1',
    });
    expect(source.invoiceHeader.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'inv-1', shop: { companyId: 'co-1' } } }));
    // The customer comes from the invoice when the run names none.
    expect(source.customer.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'cust-1', shop: { companyId: 'co-1' } } }));
  });

  it('reads only what the template uses', async () => {
    const source = db(invoice, null);
    const fields = await loadTemplateFields(source as unknown as PrismaService, run, new Set());
    expect(source.invoiceHeader.findFirst).not.toHaveBeenCalled();
    expect(source.customer.findFirst).not.toHaveBeenCalled();
    expect(fields).toEqual({ 'workflow.key': 'invoice-dunning', 'workflow.version': 3, 'workflow.node': 'tell-erp', correlationId: 'c-1' });
  });

  it('leaves fields empty for a record it cannot read in this company', async () => {
    const source = db(null, null);
    const fields = await loadTemplateFields(source as unknown as PrismaService, run, new Set(['invoice', 'customer']));
    expect(fields['invoice.number']).toBeUndefined();
    expect(fields['customer.name']).toBeUndefined();
  });
});
