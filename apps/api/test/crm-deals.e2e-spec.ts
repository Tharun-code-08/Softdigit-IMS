import { randomUUID } from 'node:crypto';
import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DealsController } from '../src/modules/crm/deals/deals.controller';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const on = { ...STARTER_SETUP.features, deals: true };
const NEVER = '00000000-0000-4000-8000-00000000000a';

/** Every route that names a deal or a lead, with a body that passes the checks of the form. */
const ONE: Record<string, { path: (ids: Json) => string; body?: Json }> = {
  'GET deals/:id': { path: (ids) => `/crm/deals/${ids.dealId}` },
  'GET leads/:id/deals': { path: (ids) => `/crm/leads/${ids.leadId}/deals` },
  'POST leads/:id/deals': { path: (ids) => `/crm/leads/${ids.leadId}/deals`, body: {} },
  'PATCH deals/:id': { path: (ids) => `/crm/deals/${ids.dealId}`, body: { title: 'Mine now' } },
  'POST deals/:id/stage': { path: (ids) => `/crm/deals/${ids.dealId}/stage`, body: { stageKey: 'won' } },
  'POST deals/:id/owner': { path: (ids) => `/crm/deals/${ids.dealId}/owner`, body: { ownerId: null } },
  'PUT deals/:id/contacts/:contactId': { path: (ids) => `/crm/deals/${ids.dealId}/contacts/${NEVER}`, body: { role: 'PAYS' } },
  'DELETE deals/:id/contacts/:contactId': { path: (ids) => `/crm/deals/${ids.dealId}/contacts/${NEVER}` },
  'POST deals/:id/quotations': { path: (ids) => `/crm/deals/${ids.dealId}/quotations`, body: {} },
  'POST deals/:id/quotations/:quotationId/send': { path: (ids) => `/crm/deals/${ids.dealId}/quotations/${NEVER}/send`, body: {} },
};
const LISTS: Record<string, string> = { 'GET deals': '/crm/deals?closed=true&q=Secret', 'GET deals/board': '/crm/deals/board' };

