import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { login } from './helpers/e2e-http';

/** One setup per company: by SoftDigit in Control Center, and the owner's everyday part (#1091). */
describe('CRM setup (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let admin: string;
  let priya: Person;
  let arun: Person;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
    app = await createE2eApp();
    crm = await crmCompany(app);
    admin = (await login(app)).accessToken;
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => {
    if (previousAllowlist === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    if (app) await app.close();
  });
  const platform = (method: 'get' | 'post' | 'put' | 'delete', path: string, status: number, body?: Json) => crm.call(admin, method, `/platform/tenants/${crm.owner.companyId}/crm-setup${path}`, status, body);
  const rule = (more: Json, ...userIds: string[]) => ({ shopIds: [], cities: [], productGroups: [], userIds, ...more });

  it('is a draft until it is published, then gives leads out in turn', async () => {
    if (!E2E_DB_ENABLED) return;
    const start = await platform('get', '', 200);
    expect(start).toMatchObject({ live: { version: 0, document: { pack: 'retail_starter' } }, draft: null });
    expect(start.shops.find((one: Json) => one.id === crm.shopA).people.map((one: Json) => one.name)).toEqual(expect.arrayContaining(['Arun', 'Priya']));
    expect(start.aiUse).toEqual([]);
    // Two checks for a shop and one for a lead that has none yet, then what the month cost, shop by shop.
    const run = (shopId: string | null, costMicros: number) => ({ companyId: crm.owner.companyId, shopId, kind: 'JUDGE', model: 'counted', costMicros });
    const inCompany = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, work);
    await inCompany(async () => crm.prisma.crmAiRun.createMany({ data: [run(crm.shopA, 700), run(crm.shopA, 500), run(null, 300)] }));
    expect((await platform('get', '', 200)).aiUse).toEqual([{ shop: expect.any(String), checks: 2, costMicros: 1200 }, { shop: 'No shop yet', checks: 1, costMicros: 300 }]);
    await inCompany(async () => crm.prisma.crmAiRun.deleteMany({ where: { companyId: crm.owner.companyId, model: 'counted' } }));
    // No approved WhatsApp message yet: nothing the AI could write first.
    expect(start.templates).toEqual([]);

    const document: CrmSetup = { ...STARTER_SETUP, assignment: [rule({ shopIds: [crm.shopA] }, priya.id, arun.id)] as CrmSetup['assignment'] };
    const drafted = await platform('put', '/draft', 200, { revision: 0, basedOn: 0, document });
    expect(drafted.draft).toMatchObject({ revision: 1, changes: [{ question: 'Who receives which lead?', live: 'Nothing', draft: expect.stringContaining('Priya and Arun, in turn') }] });
    // The shop still works with what is live.
    expect((await crm.lead(crm.owner.token, { owner: 'rule' })).owner).toBeNull();
    // A second page that did not see the draft does not overwrite it.
    await platform('put', '/draft', 409, { revision: 0, basedOn: 0, document });
    await platform('post', '/publish', 400, { revision: 1, reason: ' ' });
    expect(await platform('post', '/publish', 200, { revision: 1, reason: 'Asked by the owner' })).toMatchObject({ live: { version: 1 }, draft: null });

    const owners = [];
    for (let i = 0; i < 4; i += 1) owners.push((await crm.lead(crm.owner.token, { owner: 'rule', need: `Turn ${i}` })).owner.name);
    expect(owners.filter((name) => name === 'Priya')).toHaveLength(2);
    expect(owners[0]).not.toBe(owners[1]);
    expect((await crm.lead(crm.owner.token, { owner: 'rule', shopId: crm.shopB })).owner).toBeNull();
  });

  it('refuses people, shops and keys that would break leads', async () => {
    if (!E2E_DB_ENABLED) return;
    const { live: { document, version } } = await platform('get', '', 200);
    const other = await crmCompany(app);
    const stranger = await other.person('Stranger');
    const save = (change: Json, status = 400) => platform('put', '/draft', status, { revision: 0, basedOn: version, document: { ...document, ...change } });
    await save({ assignment: [rule({}, stranger.id)] });
    await save({ assignment: [rule({ shopIds: [other.shopA] }, priya.id)] });
    expect((await save({ sources: document.sources.slice(1) })).message).toContain('walk_in');
    await save({ statuses: document.statuses.map((one: Json) => (one.key === 'lost' ? { ...one, kind: 'WORKING' } : one)) });
    await save({ fields: [{ key: 'decision_maker', label: 'Twice', type: 'text', choices: [], active: true }] });
    await save({ surprise: true });
    await save({ shopSeesAll: 'false' });
    expect((await platform('get', '', 200)).draft).toBeNull();
  });

  it('tries sample leads with a document that is not saved', async () => {
    if (!E2E_DB_ENABLED) return;
    const { live: { document } } = await platform('get', '', 200);
    const [good, bare] = await platform('post', '/try', 200, { document, samples: [{ shopId: crm.shopA, need: '20 chairs', budget: '75000', neededBy: '2027-01-15' }, { shopId: crm.shopB, need: 'Sofa' }] });
    expect(good).toMatchObject({ rule: 1, qualified: true, missing: [] });
    expect(bare).toMatchObject({ goesTo: null, qualified: false, missing: ['Budget given', 'Delivery date given'] });
  });

  it('the owner changes the everyday parts only, and a draft from before must be looked at again', async () => {
    if (!E2E_DB_ENABLED) return;
    const { version, document, mayChange } = await crm.call(crm.owner.token, 'get', '/crm/setup', 200);
    expect(mayChange).toEqual(['statuses', 'sources', 'fields', 'assignment', 'scoring', 'dashboardBoxes', 'automations', 'customerMoney', 'cleanup', 'loyalty', 'visits', 'service', 'moreFields', 'checks', 'pipelines', 'lostReasons', 'dealRules']);
    expect((await crm.call(priya.token, 'get', '/crm/setup', 200)).mayChange).toEqual([]);
    await platform('put', '/draft', 200, { revision: 0, basedOn: version, document: { ...document, shopSeesAll: true } });
    const change = (token: string, status: number, changes: Json, at = version) => crm.call(token, 'patch', '/crm/setup', status, { version: at, changes });
    await change(priya.token, 403, { sources: document.sources });
    await change(crm.owner.token, 403, { shopSeesAll: true });
    await change(crm.owner.token, 403, { ownerMay: ['questions'] });
    // Points need a first day, or years of old sales would count.
    await change(crm.owner.token, 400, { loyalty: { pointsPer100: 1, expiryMonths: null, referralPoints: 0, startsOn: null } });
    const field = { key: 'wood', label: 'Wood', type: 'choice', choices: ['Teak', 'Oak'], active: true };
    const next = await change(crm.owner.token, 200, { statuses: document.statuses.map((one: Json) => (one.key === 'contacted' ? { ...one, name: 'Spoken to' } : one)), fields: [field] });
    expect(next.version).toBe(version + 1);
    await change(crm.owner.token, 409, { fields: [] });
    expect((await platform('post', '/publish', 409, { revision: 1, reason: 'Later' })).code).toBe('SETUP_CHANGED');
    await platform('put', '/draft', 409, { revision: 1, basedOn: version, document });
    await platform('delete', '/draft?revision=9', 409);
    await platform('delete', '/draft?revision=1', 200);
    await change(crm.owner.token, 400, { fields: [{ ...field, type: 'text' }] }, next.version);

    // The new field is checked by its type.
    await crm.call(priya.token, 'post', '/crm/leads', 400, { name: 'X', sourceKey: 'walk_in', shopId: crm.shopA, answers: { wood: 'Plastic' } });
    await crm.call(priya.token, 'post', '/crm/leads', 400, { name: 'X', sourceKey: 'walk_in', shopId: crm.shopA, answers: { unknown: 'x' } });
    expect((await crm.lead(priya.token, { answers: { wood: 'Teak' } })).answers).toEqual({ wood: 'Teak' });
  });

  it('goes back to an older version without losing what leads use', async () => {
    if (!E2E_DB_ENABLED) return;
    const back = await platform('post', '/go-back', 200, { version: 1, reason: 'The new names confuse' });
    expect(back.live.document.statuses.find((one: Json) => one.key === 'contacted').name).toBe('Contacted');
    expect(back.live.document.fields).toMatchObject([{ key: 'wood', active: false }]);
    expect(back.versions.map((one: Json) => one.version)).toEqual([3, 2, 1]);
  });

  it('"everybody in the shop sees all leads" shows them, but gives nobody the right to hand them out', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    await crm.call(arun.token, 'get', `/crm/leads/${lead.id}`, 404);
    const { live: { document, version } } = await platform('get', '', 200);
    await platform('put', '/draft', 200, { revision: 0, basedOn: version, document: { ...document, shopSeesAll: true } });
    await platform('post', '/publish', 200, { revision: 1, reason: 'Small team' });
    expect((await crm.call(arun.token, 'get', `/crm/leads/${lead.id}`, 200)).manages).toBe(false);
    await crm.call(arun.token, 'post', `/crm/leads/${lead.id}/owner`, 403, { ownerId: arun.id });
    const meera = await crm.person('Meera', crm.shopB);
    await crm.call(meera.token, 'get', `/crm/leads/${lead.id}`, 404);
  });

  it('only SoftDigit reaches the setup page of a customer, and an off module answers nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(crm.owner.token, 'get', `/platform/tenants/${crm.owner.companyId}/crm-setup`, 403);
    const { setModule } = await import('./helpers/module-config');
    await setModule(app, crm.owner, 'crm', false);
    const refused = await crm.call(priya.token, 'get', '/crm/leads', 403);
    expect(JSON.stringify(refused)).toContain('MODULE_DISABLED');
  });
});
