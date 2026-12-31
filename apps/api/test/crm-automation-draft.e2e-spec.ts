import type { INestApplication } from '@nestjs/common';
import { AI_PROVIDER } from '../src/modules/agent-platform/ai/provider/ai-provider.token';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { login } from './helpers/e2e-http';

/** Describe it in words, the AI draws a draft, a person checks and publishes (#1095). */
describe('CRM automation draft (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let admin: string;
  let says = '';
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
    app = await createE2eApp();
    const provider = app.get<AiProvider>(AI_PROVIDER, { strict: false });
    jest.spyOn(provider, 'isConfigured').mockReturnValue(true);
    jest.spyOn(provider, 'runConversation').mockImplementation(async (one) => {
      one.onUsage?.({ model: one.model, provider: 'fake', inputTokens: 300, outputTokens: 60, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, attempt: 1, round: 0, estimated: false });
      return { text: says, model: one.model } as never;
    });
    crm = await crmCompany(app);
    admin = (await login(app)).accessToken;
  });
  afterAll(async () => {
    if (previousAllowlist === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    if (app) await app.close();
  });
  const draft = (token: string, status: number, body: Json) => crm.call(token, 'post', `/platform/tenants/${crm.owner.companyId}/crm-setup/draft-automation`, status, body);
  const words = { document: STARTER_SETUP, words: 'When a new lead arrives, plan a call within one hour' };

  it('gives SoftDigit a switched-off draft and saves nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    says = JSON.stringify({ automation: { name: 'Call soon', trigger: { type: 'lead_created', to: '' }, steps: [{ kind: 'do', action: 'task', title: 'Call them', inMinutes: 60 }] } });
    expect(await draft(admin, 200, words)).toMatchObject({ reason: null, automation: { key: 'call_soon', active: false, steps: [{ action: 'task', inMinutes: 60 }] } });
    expect(await crm.call(admin, 'get', `/platform/tenants/${crm.owner.companyId}/crm-setup`, 200)).toMatchObject({ draft: null });

    says = '{"cannot":"There is no approved message."}';
    expect(await draft(admin, 200, words)).toEqual({ automation: null, reason: 'There is no approved message.' });
    says = 'I am not sure';
    expect((await draft(admin, 409, words)).code).toBe('AI_NO_DRAFT');
    // Only SoftDigit: not the owner of the shop.
    await draft(crm.owner.token, 403, words);
  });
});
