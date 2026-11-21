import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { ConfigResolverService } from '../src/common/config/config-resolver.service';
import { MetricsService } from '../src/common/observability/metrics.service';
import { defaultDesign } from '../src/common/pdf/document-design';
import { DocumentDesignService } from '../src/common/pdf/document-design.service';
import type { RequestUser } from '../src/common/types/request-user';
import { DEFAULT_DASHBOARD_LAYOUT } from '../src/modules/dashboard/dashboard-layout';
import { DashboardLayoutService } from '../src/modules/dashboard/dashboard-layout.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Services that serialise writes with `pg_advisory_xact_lock`, against a real
 * database. That function returns `void`, which the Prisma pg driver adapter
 * cannot read back, so taking the lock through `$queryRaw` threw P2010 on every
 * call. Unit tests mock Prisma and could not see it; in production it broke
 * every PDF render of a designable document (the error was swallowed, so the
 * document never got its branding snapshot), document design edits and
 * dashboard layout edits.
 */
describe('advisory-lock writes against a real database (e2e)', () => {
  const enabled = Boolean(process.env.DATABASE_URL);
  let prisma: PrismaService;
  let companyId: string;
  let shopId: string;
  let owner: RequestUser;

  beforeAll(async () => {
    if (!enabled) return;
    prisma = new PrismaService();
    companyId = randomUUID();
    const tag = companyId.slice(0, 8);
    await prisma.company.create({ data: { id: companyId, companyCode: `LCK-${tag}`, companyName: `lock ${tag}` } });
    shopId = (
      await prisma.shop.create({
        data: {
          companyId,
          shopNumber: `LCK-${tag}`,
          shopName: 'lock shop',
          address: 'n/a',
          contactPerson: 'n/a',
          mobile: '0000000000',
          email: `lock-${tag}@example.test`,
        },
      })
    ).id;
    owner = {
      id: (await prisma.user.findFirstOrThrow({ select: { id: true } })).id,
      email: `owner-${tag}@example.test`,
      role: 'OWNER',
      shopId,
      companyId,
      tenantShopIds: [shopId],
      // Dashboard layouts need settings:write, which Owners hold (#516 moved the check from role to permission).
      permissions: ['settings:write'],
    };
  });

  afterAll(async () => {
    if (!enabled) return;
    await prisma.company.deleteMany({ where: { id: companyId } });
    await prisma.$disconnect();
  });

  it('publishes a document design and pins it to a document on first render', async () => {
    if (!enabled) return;
    const designs = new DocumentDesignService(prisma);
    const design = { ...defaultDesign, header: 'Lock test {{companyName}}' };
    await designs.change(owner, 'goods-receipt', 'draft', design);
    const published = await designs.change(owner, 'goods-receipt', 'publish', undefined);
    expect(published.active).toBe(1);

    const documentId = randomUUID();
    expect(await designs.forDocument(companyId, shopId, 'goods-receipt', documentId)).toEqual(design);
    // A later publish does not change a document that was already rendered.
    await designs.change(owner, 'goods-receipt', 'draft', { ...design, header: 'Changed' });
    await designs.change(owner, 'goods-receipt', 'publish', undefined);
    expect(await designs.forDocument(companyId, shopId, 'goods-receipt', documentId)).toEqual(design);
  });

  it('saves and publishes a dashboard layout', async () => {
    if (!enabled) return;
    // Saving a layout never reads config; the resolver only needs a client to construct.
    const redis = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      lazyConnect: true,
    });
    try {
      const layouts = new DashboardLayoutService(prisma, new ConfigResolverService(prisma, redis, new MetricsService()));
      const reordered = { widgets: [...DEFAULT_DASHBOARD_LAYOUT.widgets].reverse().map((widget, position) => ({ ...widget, position })) };
      expect((await layouts.saveDraft(owner, reordered)).draft).toEqual(reordered);
      expect((await layouts.publish(owner)).version).toBe(1);
    } finally {
      redis.disconnect();
    }
  });
});
