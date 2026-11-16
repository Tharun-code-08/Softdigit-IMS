import { Prisma } from '@prisma/client';
import { groupProfit, lineCost, type ProfitLine } from './gross-profit';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const line = (over: Partial<ProfitLine>): ProfitLine => ({
  invoiceId: 'inv-1',
  invoiceNumber: 'INV-00001',
  invoiceDate: '2026-11-10',
  customerId: 'c-1',
  customerName: 'Kaveri Mills',
  shopId: 's-1',
  shopName: 'Main Shop',
  productId: 'p-1',
  item: 'P001 Steel bolts',
  qty: D(10),
  revenue: D(1000),
  cost: D(600),
  basis: 'SHIPPED',
  ...over,
});

describe('gross profit', () => {
  it('costs a line at what shipped for it, else at the average cost, else at nothing', () => {
    // 4 shipped for 240.50 in all: 6 invoiced cost 6 × 60.125.
    expect(lineCost({ qty: 6, productId: 'p', shipped: { qty: 4, value: '240.50' }, averageCost: 99 })).toEqual({ cost: D('360.75'), basis: 'SHIPPED' });
    // Nothing shipped yet: the current average cost, an estimate.
    expect(lineCost({ qty: 3, productId: 'p', shipped: { qty: 0, value: 0 }, averageCost: '45.3333' })).toEqual({ cost: D('136.00'), basis: 'AVERAGE' });
    expect(lineCost({ qty: 3, productId: 'p', averageCost: null })).toEqual({ cost: D('0.00'), basis: 'AVERAGE' });
    // A service line costs nothing.
    expect(lineCost({ qty: 1, productId: null, shipped: { qty: 1, value: 50 } })).toEqual({ cost: D(0), basis: 'NONE' });
  });

  it('groups by invoice in date order, with gross profit, margin and estimated revenue', () => {
    const lines = [
      line({ invoiceId: 'inv-2', invoiceNumber: 'INV-00002', invoiceDate: '2026-11-12', revenue: D(500), cost: D(400), basis: 'AVERAGE' }),
      line({}),
      line({ productId: null, item: 'Installation', revenue: D(300), cost: D(0), basis: 'NONE' }),
    ];
    const { rows, total } = groupProfit(lines, 'INVOICE');
    expect(rows.map((r) => [r.label, r.detail, r.revenue, r.cost, r.grossProfit, r.margin, r.estimatedRevenue, r.lines])).toEqual([
      ['INV-00001', '2026-11-10', '1300.00', '600.00', '700.00', '53.85', '0.00', 2],
      ['INV-00002', '2026-11-12', '500.00', '400.00', '100.00', '20.00', '500.00', 1],
    ]);
    expect(total).toEqual({ revenue: '1800.00', cost: '1000.00', grossProfit: '800.00', margin: '44.44', estimatedRevenue: '500.00', lines: 3 });
  });

  it('groups by product with the quantity sold, largest gross profit first, and loss-makers last', () => {
    const lines = [
      line({ productId: 'p-2', item: 'P002 Nuts', qty: D(5), revenue: D(100), cost: D(150) }),
      line({}),
      line({ invoiceId: 'inv-2', qty: D('2.5'), revenue: D(250), cost: D(150) }),
      line({ productId: null, item: 'Freight', qty: D(1), revenue: D(80), cost: D(0), basis: 'NONE' }),
    ];
    const { rows } = groupProfit(lines, 'PRODUCT');
    expect(rows.map((r) => [r.label, r.detail, r.grossProfit, r.margin])).toEqual([
      ['P001 Steel bolts', '12.5', '500.00', '40.00'],
      ['Freight', '1', '80.00', '100.00'],
      ['P002 Nuts', '5', '-50.00', '-50.00'],
    ]);
  });

  it('groups by customer and by shop, and leaves the margin out without revenue', () => {
    const lines = [line({}), line({ customerId: 'c-2', customerName: 'Lotus Traders', shopId: 's-2', shopName: 'Anna Nagar', revenue: D(0), cost: D(20) })];
    expect(groupProfit(lines, 'CUSTOMER').rows.map((r) => [r.label, r.grossProfit, r.margin])).toEqual([
      ['Kaveri Mills', '400.00', '40.00'],
      ['Lotus Traders', '-20.00', null],
    ]);
    expect(groupProfit(lines, 'SHOP').rows.map((r) => r.label)).toEqual(['Main Shop', 'Anna Nagar']);
    expect(groupProfit([], 'SHOP')).toEqual({ rows: [], total: { revenue: '0.00', cost: '0.00', grossProfit: '0.00', margin: null, estimatedRevenue: '0.00', lines: 0 } });
  });
});
