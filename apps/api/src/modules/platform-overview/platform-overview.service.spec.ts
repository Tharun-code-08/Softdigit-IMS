import { PlatformOverviewService } from './platform-overview.service';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // 11:30 in India

function build({ companies = [] as unknown[], signIns = [] as unknown[], payments = [] as unknown[] } = {}) {
  const prisma = {
    company: { findMany: jest.fn().mockResolvedValue(companies) },
    auditLog: { findMany: jest.fn().mockResolvedValue(signIns) },
    subscriptionPayment: { findMany: jest.fn().mockResolvedValue(payments) },
  };
  return { prisma, service: new PlatformOverviewService(prisma as never, {} as never, {} as never) };
}

describe('PlatformOverviewService.trends', () => {
  it('returns one point per India day, ending today', async () => {
    const { service, prisma } = build();
    const result = await service.trends(7, NOW);
    expect(result.bucketDays).toBe(1);
    expect(result.points.map((p) => p.start)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
    // Midnight in India is 18:30 UTC the day before.
    expect(prisma.company.findMany.mock.calls[0][0].where.createdAt.gte.toISOString()).toBe('2026-12-15T18:30:00.000Z');
  });

  it('counts an event on the India day it happened, one sign-in per shop, and money less refunds', async () => {
    const lateEvening = new Date('2026-12-21T19:00:00.000Z'); // 00:30 on the 22nd in India
    const { service } = build({
      companies: [{ createdAt: lateEvening }],
      signIns: [
        { companyId: 'a', createdAt: lateEvening },
        { companyId: 'a', createdAt: NOW },
        { companyId: 'b', createdAt: NOW },
      ],
      payments: [{ consumedAt: NOW, amountPaise: 118_000, refundedPaise: 18_000 }],
    });
    const last = (await service.trends(30, NOW)).points.at(-1);
    expect(last).toEqual({ start: '2026-12-22', newShops: 1, signedInShops: 2, collectedPaise: 100_000 });
  });

  it('groups 90 days into weeks', async () => {
    const result = await build().service.trends(90, NOW);
    expect(result.bucketDays).toBe(7);
    expect(result.points).toHaveLength(13);
    expect(result.points.at(-1)?.start).toBe('2026-12-16');
  });
});
