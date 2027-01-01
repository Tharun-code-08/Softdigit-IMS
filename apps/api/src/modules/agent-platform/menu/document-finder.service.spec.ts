import { DocumentFinderService, documentCaption, rowDescription, type FoundDocument } from './document-finder.service';
import { numberEndings } from './document-request';

const user = { id: 'u1', role: 'OWNER', companyId: 'c1', shopId: 's1', tenantShopIds: ['s1', 's2'], permissions: [] } as never;
const noShops = { id: 'u2', role: 'SHOP_USER', companyId: 'c1', shopId: null, permissions: [] } as never;

const invoice = (over: Record<string, unknown> = {}) => ({
  id: 'i1', invoiceNumber: 'INV-00042', totalValue: 1000, paidValue: 400, creditedValue: 100, invoiceDate: new Date('2026-12-10T00:00:00Z'), dueDate: null, status: 'ISSUED', customer: { customerName: 'Kumar Stores' }, ...over,
});

function build(rows: unknown[] = [invoice()], extra: Record<string, unknown> = {}) {
  const model = () => ({ findMany: jest.fn().mockResolvedValue(rows), count: jest.fn().mockResolvedValue(rows.length), findFirst: jest.fn().mockResolvedValue({ id: 'x' }) });
  const prisma = {
    invoiceHeader: { ...model(), aggregate: jest.fn().mockResolvedValue({ _sum: { totalValue: 3000, paidValue: 1000, creditedValue: 200 } }) },
    purchaseOrderHeader: model(),
    goodsReceiptHeader: model(),
    supplierBillHeader: model(),
    salesOrderHeader: model(),
    paymentReceipt: model(),
    ...extra,
  };
  return { service: new DocumentFinderService(prisma as never), prisma };
}

