import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type MeConfig = {
  modules: Record<string, { usable: boolean; blockedBy?: string | null }>;
  sidebar: { id: string; children: { key: string; path: string }[] }[];
};

/**
 * The accounting module (roadmap slice 1.1) is off until a company turns it on:
 * its API refuses, and /me/config neither offers it nor shows it. Once
 * published as enabled, a user with accounting:read sees the Accounting
 * section and the books' status; a user without that permission still cannot.
 */
describe('Accounting module (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(90_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('is off by default, and once enabled serves the books status to users with accounting:read only', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);

    // Off by default: the API refuses and /me/config does not offer it.
    expect((await owner.get('/api/v1/accounting/status')).status).toBe(403);
    let me = unwrap<MeConfig>((await owner.get('/api/v1/me/config').expect(200)).body);
    expect(me.modules.accounting?.usable).toBe(false);
    expect(me.sidebar.find((s) => s.id === 'accounting')).toBeUndefined();

    // The company turns it on through its published config.
    const drafts = app.get(ConfigDraftService);
    const publisher = app.get(ConfigPublishService);
    await drafts.create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
    await publisher.publish({ companyId: ctx.companyId, expectedBaseVersion: 0, actorId: ctx.user.id });

    me = unwrap<MeConfig>((await owner.get('/api/v1/me/config').expect(200)).body);
    expect(me.modules.accounting?.usable).toBe(true);
    const section = me.sidebar.find((s) => s.id === 'accounting');
    expect(section?.children.map((c) => c.path)).toEqual(['/accounting']);

    const status = unwrap<{ books: string; baseCurrency: string; currentFiscalYear: { label: string } }>(
      (await owner.get('/api/v1/accounting/status').expect(200)).body,
    );
    expect(status.books).toBe('NOT_SET_UP');
    expect(status.baseCurrency).toBe('INR');
    expect(status.currentFiscalYear.label).toMatch(/^\d{4}-\d{2}$/);

    // A user without accounting:read is refused even with the module on.
    const staffPassword = 'E2eStaff@123';
    const staff = await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } });
      return prisma.user.create({
        data: {
          name: 'Warehouse staff',
          email: `acc-staff-${Date.now()}@e2e.local`,
          passwordHash: await bcrypt.hash(staffPassword, 4),
          roleId: role.id,
          shopId: ctx.shopId,
          isActive: true,
        },
      });
    });
    const staffApi = authed(app, (await login(app, staff.email, staffPassword)).accessToken);
    expect((await staffApi.get('/api/v1/accounting/status')).status).toBe(403);
    const staffMe = unwrap<MeConfig>((await staffApi.get('/api/v1/me/config').expect(200)).body);
    expect(staffMe.sidebar.find((s) => s.id === 'accounting')).toBeUndefined();
  });
});
