import type { INestApplication } from '@nestjs/common';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

/** Disabling a module in a company's published config makes its API refuse with 403 MODULE_DISABLED. */
describe('ModuleEnabledGuard (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(60_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('refuses a disabled module, and only for that company', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);

    // No published config: today's behaviour.
    await apiA.get('/api/v1/contracts').expect(200);

    await app.get(ConfigDraftService).create({
      companyId: a.companyId,
      moduleKey: 'contracts',
      enabled: false,
      actorId: a.user.id,
    });
    await app.get(ConfigPublishService).publish({ companyId: a.companyId, expectedBaseVersion: 0, actorId: a.user.id });

    const refused = await apiA.get('/api/v1/contracts');
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('MODULE_DISABLED');
    // Writes are refused before body validation runs.
    await apiA.post('/api/v1/contracts').send({}).expect(403);

    // Other modules, including the one contracts depend on, and routes without
    // @RequiresModule are unaffected.
    await apiA.get('/api/v1/suppliers').expect(200);
    await apiA.get('/api/v1/purchase-orders').expect(200);
    await apiA.get('/api/v1/auth/me').expect((res) => expect(res.status).not.toBe(403));

    // Another company keeps its own (default) config.
    await apiB.get('/api/v1/contracts').expect(200);
  });
});
