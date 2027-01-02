import type { RequestUser } from '@/common/types/request-user';
import { DocumentFinderService } from '../../../menu/document-finder.service';
import { partiesOver, finderOver } from '../finders.testing';
import { RecordFinderService } from './record-finder.service';

const person = (shops: string[]) => ({ id: 'u1', companyId: 'c1', role: 'OWNER', shopId: shops[0] ?? null, accessibleShopIds: shops, tenantShopIds: ['main', 'town'], permissions: [] }) as unknown as RequestUser;
const both = person(['main', 'town']);
const day = new Date('2026-12-10T00:00:00.000Z');

const order = (id: string, poNumber: string, over: Record<string, unknown> = {}) => ({ id, poNumber, supplier: 'Acme Foods', totalValue: 10, poDate: day, status: 'CONFIRMED', shop: { shopName: 'Main' }, ...over });
const issue = (id: string, giNumber: string, shopName = 'Main') => ({ id, giNumber, giDate: day, shop: { shopName } });

function setup(rows: { orders?: unknown[]; issues?: unknown[]; transfers?: unknown[]; counts?: unknown[] } = {}) {
  const table = (found: unknown[] = []) => ({ findMany: jest.fn().mockResolvedValue(found), count: jest.fn().mockResolvedValue(found.length) });
  const prisma = {
    purchaseOrderHeader: table(rows.orders),
    goodsIssueHeader: table(rows.issues),
    stockTransferHeader: table(rows.transfers),
    stockCountSession: table(rows.counts),
    shop: table([{ id: 'main', shopName: 'Main' }]),
  };
  const customers = { list: async () => ({ data: [{ id: 'c1', customerName: 'Kumar Traders', customerCode: 'CUS-1', shopId: 'main' }] }) };
  const suppliers = { list: async () => ({ data: [{ id: 's1', supplierName: 'Acme Foods', supplierCode: 'SUP-1' }] }) };
  const products = { list: async () => ({ data: [{ id: 'p1', description: 'Blue Pen', productCode: 'PEN-01', isActive: false }] }) };
  const service = new RecordFinderService(prisma as never, new DocumentFinderService(prisma as never), partiesOver({ customers, suppliers }), finderOver(products));
  return { service, prisma };
}

describe('RecordFinderService: a document by its number', () => {
  it('finds it however the number is said', async () => {
    const { service } = setup({ orders: [order('a', 'PO-00112'), order('b', 'PO-00012')] });
    for (const said of ['PO-00012', 'PO 12', '12', 'purchase order 12', 'Purchase order no. PO-12']) expect([said, await service.find(both, 'purchase-order', said)]).toEqual([said, { id: 'b' }]);
  });

  it('finds the kinds that have no PDF the same way', async () => {
    const { service, prisma } = setup({ issues: [issue('a', 'GI-00112'), issue('b', 'GI-00012')] });
    expect(await service.find(both, 'goods-issue', 'GI 12')).toEqual({ id: 'b' });
    const { where, take } = prisma.goodsIssueHeader.findMany.mock.calls[0][0];
    expect(where.shopId).toEqual({ in: ['main', 'town'] });
    expect((where.OR as Array<{ giNumber: { endsWith?: string } }>).some(({ giNumber }) => giNumber.endsWith === '00012')).toBe(true);
    expect(take).toBe(100);
  });

  it('never opens one that only holds the figure, and asks instead', async () => {
    const orders = setup({ orders: [order('a', 'PO-00112')] });
    expect(await orders.service.find(both, 'purchase-order', '12')).toEqual({ clarify: expect.stringMatching(/No purchase order has the number "12".*PO-00112 of Acme Foods \(Main, 2026-12-10\)/) });
    expect(await setup({ orders: [order('a', 'PO-00013')] }).service.find(both, 'purchase-order', '12')).toBeNull();
  });

  it('asks which when two shops gave the same number, naming the shops', async () => {
    const two = setup({ orders: [order('a', 'PO-00012'), order('b', 'PO-00012', { supplier: 'Zenith', shop: { shopName: 'Town' } })] });
    expect(await two.service.find(both, 'purchase-order', 'PO-12')).toEqual({ clarify: expect.stringMatching(/^2 purchase orders have that number: PO-00012 of Acme Foods \(Main, 2026-12-10\) or PO-00012 of Zenith \(Town, 2026-12-10\)\./) });
    const many = setup({ issues: Array.from({ length: 8 }, (_, i) => issue(`g${i}`, 'GI-1', `Shop ${i}`)) });
    expect(await many.service.find(both, 'goods-issue', 'GI-1')).toEqual({ clarify: expect.stringContaining('and 3 more') });
  });

  it('looks for a transfer at both of its ends, and for a count by its session', async () => {
    const { service, prisma } = setup({
      transfers: [{ id: 't1', transferNumber: 'ST-00003', transferDate: day, fromShop: { shopName: 'Main' }, toShop: { shopName: 'Town' } }],
      counts: [{ id: 'n1', sessionNumber: 'STC-00004', createdAt: day, shopId: 'main' }],
    });
    expect(await service.find(person(['town']), 'stock-transfer', 'ST 3')).toEqual({ id: 't1' });
    expect(prisma.stockTransferHeader.findMany.mock.calls[0][0].where.AND[0]).toEqual({ OR: [{ fromShopId: { in: ['town'] } }, { toShopId: { in: ['town'] } }] });
    expect(await service.find(both, 'stock-count', 'stock count 4')).toEqual({ id: 'n1' });
  });

  it('asks nothing of the database for somebody without a shop', async () => {
    const { service, prisma } = setup({ orders: [order('a', 'PO-12')], issues: [issue('a', 'GI-12')] });
    for (const kind of ['purchase-order', 'goods-issue', 'customer'] as const) expect(await service.find(person([]), kind, '12')).toBeNull();
    expect(prisma.purchaseOrderHeader.findMany).not.toHaveBeenCalled();
    expect(prisma.goodsIssueHeader.findMany).not.toHaveBeenCalled();
  });
});

describe('RecordFinderService: people and products by name', () => {
  it('finds them as the rest of the assistant does, a switched-off product too', async () => {
    const { service } = setup();
    expect(await service.find(both, 'customer', 'kumar traders')).toEqual({ id: 'c1' });
    expect(await service.find(both, 'supplier', 'SUP-1')).toEqual({ id: 's1' });
    expect(await service.find(both, 'product', 'blue pen')).toEqual({ id: 'p1' });
  });

  it('says when nobody has that name', async () => {
    const { service } = setup();
    expect(await service.find(both, 'customer', 'Nobody Anywhere')).toEqual({ clarify: expect.stringContaining('Nobody Anywhere') });
    expect(await service.find(both, 'supplier', 'Nobody Anywhere')).toBeNull();
  });
});
