import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ResolvedConfig } from '@/common/config/config-resolver.service';
import { MODULE_KEYS } from '@/common/config/module-registry';
import type { RequestUser } from '@/common/types/request-user';
import type { RecordKind } from '../../../assistant/page-context';
import { RecordSourcesService, type RecordReading } from './record-sources.service';
import { NOT_SHOWN } from './record-views';

const D = (value: number) => new Prisma.Decimal(value);
const day = new Date('2026-12-01T00:00:00.000Z');
const reader = { id: 'u1', companyId: 'c1', role: 'OWNER', shopId: 'main', accessibleShopIds: ['main', 'town'], permissions: [] } as unknown as RequestUser;

const config = (hidden: Partial<Record<string, string[]>> = {}, customFields: Record<string, unknown[]> = {}) =>
  ({ modules: Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: true, config: { mandatoryFields: [], hiddenFields: hidden[key] ?? [] } }])), customFields }) as unknown as ResolvedConfig;
const reading = (over: Partial<RecordReading> & { closed?: RecordKind[] } = {}): RecordReading => ({ config: config(), readerOf: (kind) => (over.closed?.includes(kind) ? null : reader), seesPayments: true, ...over });

/** The services of the pages, each with the one record a test is about. `records` are named as the service's place in the constructor. */
function setup(records: Record<string, unknown> = {}, over: { open?: unknown[]; order?: Record<string, unknown>; asked?: unknown } = {}) {
  const prisma = {
    shop: { findUnique: jest.fn().mockResolvedValue({ shopName: 'Main', companyId: 'c1' }), findMany: jest.fn().mockResolvedValue([{ id: 'main', shopName: 'Main' }]) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'p1', productCode: 'PEN-01', description: 'Blue Pen', uom: 'PCS' }]) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ accountingCurrency: 'INR', timeZone: 'Asia/Kolkata' }) },
    purchaseOrderHeader: { findUniqueOrThrow: jest.fn().mockResolvedValue({ fxRateUsed: null, goodsReceipts: [], supplierBills: [], ...over.order }) },
    paymentRequest: { findFirst: jest.fn().mockResolvedValue(over.asked ?? null) },
    $queryRaw: jest.fn().mockResolvedValue(over.open ?? []),
  };
  const names = ['invoices', 'salesOrders', 'purchaseOrders', 'goodsReceipts', 'supplierBills', 'stocktakes', 'quotations', 'deliveryNotes', 'goodsIssues', 'stockTransfers', 'customers', 'suppliers', 'products'];
  const services = Object.fromEntries(names.map((name) => [name, { get: jest.fn().mockResolvedValue(records[name]), detail: jest.fn().mockResolvedValue(records[name]) }]));
  const service = new RecordSourcesService(prisma as never, ...(names.map((name) => services[name]) as unknown as [never, never, never, never, never, never, never, never, never, never, never, never, never]));
  return { service, prisma, services };
}

const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'i1', invoiceNumber: 'INV-1', kind: 'INVOICE', status: 'ISSUED', invoiceDate: day, dueDate: day, customerId: 'c1', customer: { customerName: 'Kumar Traders' }, walkInName: null, shopId: 'main', currency: 'USD', fxRateUsed: null,
  discountAmount: D(0), taxAmount: D(0), totalValue: D(100), paidValue: D(0), creditedValue: D(0), payments: [], salesOrder: null, debitNotes: [], againstInvoice: null, remarks: 'Handle with care', customFields: { route: 'North', margin: '12' },
  items: [{ productId: 'p1', description: 'Blue Pen', quantity: D(1), uom: 'PCS', unitPrice: D(100), gstRate: D(0), lineValue: D(100) }], ...over,
});

