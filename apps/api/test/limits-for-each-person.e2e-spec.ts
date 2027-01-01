import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** The general limit over real HTTP, in an app with a low one: two people of one shop share its address, not its count. */
describe('The general limit counts each signed-in person (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp({ throttler: { throttlers: [{ name: 'global', ttl: 60_000, limit: 3 }] } });
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('refuses the one who asked too often and goes on for the other', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const email = `limit-${uniqueCode('U').toLowerCase()}@e2e.local`;
    const prisma = app.get(PrismaService);
    await TenantContext.runWithSystemAccess(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.SALES } });
      await prisma.user.create({ data: { name: 'Colleague', email, passwordHash: await bcrypt.hash('E2eStaff@12345', 4), roleId: role.id, shopId: ctx.shopId, isActive: true } });
    });
    const owner = authed(app, ctx.token);
    const colleague = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    const ask = async (api: typeof owner, times: number) => {
      const statuses: number[] = [];
      for (let i = 0; i < times; i += 1) statuses.push((await api.get('/api/v1/products')).status);
      return statuses;
    };
    expect(await ask(owner, 4)).toEqual([200, 200, 200, 429]);
    expect(await ask(colleague, 3)).toEqual([200, 200, 200]);
    // Another page of the first one has a count of its own, as before.
    expect((await owner.get('/api/v1/suppliers')).status).toBe(200);
  });
});