describe('DocumentFinderService.find', () => {
  it('lists the newest first, only in the shops the person may use', async () => {
    const { service, prisma } = build();
    const out = await service.find(user, { kind: 'invoice', latest: false, outstanding: false });
    const call = prisma.invoiceHeader.findMany.mock.calls[0][0];
    expect(call.where.shopId).toEqual({ in: ['s1', 's2'] });
    expect(call.orderBy).toEqual({ createdAt: 'desc' });
    expect(call.take).toBe(10);
    expect(out.items).toEqual([expect.objectContaining({ kind: 'invoice', id: 'i1', number: 'INV-00042', party: 'Kumar Stores', total: 1000, due: 500 })]);
  });

  it('finds nothing, and asks nothing of the database, for a person with no shop', async () => {
    const { service, prisma } = build();
    await expect(service.find(noShops, { kind: 'invoice', latest: false, outstanding: false })).resolves.toEqual({ items: [], total: 0 });
    expect(prisma.invoiceHeader.findMany).not.toHaveBeenCalled();
  });

  it('outstanding: issued or part-paid only, oldest due first, with what is owed on all of them', async () => {
    const { service, prisma } = build();
    const out = await service.find(user, { kind: 'invoice', latest: false, outstanding: true });
    const call = prisma.invoiceHeader.findMany.mock.calls[0][0];
    expect(call.where.status).toEqual({ in: ['ISSUED', 'PARTIALLY_PAID'] });
    expect(call.orderBy[0]).toEqual({ dueDate: { sort: 'asc', nulls: 'last' } });
    expect(out.dueTotal).toBe(1800);
  });

  it('by number: "42" is INV-00042, not INV-00142, and the right one comes alone', async () => {
    const { service, prisma } = build([invoice({ id: 'a', invoiceNumber: 'INV-00142' }), invoice({ id: 'b', invoiceNumber: 'INV-00042' }), invoice({ id: 'c', invoiceNumber: 'INV-00043' })]);
    const out = await service.find(user, { kind: 'invoice', number: '42', latest: false, outstanding: false });
    expect(out.items.map((d) => d.id)).toEqual(['b']);
    // The database is asked for zero-padded endings, so a short number still reaches the right row.
    const or = prisma.invoiceHeader.findMany.mock.calls[0][0].where.OR as Array<{ invoiceNumber: Record<string, string> }>;
    expect(or.some((c) => c.invoiceNumber.endsWith === '00042')).toBe(true);
    expect(prisma.invoiceHeader.findMany.mock.calls[0][0].take).toBe(100);
  });

  it('by number with nothing that really matches: nothing', async () => {
    const { service } = build([invoice({ invoiceNumber: 'INV-00043' })]);
    await expect(service.find(user, { kind: 'invoice', number: '42', latest: false, outstanding: false })).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('by party: part of the customer name, either case', async () => {
    const { service, prisma } = build();
    await service.find(user, { kind: 'invoice', party: 'kumar', latest: true, outstanding: false });
    expect(prisma.invoiceHeader.findMany.mock.calls[0][0].where.customer).toEqual({ customerName: { contains: 'kumar', mode: 'insensitive' } });
  });

  it('reads each kind from its own table, in the person’s shops', async () => {
    const { service, prisma } = build([{ id: 'x', poNumber: 'PO-1', supplier: 'Anand Foods', totalValue: 50, poDate: new Date(), status: 'CONFIRMED' }]);
    const po = await service.find(user, { kind: 'purchase-order', party: 'Anand', latest: true, outstanding: false });
    expect(po.items[0]).toMatchObject({ kind: 'purchase-order', number: 'PO-1', party: 'Anand Foods' });
    expect(prisma.purchaseOrderHeader.findMany.mock.calls[0][0].where).toMatchObject({ shopId: { in: ['s1', 's2'] }, supplier: { contains: 'Anand' } });
    for (const kind of ['goods-receipt', 'supplier-bill', 'sales-order', 'payment'] as const) {
      await service.find(user, { kind, latest: true, outstanding: false });
    }
    for (const model of ['goodsReceiptHeader', 'supplierBillHeader', 'salesOrderHeader', 'paymentReceipt'] as const) {
      expect(prisma[model].findMany.mock.calls[0][0].where.shopId).toEqual({ in: ['s1', 's2'] });
    }
  });
});

describe('a receipt that was reversed', () => {
  const receipt = (reversedAt: Date | null) => ({ id: 'r1', receiptNumber: 'RCPT-00012', amount: 1500, receiptDate: new Date('2026-12-10T00:00:00Z'), reversedAt });
  const found = async (reversedAt: Date | null) => (await build([receipt(reversedAt)]).service.find(user, { kind: 'payment', latest: true, outstanding: false })).items[0];

  it('says so in the list and under the PDF, and a standing one reads as before', async () => {
    const reversed = await found(new Date('2026-12-11T00:00:00Z'));
    expect(reversed.status).toBe('REVERSED');
    expect([documentCaption(reversed), rowDescription(reversed)]).toEqual(['Payment receipt RCPT-00012 · ₹1,500 · reversed', 'reversed · ₹1,500 · 10 Dec 2026']);
    const standing = await found(null);
    expect(standing.status).toBe('RECEIVED');
    expect([documentCaption(standing), rowDescription(standing)]).toEqual(['Payment receipt RCPT-00012 · ₹1,500', '₹1,500 · 10 Dec 2026']);
  });
});

describe('DocumentFinderService.byId', () => {
  it('returns the document only when it is in the person’s shops', async () => {
    const { service, prisma } = build();
    await expect(service.byId(user, 'invoice', 'i1')).resolves.toMatchObject({ id: 'i1', number: 'INV-00042' });
    expect(prisma.invoiceHeader.findMany.mock.calls[0][0].where).toMatchObject({ id: 'i1', shopId: { in: ['s1', 's2'] } });
    prisma.invoiceHeader.findMany.mockResolvedValueOnce([]);
    await expect(service.byId(user, 'invoice', 'other-company')).resolves.toBeNull();
    await expect(service.byId(noShops, 'invoice', 'i1')).resolves.toBeNull();
  });
});

describe('numberEndings and labels', () => {
  it('a figure with its zero-padded endings', () => {
    expect(numberEndings('42')).toEqual(['42', '042', '0042', '00042', '000042', '0000042', '00000042']);
    expect(numberEndings('INV-42')).toContain('INV-42');
    expect(numberEndings('INV-42')).toContain('00042');
  });

  const doc: FoundDocument = { kind: 'invoice', id: 'i1', number: 'INV-00042', party: 'Kumar Stores', total: 12400, due: 5000, date: new Date('2026-12-10T00:00:00Z'), status: 'ISSUED' };
  it('says what a document is, and what is due on an outstanding one', () => {
    expect(documentCaption(doc)).toBe('Invoice INV-00042 · Kumar Stores · ₹12,400');
    expect(rowDescription(doc)).toBe('Kumar Stores · ₹12,400 · 10 Dec 2026');
    expect(rowDescription(doc, true)).toBe('Kumar Stores · due ₹5,000 · 10 Dec 2026');
    expect(documentCaption({ ...doc, party: null, total: null })).toBe('Invoice INV-00042');
  });
});
