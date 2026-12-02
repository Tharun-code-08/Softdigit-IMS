import { InvoiceStatus, Prisma, RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

const d = (value: number) => new Prisma.Decimal(value);
const product = { productCode: 'PRD-001', description: 'Steel bolt' };

describe('sold items for the Stock page download', () => {
  const prisma = { invoiceHeader: { findMany: jest.fn() } };
  const subscription = { assertFeature: jest.fn() };
  const service = new ReportsService(prisma as any, subscription as any, {} as any);
  const user = { companyId: 'tenant', role: RoleName.OWNER, shopId: null, tenantShopIds: [] } as any;
  beforeEach(() => jest.clearAllMocks());

  it('lists issued invoices in the range, leaving out drafts and voided ones', async () => {
    prisma.invoiceHeader.findMany.mockResolvedValue([]);
    await service.soldItems(user, '2026-11-01T00:00:00.000Z', '2026-11-30T23:59:59.999Z');
    const where = prisma.invoiceHeader.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ notIn: [InvoiceStatus.DRAFT, InvoiceStatus.VOID] });
    expect(where.invoiceDate).toEqual({ gte: new Date('2026-11-01T00:00:00.000Z'), lte: new Date('2026-11-30T23:59:59.999Z') });
    expect(subscription.assertFeature).toHaveBeenCalledWith('tenant', 'reports');
  });

  it('gives one row per line, from the invoice or, when it has none, its sales order', async () => {
    const head = { invoiceDate: new Date('2026-11-10'), status: InvoiceStatus.PAID, customer: { customerName: 'Acme' } };
    prisma.invoiceHeader.findMany.mockResolvedValue([
      {
        ...head,
        invoiceNumber: 'INV-1',
        items: [{ description: 'Bolt', quantity: d(2), uom: 'pcs', unitPrice: d(50), discountAmount: d(0), taxableValue: d(100), cgstAmount: d(9), sgstAmount: d(9), igstAmount: d(0), cessAmount: d(0), lineValue: d(118), product }],
        salesOrder: null,
      },
      {
        ...head,
        invoiceNumber: 'INV-2',
        items: [],
        salesOrder: { items: [{ quantity: d(1), uom: 'pcs', unitPrice: d(118), discountAmount: d(0), taxAmount: d(18), lineValue: d(118), product }] },
      },
    ]);
    const rows = await service.soldItems(user);
    expect(rows).toEqual([
      expect.objectContaining({ invoice_number: 'INV-1', customer: 'Acme', product_code: 'PRD-001', item: 'Steel bolt', quantity: 2, taxable_value: 100, tax: 18, line_total: 118 }),
      expect.objectContaining({ invoice_number: 'INV-2', quantity: 1, unit_price: 118, taxable_value: 100, tax: 18, line_total: 118 }),
    ]);
  });
});