describe('RecordSourcesService', () => {
  it('reads as the person, and gives the record first among those the answer may name', async () => {
    const h = setup({ invoices: invoice() });
    const { view, records } = await h.service.open(reader, 'invoice', 'i1', reading());
    expect(h.services.invoices.get).toHaveBeenCalledWith(reader, 'i1');
    expect(view).toMatchObject({ number: 'INV-1', shop: 'Main', stillOwed: '100.00', overdue: true, lines: [{ name: 'Blue Pen', code: 'PEN-01' }] });
    expect(records).toEqual([{ kind: 'invoice', id: 'i1', number: 'INV-1' }, { kind: 'customer', id: 'c1', number: 'Kumar Traders' }]);
  });

  it('says a foreign currency only for a bill that has a rate of its own', async () => {
    expect((await setup({ invoices: invoice() }).service.open(reader, 'invoice', 'i1', reading())).view.currency).toBe('INR');
    expect((await setup({ invoices: invoice({ fxRateUsed: D(84) }) }).service.open(reader, 'invoice', 'i1', reading())).view.currency).toBe('USD');
  });

  it('leaves out what the company hides, and shows its own fields by their labels to the roles that may see them', async () => {
    const field = (fieldKey: string, label: string, readRoles: string[] = []) => ({ fieldKey, label, fieldType: 'text', required: false, searchable: false, readRoles, writeRoles: [], sortOrder: 0 });
    const rules = config({ invoices: ['dueDate', 'remarks'] }, { invoices: [field('route', 'Route'), field('margin', 'Margin', ['ADMIN'])] });
    const { view } = await setup({ invoices: invoice() }).service.open(reader, 'invoice', 'i1', reading({ config: rules }));
    expect(view.ownFields).toEqual({ Route: 'North' });
    expect(JSON.stringify(view)).not.toMatch(/Handle with care|dueDate|overdue|Margin/);
  });

  it('gives the receipts and bills of an order from the shops of the person only', async () => {
    const order = { id: 'po1', poNumber: 'PO-1', poDate: '2026-12-01T00:00:00.000Z', status: 'CONFIRMED', supplierId: null, supplier: 'Acme', oneTimeSupplierName: null, shopId: 'main', currency: 'INR', totalValue: 10, remarks: null, customFields: null, receiptProgress: [], items: [] };
    const h = setup({ purchaseOrders: order }, { order: { goodsReceipts: [{ id: 'g1', grNumber: 'GR-1', grDate: day, status: 'POSTED' }] } });
    const { view, records } = await h.service.open(reader, 'purchase-order', 'po1', reading({ closed: ['supplier-bill'] }));
    expect(view).toMatchObject({ receipts: 'GR-1 (2026-12-01, Posted to stock)', bills: NOT_SHOWN });
    expect(records.map(({ id }) => id)).toEqual(['po1', 'g1']);
    const { select } = h.prisma.purchaseOrderHeader.findUniqueOrThrow.mock.calls[0][0];
    for (const papers of [select.goodsReceipts, select.supplierBills]) expect(papers.where.shopId).toEqual({ in: ['main', 'town'] });
  });

  it('keeps a count blind for the person who counts', async () => {
    const item = { product: { productCode: 'PEN-01', description: 'Blue Pen', uom: 'PCS', isSerialised: true }, countedQty: D(4), expectedQty: D(777), countedAt: day, recountRequired: false, approvalReason: null, varianceReason: null };
    const count = { id: 'n1', sessionNumber: 'STC-1', status: 'COUNTING', shopId: 'main', approvalAssigneeId: 'boss', name: null, createdAt: day, scheduledDate: null, remarks: null, items: [item], history: [{ expectedQty: D(777) }] };
    const h = setup({ stocktakes: count });
    for (const id of ['u1', 'boss']) {
      const { view } = await h.service.open({ ...reader, id }, 'stock-count', 'n1', reading());
      expect(view).toMatchObject({ lines: [{ code: 'PEN-01', counted: 4 }] });
      expect(JSON.stringify(view)).not.toContain('777');
    }
  });

  it('reads what a customer owes only for who may see these bills', async () => {
    const customer = { id: 'c1', customerName: 'Kumar Traders', customerCode: 'CUS-1', shopId: 'main', creditLimit: null, isActive: true, customFields: null };
    const open = [{ id: 'i1', number: 'INV-1', kind: 'INVOICE', party_id: 'c1', document_date: day, due_date: null, total: D(50), open: D(50) }];
    const may = setup({ customers: customer }, { open });
    expect((await may.service.open(reader, 'customer', 'c1', reading())).view.owesUs).toMatchObject({ total: '50.00', openBills: 1 });
    const mayNot = setup({ customers: customer }, { open });
    const { view, records } = await mayNot.service.open(reader, 'customer', 'c1', reading({ closed: ['invoice'] }));
    expect(view.owesUs).toBe(NOT_SHOWN);
    expect(records).toEqual([{ kind: 'customer', id: 'c1', number: 'Kumar Traders', code: 'CUS-1' }]);
    expect(mayNot.prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('says when somebody was last asked to pay, only to who may see the requests', async () => {
    const customer = { id: 'c1', customerName: 'Kumar Traders', customerCode: 'CUS-1', shopId: 'main', creditLimit: null, isActive: true, customFields: null };
    const asked = { sentAt: new Date('2026-12-11T20:00:00Z'), amount: D(500), invoice: { invoiceNumber: 'INV-1' } };
    const h = setup({ invoices: invoice(), customers: customer }, { asked });
    const seesRequests = reading({ seesRequests: true });
    // 20:00 UTC is the next day in India.
    const said = '2026-12-12 by email, for 500.00 on INV-1';
    expect((await h.service.open(reader, 'invoice', 'i1', seesRequests)).view.lastAskedToPay).toBe(said);
    expect((await h.service.open(reader, 'customer', 'c1', seesRequests)).view.lastAskedToPay).toBe(said);
    expect(h.prisma.paymentRequest.findFirst.mock.calls.map(([{ where }]) => where)).toEqual([{ invoiceId: 'i1' }, { invoice: { customerId: 'c1', shopId: { in: ['main', 'town'] } } }]);
    expect((await setup({ invoices: invoice() }).service.open(reader, 'invoice', 'i1', seesRequests)).view.lastAskedToPay).toContain('no payment request was sent');

    const mayNot = setup({ invoices: invoice() }, { asked });
    expect((await mayNot.service.open(reader, 'invoice', 'i1', reading())).view).not.toHaveProperty('lastAskedToPay');
    expect(mayNot.prisma.paymentRequest.findFirst).not.toHaveBeenCalled();
  });

  it('takes a deleted supplier for one that is not there', async () => {
    const supplier = { id: 's1', supplierName: 'Acme', supplierCode: 'SUP-1', isActive: false, customFields: null, deletedAt: day };
    await expect(setup({ suppliers: supplier }).service.open(reader, 'supplier', 's1', reading())).rejects.toBeInstanceOf(NotFoundException);
    expect((await setup({ suppliers: { ...supplier, deletedAt: null } }).service.open(reader, 'supplier', 's1', reading())).view).toMatchObject({ name: 'Acme', state: 'Switched off' });
  });

  it('gives the stock of a product in the shops of the person only', async () => {
    const product = { id: 'p1', description: 'Blue Pen', productCode: 'PEN-01', isActive: true, isTemplate: false, category: 'Stationery', uom: 'PCS', sellingPrice: 15, purchasePrice: 9, mrp: null, effectiveGstRate: '18', customFields: null, totalStock: 26, stockByShop: { main: 26 }, plants: [{ shopId: 'main', minStockLevel: 5 }, { shopId: 'elsewhere', minStockLevel: 1 }] };
    const h = setup({ products: product });
    const { view } = await h.service.open(reader, 'product', 'p1', reading());
    expect(view.stockByShop).toEqual([{ shop: 'Main', stock: 26, minimum: 5 }]);
    expect(h.prisma.shop.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['main'] } });
  });
});
