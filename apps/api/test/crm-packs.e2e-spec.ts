import type { INestApplication } from '@nestjs/common';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { PACK_LIST } from '../src/modules/crm/setup/packs';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { login } from './helpers/e2e-http';

/** The packs as three demo shops, and a setup taken back after it was used (#1097). */
describe('CRM packs (e2e)', () => {
  let app: INestApplication;
  let admin: string;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
    app = await createE2eApp();
    admin = (await login(app)).accessToken;
  });
  afterAll(async () => {
    if (previousAllowlist === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    if (app) await app.close();
  });

  const platformOf = (crm: CrmCompany) => (method: 'get' | 'post' | 'put', path: string, status: number, body?: Json) => crm.call(admin, method, `/platform/tenants/${crm.owner.companyId}/crm-setup${path}`, status, body);

  /** As SoftDigit does it: the pack on the page, saved as a draft, published. */
  const use = async (crm: CrmCompany, pack: string, change: (setup: CrmSetup) => Partial<CrmSetup> = () => ({})) => {
    const platform = platformOf(crm);
    const { live } = await platform('get', '', 200);
    const applied = await platform('post', '/apply-pack', 200, { document: { ...live.document, features: { ...live.document.features, deals: true } }, pack });
    const document = { ...applied.document, ...change(applied.document) };
    const { draft } = await platform('put', '/draft', 200, { revision: 0, basedOn: live.version, document });
    await platform('post', '/publish', 200, { revision: draft.revision, reason: `The ${pack} pack` });
    return { kept: applied.kept as string[] };
  };

  const demo = async () => {
    const crm = await crmCompany(app);
    const seller: Person = await crm.person('Priya');
    return { crm, seller };
  };

  /** A lead with an answer to the pack's own field, its deal moved into the pack's own stage. */
  const sell = async (crm: CrmCompany, seller: Person, field: string, stageKey: string) => {
    const lead = await crm.lead(seller.token, { answers: { [field]: 'As asked' } });
    const deal = await crm.call(seller.token, 'post', `/crm/leads/${lead.id}/deals`, 201, { value: 5000 });
    await crm.call(seller.token, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey });
    return { leadId: lead.id as string, dealId: deal.id as string };
  };

  // Not it.each: the test kit gives only plain tests their access to the database.
  for (const [pack, field, stageKey] of [['retail', 'brand_wanted', 'visit'], ['wholesale', 'shop_type', 'sample'], ['manufacturing', 'material', 'specification']] as const) it(`sets up a ${pack} shop that works from lead to customer`, async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, seller } = await demo();
    expect((await platformOf(crm)('get', '', 200)).packs).toEqual(PACK_LIST);
    expect(await use(crm, pack)).toEqual({ kept: [] });
    const { leadId, dealId } = await sell(crm, seller, field, stageKey);
    expect(await crm.call(seller.token, 'get', `/crm/deals/${dealId}`, 200)).toMatchObject({ stageKey });
    await crm.call(seller.token, 'patch', `/crm/leads/${leadId}`, 200, { budget: 75000, neededBy: '2027-01-15' });
    expect(await crm.call(seller.token, 'post', `/crm/leads/${leadId}/convert`, 200, {})).toMatchObject({ statusKey: 'converted', customerId: expect.any(String), answers: { [field]: 'As asked' } });
  });

  it('keeps the shop’s own changes when another pack is used', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm } = await demo();
    await use(crm, 'retail', (setup) => ({ fields: setup.fields.map((one) => (one.key === 'exchange' ? { ...one, label: 'Old item taken back' } : one)) }));
    const { kept } = await use(crm, 'wholesale');
    expect(kept).toEqual([]);
    const { live } = await platformOf(crm)('get', '', 200);
    const field = (key: string) => live.document.fields.find((one: Json) => one.key === key);
    expect(field('exchange')).toMatchObject({ label: 'Old item taken back', active: true });
    expect(field('brand_wanted')).toMatchObject({ active: false });
    expect(field('credit_days')).toMatchObject({ active: true });
    await platformOf(crm)('post', '/apply-pack', 404, { document: live.document, pack: 'nothing' });
  });

  it('takes a setup back with one action, and loses no lead or deal', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, seller } = await demo();
    // Going back brings the features of that version too, so deals are on before the pack.
    await crm.publish({ features: { ...STARTER_SETUP.features, deals: true } });
    await use(crm, 'manufacturing', (setup) => ({ hidden: [...setup.hidden, { key: 'material', roles: ['SALES'] }] }));
    const owner = crm.owner.token;
    const lead = await crm.lead(owner, { answers: { material: 'Steel' } });
    const deal = await crm.call(owner, 'post', `/crm/leads/${lead.id}/deals`, 201, { value: 5000 });
    await crm.call(owner, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey: 'specification' });

    await platformOf(crm)('post', '/go-back', 200, { version: 1, reason: 'The wrong kind of business' });

    const { live } = await platformOf(crm)('get', '', 200);
    expect(live.document).toMatchObject({ pack: 'retail_starter', packVersion: 1 });
    expect(live.document.fields.find((one: Json) => one.key === 'material')).toMatchObject({ active: false });
    // What was hidden stays hidden, should the field be switched on again.
    expect(live.document.hidden).toEqual([{ key: 'material', roles: ['SALES'] }]);
    expect((await crm.call(owner, 'get', `/crm/leads/${lead.id}`, 200)).id).toBe(lead.id);
    expect((await crm.call(owner, 'get', '/crm/leads', 200)).items.map((one: Json) => one.id)).toContain(lead.id);
    expect(await crm.call(owner, 'get', `/crm/deals/${deal.id}`, 200)).toMatchObject({ stageKey: 'specification' });
    // A stage with deals in it is still on the board, though it is off.
    const column = (await crm.call(owner, 'get', '/crm/deals/board', 200)).stages.find((one: Json) => one.key === 'specification');
    expect(column).toMatchObject({ active: false, count: 1 });
    await crm.call(owner, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey: 'quoted' });
    await crm.lead(seller.token);
  });
});