describe('CRM deals (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: on });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
  });
  afterAll(async () => { if (app) await app.close(); });

  const deal = (as: string, leadId: string, body: Json = {}, status = 201) => crm.call(as, 'post', `/crm/leads/${leadId}/deals`, status, body);
  const move = (as: string, id: string, body: Json, status = 200) => crm.call(as, 'post', `/crm/deals/${id}/stage`, status, body);
  const read = (as: string, id: string, status = 200) => crm.call(as, 'get', `/crm/deals/${id}`, status);
  const column = async (as: string, key: string) => (await crm.call(as, 'get', '/crm/deals/board', 200)).stages.find((one: Json) => one.key === key);

  it('knows every route of the deals', () => {
    const verbs = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.PUT]: 'PUT', [RequestMethod.DELETE]: 'DELETE' } as Record<number, string>;
    const proto = DealsController.prototype as unknown as Record<string, object>;
    const routes = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, proto[name])).map((name) => `${verbs[Reflect.getMetadata(METHOD_METADATA, proto[name])]} ${Reflect.getMetadata(PATH_METADATA, proto[name])}`);
    // Prices name a person, not a deal. Tested in crm-own-fields.
    expect(routes.sort()).toEqual([...Object.keys(ONE), ...Object.keys(LISTS), 'POST deals/prices'].sort());
  });

  it('is refused on every route while the feature is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const off = await crmCompany(app);
    await off.publish({ features: { ...STARTER_SETUP.features, deals: false } });
    const ids = { dealId: NEVER, leadId: NEVER };
    for (const [route, { path, body }] of Object.entries(ONE)) expect(await off.call(off.owner.token, route.toLowerCase().split(' ')[0] as 'get', path(ids), 403, body)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    for (const path of Object.values(LISTS)) await off.call(off.owner.token, 'get', path, 403);
  });

  it('makes a deal from a lead without typing anything twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Ravi Kumar', organisation: 'Kumar Traders', need: '20 office chairs' });
    const made = await deal(priya.token, lead.id, { items: [{ productId: crm.owner.productId, quantity: 20, price: 1500 }], expectedOn: '2027-02-01' });
    expect(made).toMatchObject({
      title: '20 office chairs', pipelineKey: 'sales', stageKey: 'new', stageKind: 'OPEN', value: '30000', expectedOn: '2027-02-01',
      leadId: lead.id, owner: { id: priya.id }, shop: { id: crm.shopA }, contact: { name: 'Ravi Kumar', organisation: 'Kumar Traders' },
      items: [{ productId: crm.owner.productId, quantity: '20', price: '1500' }],
    });
    expect(made.items[0].name.length).toBeGreaterThan(0);
    expect(made.events).toEqual([expect.objectContaining({ type: 'CREATED', stageName: 'New', actor: 'Priya' })]);
    expect((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}/deals`, 200)).map((one: Json) => one.id)).toEqual([made.id]);
    expect((await crm.call(priya.token, 'get', '/crm/deals?q=Kumar', 200)).items.map((one: Json) => one.id)).toContain(made.id);
    expect((await column(priya.token, 'new')).deals.map((one: Json) => one.id)).toContain(made.id);

    const changed = await crm.call(priya.token, 'patch', `/crm/deals/${made.id}`, 200, { value: 28000, items: [{ productId: crm.owner.productId, quantity: 10 }] });
    expect(changed).toMatchObject({ value: '28000', items: [{ quantity: '10', price: null }] });
    expect(changed.events.at(-1)).toMatchObject({ type: 'CHANGED' });
  });

  it('keeps a worth that was agreed when the products change, and follows them when it was their sum', async () => {
    if (!E2E_DB_ENABLED) return;
    const items = (quantity: number) => ({ items: [{ productId: crm.owner.productId, quantity, price: 100 }] });
    const summed = await deal(priya.token, (await crm.lead(priya.token)).id, items(2));
    expect(await crm.call(priya.token, 'patch', `/crm/deals/${summed.id}`, 200, items(3))).toMatchObject({ value: '300' });
    const agreed = await deal(priya.token, (await crm.lead(priya.token)).id, { value: 180, ...items(2) });
    expect(await crm.call(priya.token, 'patch', `/crm/deals/${agreed.id}`, 200, items(3))).toMatchObject({ value: '180' });
  });

  it('asks for a shop and an open lead, and for a product of this company', async () => {
    if (!E2E_DB_ENABLED) return;
    const nowhere = await crm.lead(crm.owner.token, { shopId: null, owner: 'rule' });
    expect((await deal(crm.owner.token, nowhere.id, {}, 400)).code).toBe('NO_SHOP');
    const closed = await crm.lead(priya.token);
    await crm.call(priya.token, 'post', `/crm/leads/${closed.id}/status`, 200, { statusKey: 'lost', reason: 'Gone elsewhere' });
    expect((await deal(priya.token, closed.id, {}, 400)).code).toBe('LEAD_CLOSED');
    const lead = await crm.lead(priya.token);
    await deal(priya.token, lead.id, { items: [{ productId: NEVER, quantity: 1 }] }, 400);
    await deal(priya.token, lead.id, { pipelineKey: 'nope' }, 400);
  });

  it('moves between stages, asks why a sale was lost, and opens again', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await deal(priya.token, (await crm.lead(priya.token)).id, { value: 5000 });
    expect(await move(priya.token, made.id, { stageKey: 'quoted' })).toMatchObject({ stageKey: 'quoted', stageKind: 'OPEN', closedAt: null });
    expect((await move(priya.token, made.id, { stageKey: 'lost' }, 400)).code).toBe('LOST_REASON');
    await move(priya.token, made.id, { stageKey: 'lost', lostReason: 'nope' }, 400);
    const lost = await move(priya.token, made.id, { stageKey: 'lost', lostReason: 'price', lostNote: 'Wanted it for less' });
    expect(lost).toMatchObject({ stageKind: 'LOST', lostReason: 'price', lostNote: 'Wanted it for less' });
    expect(lost.closedAt).not.toBeNull();
    expect((await crm.call(priya.token, 'get', '/crm/deals', 200)).items.map((one: Json) => one.id)).not.toContain(made.id);
    expect((await crm.call(priya.token, 'get', '/crm/deals?closed=true', 200)).items.map((one: Json) => one.id)).toContain(made.id);
    expect(await move(priya.token, made.id, { stageKey: 'negotiation' })).toMatchObject({ stageKind: 'OPEN', lostReason: null, lostNote: null, closedAt: null });
    expect((await move(priya.token, made.id, { stageKey: 'won' })).closedAt).not.toBeNull();
    await move(priya.token, made.id, { stageKey: 'nope' }, 400);
    expect((await read(priya.token, made.id)).events.map((one: Json) => [one.type, one.stageName, one.fromStageKey])).toEqual([
      ['CREATED', 'New', null], ['STAGE', 'Quoted', 'new'], ['STAGE', 'Lost', 'quoted'], ['STAGE', 'Negotiation', 'lost'], ['STAGE', 'Won', 'negotiation'],
    ]);
  });

  it('keeps what a stage was called, and never loses a stage deals may stand in', async () => {
    if (!E2E_DB_ENABLED) return;
    const own = await crmCompany(app);
    await own.publish({ features: on });
    const made = await deal(own.owner.token, (await own.lead(own.owner.token)).id);
    const changed = (stages: CrmSetup['pipelines'][number]['stages']) => [{ ...STARTER_SETUP.pipelines[0]!, stages }];
    const stages = STARTER_SETUP.pipelines[0]!.stages;
    await own.publish({ features: on, pipelines: changed(stages.map((one) => (one.key === 'new' ? { ...one, name: 'Fresh', chance: 20 } : one))) });
    expect((await own.call(own.owner.token, 'get', `/crm/deals/${made.id}`, 200)).events[0]).toMatchObject({ stageName: 'New', chance: 10 });
    expect((await own.call(own.owner.token, 'get', '/crm/deals/board', 200)).stages[0]).toMatchObject({ key: 'new', name: 'Fresh', chance: 20, count: 1 });
    await expect(own.publish({ features: on, pipelines: changed(stages.filter((one) => one.key !== 'quoted')) })).rejects.toThrow(/stages: sales\.quoted/);
    await expect(own.publish({ features: on, pipelines: changed(stages.map((one) => (one.key === 'quoted' ? { ...one, kind: 'WON' as const, chance: 100 } : one))) })).rejects.toThrow(/keep their kind/);
    // A stage switched off takes no more deals, and shows the ones it has.
    await move(own.owner.token, made.id, { stageKey: 'quoted' });
    await own.publish({ features: on, pipelines: changed(stages.map((one) => (one.key === 'quoted' || one.key === 'negotiation' ? { ...one, active: false } : one))) });
    await move(own.owner.token, made.id, { stageKey: 'negotiation' }, 400);
    expect((await own.call(own.owner.token, 'get', '/crm/deals/board', 200)).stages.map((one: Json) => [one.key, one.count])).toEqual([['new', 0], ['quoted', 1], ['won', 0], ['lost', 0]]);
  });

  it('shows a deal only to those who may see it', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Secret Person', organisation: 'Secret Traders', need: 'Secret order' });
    const made = await deal(priya.token, lead.id, { value: 99111 });
    const ids = { dealId: made.id, leadId: lead.id };
    const other = await crmCompany(app);
    await other.publish({ features: on });
    for (const [route, { path, body }] of Object.entries(ONE)) {
      const method = route.toLowerCase().split(' ')[0] as 'get';
      for (const who of [arun.token, meera.token]) await crm.call(who, method, path(ids), 404, body);
      await other.call(other.owner.token, method, path(ids), 404, body);
    }
    for (const path of Object.values(LISTS)) {
      for (const who of [arun.token, meera.token]) expect(JSON.stringify(await crm.call(who, 'get', path, 200))).not.toMatch(/Secret|99111/);
      expect(JSON.stringify(await other.call(other.owner.token, 'get', path, 200))).not.toMatch(/Secret|99111/);
      expect(JSON.stringify(await crm.call(priya.token, 'get', path, 200))).toMatch(/Secret/);
      expect(JSON.stringify(await crm.call(crm.owner.token, 'get', path, 200))).toMatch(/Secret/);
    }
    // A colleague's deal is taken away only by who manages the shop.
    await crm.call(crm.owner.token, 'post', `/crm/deals/${made.id}/owner`, 200, { ownerId: arun.id });
    expect((await read(arun.token, made.id)).owner.id).toBe(arun.id);
    await crm.call(crm.owner.token, 'post', `/crm/deals/${made.id}/owner`, 400, { ownerId: meera.id });
  });

  it('gives the open deals along with the lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    const [open, done] = [await deal(priya.token, lead.id), await deal(priya.token, lead.id)];
    await move(priya.token, done.id, { stageKey: 'won' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${lead.id}/owner`, 200, { ownerId: arun.id });
    const moved = await read(crm.owner.token, open.id);
    expect(moved.owner.id).toBe(arun.id);
    expect(moved.events.at(-1)).toMatchObject({ type: 'CHANGED', data: { owner: 'Arun' } });
    expect((await read(crm.owner.token, done.id)).owner.id).toBe(priya.id);
  });

  it('keeps the deals when two people are merged', async () => {
    if (!E2E_DB_ENABLED) return;
    const [keep, gone] = [await crm.lead(priya.token, { name: 'Kept Kumar' }), await crm.lead(priya.token, { name: 'Gone Kumar' })];
    const made = await deal(priya.token, gone.id);
    await crm.call(crm.owner.token, 'post', '/crm/people/merge', 200, { keepId: keep.contactId, otherId: gone.contactId });
    expect((await read(priya.token, made.id)).contact).toMatchObject({ id: keep.contactId, name: 'Kept Kumar' });
  });

  it('keeps an imported lead that has a deal when the import is taken back', async () => {
    if (!E2E_DB_ENABLED) return;
    const csv = Buffer.from('Name,Phone,Need\n"Imported One","9822200001","Tables"\n"Imported Two","9822200002","Chairs"');
    const columns = ['name', 'phone', 'need'];
    const options = { columns, shopId: crm.shopA, sourceKey: 'exhibition', owner: 'none', agreed: 'enquiry', proof: 'Signed at our stand', known: 'add', key: randomUUID() };
    let req = crm.send(crm.owner.token, 'post', '/crm/imports').attach('file', csv, 'stand.csv');
    for (const [field, value] of Object.entries(options)) req = req.field(field, typeof value === 'string' ? value : JSON.stringify(value));
    const res = await req;
    expect(res.status).toBeLessThan(300);
    const batch = res.body.data ?? res.body;
    const lead = (await crm.call(crm.owner.token, 'get', '/crm/leads?q=Imported+One', 200)).items[0];
    await deal(crm.owner.token, lead.id);
    expect(await crm.call(crm.owner.token, 'post', `/crm/imports/${batch.id}/take-back`, 200)).toEqual({ removed: 1, kept: 1 });
  });
});
