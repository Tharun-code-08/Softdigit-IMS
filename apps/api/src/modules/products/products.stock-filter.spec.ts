import { ProductsService } from './products.service';
import { ledgerPortStub } from '../../common/ledger-port/ledger-port.testing';

/** Flattens a Prisma.sql template into text plus bound values. */
function sqlOf(query: unknown): { text: string; values: unknown[] } {
  const q = query as { strings: string[]; values: unknown[] };
  return { text: q.strings.join('?'), values: q.values };
}

function makeService(matchingIds: string[]) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(matchingIds.map((id) => ({ id }))),
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
    product: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 'hq' }, { id: 'branch' }]) },
    hsnCode: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const stock = { buildStockBalanceMap: jest.fn().mockResolvedValue(new Map()) };
  const service = new ProductsService(
    prisma as never,
    stock as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { log: jest.fn() } as never,
    {} as never, ledgerPortStub() as never,
  );
  return { service, prisma };
}

const user = { companyId: 'company-1', role: 'OWNER', shopId: 'hq', tenantShopIds: ['hq', 'branch'] } as never;

describe('ProductsService.list stock_status filter', () => {
  it('pages through only the products whose stock matches', async () => {
    const { service, prisma } = makeService(['p1', 'p2']);
    await service.list(user, { stock_status: 'low_stock' });

    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"id":{"in":["p1","p2"]}');
    expect(prisma.product.count.mock.calls[0][0].where).toEqual(where);
  });

  it('uses the right condition for each status', async () => {
    const cases: Array<[string, RegExp]> = [
      ['out_of_stock', /COALESCE\(b\.qty, 0\) <= 0/],
      ['low_stock', /> 0 AND pl\.min_level > 0 AND COALESCE\(b\.qty, 0\) <= pl\.min_level/],
      ['in_stock', /> 0 AND NOT \(pl\.min_level > 0/],
      ['available', /WHERE COALESCE\(b\.qty, 0\) > 0\s*\)/],
    ];
    for (const [status, pattern] of cases) {
      const { service, prisma } = makeService([]);
      await service.list(user, { stock_status: status as never });
      const { text } = sqlOf(prisma.$queryRaw.mock.calls[0][0]);
      expect(text).toMatch(pattern);
    }
  });

  it('available (the till) also lists the template of an available variant', async () => {
    const { service, prisma } = makeService([]);
    await service.list(user, { stock_status: 'available' as never });
    const { text } = sqlOf(prisma.$queryRaw.mock.calls[0][0]);
    expect(text).toContain('UNION SELECT p.template_id AS id FROM products p JOIN matched m');
  });

  it('other statuses do not add templates', async () => {
    const { service, prisma } = makeService([]);
    await service.list(user, { stock_status: 'in_stock' });
    expect(sqlOf(prisma.$queryRaw.mock.calls[0][0]).text).not.toContain('template_id');
  });

  it('scopes balances and minimums to the accessible shops', async () => {
    const { service, prisma } = makeService([]);
    await service.list(user, { stock_status: 'in_stock' });
    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0][0]);
    expect(values).toEqual(expect.arrayContaining(['company-1', 'hq', 'branch']));
    // Same balance rule as the list: ledger net where it exists, else stock_summary.
    expect(text).toContain('FROM stock_ledger');
    expect(text).toContain('FROM stock_summary');
    expect(text).toContain('COALESCE(l.qty, s.qty)');
  });

  it('returns nothing (not everything) when no product matches', async () => {
    const { service, prisma } = makeService([]);
    const result = await service.list(user, { stock_status: 'out_of_stock' });
    expect(JSON.stringify(prisma.product.findMany.mock.calls[0][0].where)).toContain('"id":{"in":[]}');
    expect(result.data).toEqual([]);
  });

  it('leaves out the PO and POS service line placeholders, in the rows and the total', async () => {
    const { service, prisma } = makeService(['p1']);
    await service.list(user, { stock_status: 'out_of_stock' });
    const where = prisma.product.findMany.mock.calls[0][0].where;
    expect(where.NOT).toEqual({
      productCode: { startsWith: 'SVC-' },
      description: { in: ['Service line (PO)', 'Service line (POS)'] },
    });
    expect(prisma.product.count.mock.calls[0][0].where).toEqual(where);
  });

  it('runs no stock query without the filter', async () => {
    const { service, prisma } = makeService([]);
    await service.list(user, {});
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
