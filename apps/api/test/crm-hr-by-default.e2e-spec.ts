import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { FeatureFlagsService, WORKFLOW_FEATURES } from '../src/common/workflow-engine/ops/feature-flags.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

/** A workspace nobody has set anything up for has the CRM and HRMS, without what reaches strangers, costs money or needs a bank. */
describe('The CRM and HRMS in a new workspace (e2e)', () => {
  const saved: Record<string, string | undefined> = {};
  let app: INestApplication;
  let owner: WorkflowContext;
  const get = async (path: string) => {
    const { status, body } = await request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${owner.token}`);
    return status === 200 ? '200' : `${status} ${body.error?.code}`;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    // The other suites have HRMS off until they switch it on (helpers/hr-parts-off.ts). Here the real defaults count.
    for (const name of Object.keys(process.env).filter((one) => one.startsWith('WORKFLOW_FLAG_HR_'))) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    app = await createE2eApp();
    owner = await seedWorkflowMasterData(app);
  });

  afterAll(async () => {
    Object.assign(process.env, saved);
    await app?.close();
  });

  it('opens leads and deals, and keeps the inbox and the AI closed', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const path of ['/crm/leads', '/crm/deals', '/crm/referrals', '/crm/saved-reports']) expect({ path, got: await get(path) }).toEqual({ path, got: '200' });
    expect(await get('/crm/inbox')).toBe('403 CRM_FEATURE_OFF');
  });

  it('closes the CRM for the one workspace that has it switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    await setModule(app, owner, 'crm', false);
    expect(await get('/crm/leads')).toMatch(/^403/);
    await setModule(app, owner, 'crm', true);
    expect(await get('/crm/leads')).toBe('200');
  });

  it('has the parts of HRMS on, and asks the Owner for two-step verification first', async () => {
    if (!E2E_DB_ENABLED) return;
    const parts = (await app.get(FeatureFlagsService, { strict: false }).list(owner.companyId)).filter(({ feature }) => feature.startsWith('hr-'));
    expect(parts).toHaveLength(WORKFLOW_FEATURES.filter((feature) => feature.startsWith('hr-')).length);
    expect(parts.filter(({ enabled }) => !enabled).map(({ feature }) => feature)).toEqual(['hr-notice', 'hr-bank-pay', 'hr-face']);
    expect(await get('/employees')).toBe('403 HR_TWO_STEP_REQUIRED');
  });
});
