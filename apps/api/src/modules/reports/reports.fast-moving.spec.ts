import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { ReportsService, fastMovingPeriod } from './reports.service';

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

describe('fastMovingPeriod', () => {
  const today = new Date('2026-11-14T00:00:00.000Z'); // the company's calendar day, as companyToday gives it

  it('uses valid dates as given', () => {
    expect(fastMovingPeriod('2026-08-16', '2026-11-14', today)).toEqual({ from: '2026-08-16', to: '2026-11-14' });
  });

  it('defaults to the last 30 days ending today', () => {
    expect(fastMovingPeriod(undefined, undefined, today)).toEqual({ from: '2026-10-16', to: '2026-11-14' });
    expect(fastMovingPeriod('nonsense', '', today)).toEqual({ from: '2026-10-16', to: '2026-11-14' });
  });

  it('swaps a reversed range', () => {
    expect(fastMovingPeriod('2026-11-14', '2026-11-01', today)).toEqual({ from: '2026-11-01', to: '2026-11-14' });
  });

  it("never reads the server's own calendar, which from 18:30 to 24:00 UTC is a day behind India's", () => {
    // (Jest's sandbox cannot change the time zone of Date, so check the way it would be read instead.)
    const spies = (['getFullYear', 'getMonth', 'getDate'] as const).map((method) => jest.spyOn(Date.prototype, method));
    try {
      expect(fastMovingPeriod(undefined, undefined, today)).toEqual({ from: '2026-10-16', to: '2026-11-14' });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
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

  describe('with no dates', () => {
    // 19:00 UTC on 14 Nov is already 00:30 on 15 Nov in India; a server in UTC is still on the 14th.
    const instant = new Date('2026-11-14T19:00:00Z');

    it("ends the 30 days on the company's day, which in India is already tomorrow after 18:30 UTC", async () => {
      jest.useFakeTimers({ now: instant, doNotFake: ['nextTick', 'setImmediate'] });
      try {
        const { service, prisma } = makeService();
        await service.fastMoving(owner as never, {});

        expect(prisma.tenantRegionalSettings.findUnique).toHaveBeenCalledWith({ where: { companyId: 'tenant' }, select: { timeZone: true } });
        const { values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
        expect(values).toEqual(expect.arrayContaining(['2026-10-17', '2026-11-15']));
        expect(values).not.toContain('2026-11-14');
      } finally {
        jest.useRealTimers();
      }
    });

    it("follows the company's own time zone", async () => {
      // 03:00 UTC on 14 Nov is still the evening of the 13th in Los Angeles, where the company is.
      jest.useFakeTimers({ now: new Date('2026-11-14T03:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
      try {
        const { service, prisma } = makeService();
        prisma.tenantRegionalSettings.findUnique.mockResolvedValue({ timeZone: 'America/Los_Angeles' });
        await service.fastMoving(owner as never, {});

        const { values } = sqlOf(prisma.$queryRaw.mock.calls[0]);
        expect(values).toEqual(expect.arrayContaining(['2026-10-15', '2026-11-13']));
        expect(values).not.toContain('2026-11-14');
      } finally {
        jest.useRealTimers();
      }
    });
  });

  it('reads no settings when both dates are given', async () => {
    const { service, prisma } = makeService();
    await service.fastMoving(owner as never, { date_from: '2026-08-16', date_to: '2026-11-14' });
    expect(prisma.tenantRegionalSettings.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a shop outside the user scope', async () => {
    const { service, prisma } = makeService();
    await expect(
      service.fastMoving({ ...owner, role: RoleName.SHOP_USER } as never, { shop_id: 'branch' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
