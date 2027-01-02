import { RoleName } from '@prisma/client';
import { ReportsService } from './reports.service';

/** Flattens a Prisma.sql template into text plus its bound values. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const query = call[0] as { strings: string[]; values: unknown[] };
  return { text: query.strings.join('?'), values: query.values };
}

function makeService() {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    // The company's own calendar: no settings row means India's.
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const subscriptions = { assertFeature: jest.fn().mockResolvedValue(undefined) };
  const service = new ReportsService(prisma as never, subscriptions as never, {} as never);
  return { service, prisma };
}

const owner = { companyId: 'tenant', role: RoleName.OWNER, shopId: 'hq', tenantShopIds: ['hq', 'branch'] };
const fakeNow = (now: string) => jest.useFakeTimers({ now: new Date(now), doNotFake: ['nextTick', 'setImmediate'] });

describe('ReportsService.customerAging', () => {
  afterEach(() => jest.useRealTimers());

  it("counts ages and due dates from the company's day, which in India is already tomorrow after 18:30 UTC", async () => {
    fakeNow('2026-11-14T19:00:00Z'); // 00:30 on 15 Nov in India; the database's NOW() would still say the 14th
    const { service, prisma } = makeService();
    await service.customerAging(owner as never, { show_overdue_only: true });

    expect(prisma.tenantRegionalSettings.findUnique).toHaveBeenCalledWith({ where: { companyId: 'tenant' }, select: { timeZone: true } });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(3); // the count, the rows and the summary cards
    for (const call of prisma.$queryRaw.mock.calls) {
      const { text, values } = sqlOf(call);
      expect(text).not.toContain('NOW()');
      expect(values).toContain('2026-11-15');
      expect(values).not.toContain('2026-11-14');
    }
  });

  it("follows the company's own time zone", async () => {
    fakeNow('2026-11-14T03:00:00Z'); // still the evening of the 13th in Los Angeles
    const { service, prisma } = makeService();
    prisma.tenantRegionalSettings.findUnique.mockResolvedValue({ timeZone: 'America/Los_Angeles' });
    await service.customerAging(owner as never, { show_overdue_only: true });

    for (const call of prisma.$queryRaw.mock.calls) {
      expect(sqlOf(call).values).toContain('2026-11-13');
    }
  });

  it('keeps customers tied on the sort value in a fixed order', async () => {
    const { service, prisma } = makeService();
    for (const sort_by of ['totalOutstanding', 'overdueAmount', 'riskScore'] as const) {
      prisma.$queryRaw.mockClear();
      await service.customerAging(owner as never, { sort_by });
      const rows = sqlOf(prisma.$queryRaw.mock.calls[1]).text;
      expect(rows).toMatch(/ORDER BY[\s\S]*customer_name ASC, customer_id ASC\s+OFFSET/);
    }
  });
});

describe('ReportsService.deadStock', () => {
  it.each(['stockValue', 'daysUnsold'] as const)('keeps rows tied on the %s sort in a fixed order, also one product in two shops', async (sort_by) => {
    const { service, prisma } = makeService();
    await service.deadStock(owner as never, { days_unsold: 90, sort_by });

    // The calls are the sums and the rows.
    const rows = sqlOf(prisma.$queryRaw.mock.calls[1]).text;
    expect(rows).toMatch(/ORDER BY[\s\S]*p\.product_code ASC, p\.id ASC, pp\.shop_id ASC\s+OFFSET/);
  });
});

describe('ReportsService.productProfitability', () => {
  it.each(['profit', 'margin', 'revenue'] as const)('keeps products tied on the %s sort in product-code order', async (sort_by) => {
    const { service, prisma } = makeService();
    await service.productProfitability(owner as never, { sort_by });

    // The calls are the count, the rows and the sums.
    const rows = sqlOf(prisma.$queryRaw.mock.calls[1]).text;
    expect(rows).toMatch(/ORDER BY[\s\S]*p\.product_code ASC, p\.id ASC\s+OFFSET/);
  });
});

describe('ReportsService.reorderIntelligence', () => {
  it.each(['urgency', 'daysLeft', 'avgSalesPerDay'] as const)('keeps products tied on the %s sort in product-code order', async (sort_by) => {
    const { service, prisma } = makeService();
    await service.reorderIntelligence(owner as never, { shop_id: 'hq', sort_by });

    // The calls are the count, the rows and the urgency buckets.
    const rows = sqlOf(prisma.$queryRaw.mock.calls[1]).text;
    expect(rows).toMatch(/ORDER BY[\s\S]*product_code ASC, product_id ASC\s+OFFSET/);
  });

  it.each([['2027-01-02', '2027-01-02', 1], ['2027-01-01', '2027-01-02', 2], ['2026-12-04', '2027-01-02', 30]] as const)('divides what was sold from %s to %s by %i days, as the first and the last one both count', async (date_from, date_to, days) => {
    const { service, prisma } = makeService();
    await service.reorderIntelligence(owner as never, { shop_id: 'hq', date_from, date_to });
    expect(sqlOf(prisma.$queryRaw.mock.calls[1]).values).toContain(days);
  });
});
