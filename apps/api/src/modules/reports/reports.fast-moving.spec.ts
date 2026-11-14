import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService, fastMovingPeriod } from './reports.service';

/** Flattens a Prisma.sql template into text plus its bound values. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const query = call[0] as { strings: string[]; values: unknown[] };
  return { text: query.strings.join('?'), values: query.values };
}

function makeService() {
  const prisma = { $queryRaw: jest.fn().mockResolvedValue([]) };
  const subscriptions = { assertFeature: jest.fn().mockResolvedValue(undefined) };
  const service = new ReportsService(prisma as never, subscriptions as never, {} as never);
  return { service, prisma };
}

const owner = { companyId: 'tenant', role: RoleName.OWNER, shopId: 'hq', tenantShopIds: ['hq', 'branch'] };

describe('fastMovingPeriod', () => {
  const now = new Date(2026, 10, 14, 15, 30); // 14 Nov 2026, local time

  it('uses valid dates as given', () => {
    expect(fastMovingPeriod('2026-08-16', '2026-11-14', now)).toEqual({ from: '2026-08-16', to: '2026-11-14' });
  });

  it('defaults to the last 30 days ending today', () => {
    expect(fastMovingPeriod(undefined, undefined, now)).toEqual({ from: '2026-10-16', to: '2026-11-14' });
    expect(fastMovingPeriod('nonsense', '', now)).toEqual({ from: '2026-10-16', to: '2026-11-14' });
  });

  it('swaps a reversed range', () => {
    expect(fastMovingPeriod('2026-11-14', '2026-11-01', now)).toEqual({ from: '2026-11-01', to: '2026-11-14' });
  });
});

describe('ReportsService.fastMoving', () => {
  it('covers every shop the user can see when no shop is given (it returned nothing)', async () => {
    const { service, prisma } = makeService();
    await service.fastMoving(owner as never, { date_from: '2026-08-16', date_to: '2026-11-14' });

    const { text, values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(text).toContain('sl.shop_id = ANY(');
    expect(values).toEqual(expect.arrayContaining(['hq', 'branch', '2026-08-16', '2026-11-14']));
    expect(text).not.toContain('product_plants');
    expect(text).toContain('CUME_DIST()');
  });

  it('limits to the requested shop, within the user scope', async () => {
    const { service, prisma } = makeService();
    await service.fastMoving(owner as never, { shop_id: 'branch' });

    const { values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
    expect(values).toContain('branch');
    expect(values).not.toContain('hq');
  });

  it('refuses a shop outside the user scope', async () => {
    const { service, prisma } = makeService();
    await expect(
      service.fastMoving({ ...owner, role: RoleName.SHOP_USER } as never, { shop_id: 'branch' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
