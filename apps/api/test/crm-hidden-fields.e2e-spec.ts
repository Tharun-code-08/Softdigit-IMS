import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const field = (key: string, label: string, type: CrmSetup['fields'][number]['type'], formula?: string): CrmSetup['fields'][number] => ({ key, label, type, choices: [], active: true, ...(formula ? { formula } : {}) });
const forSales = (...keys: string[]): CrmSetup['hidden'] => keys.map((key) => ({ key, roles: ['SALES'] }));

/**
 * A company's own fields: hidden from a role they are in nothing that role reads or writes, each type is checked, and
 * the list sorts and narrows by them (#1097). Each story has a company of its own, because a published field cannot be
 * taken out of a setup again.
 */
describe('a company\'s own fields (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });
  afterAll(async () => { if (app) await app.close(); });

  /** A company whose Sales may also export and import, with Priya in it. */
  async function company(changes: Partial<CrmSetup>): Promise<{ crm: CrmCompany; priya: Person }> {
    const crm = await crmCompany(app);
    const { companyId } = crm.owner;
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
      crm.prisma.systemSetting.create({ data: { key: rolePermissionsKey(companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write', 'crm_lead:export', 'crm_lead:import'] } } }),
    );
    await crm.publish({ features: STARTER_SETUP.features, ...changes });
    return { crm, priya: await crm.person('Priya') };
  }

  const leadFor = async (crm: CrmCompany, owner: Person, more: Json): Promise<Json> => {
    const made = await crm.lead(crm.owner.token, { owner: undefined, ...more });
    return crm.call(crm.owner.token, 'post', `/crm/leads/${made.id}/owner`, 200, { ownerId: owner.id });
  };

  it('leaves a hidden field out of everything the role reads, and refuses to write it', async () => {
    if (!E2E_DB_ENABLED) return;
    // The values and the name of what is hidden. None of them may reach Priya.
    const SECRET = /87654|Zinc coated|Margin asked/;
    const { crm, priya } = await company({ fields: [field('margin', 'Margin asked', 'text'), field('colour', 'Colour', 'text')], hidden: forSales('margin', 'budget') });
    const lead = await leadFor(crm, priya, { budget: 87654, answers: { margin: 'Zinc coated', colour: 'Blue' } });
    // The owner changes them, so the history has a line about them, and plans a follow-up, so "my day" has the lead.
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 200, { budget: 87654.5, answers: { margin: 'Zinc coated twice' } });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${lead.id}/follow-ups`, 200, { dueAt: new Date().toISOString() });
    const owners = () => crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(await owners()).toMatchObject({ budget: '87654.5', answers: { margin: 'Zinc coated twice', colour: 'Blue' } });

    const one = await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(one).toMatchObject({ budget: null, answers: { colour: 'Blue' } });
    expect(one.questions.map((question: Json) => question.key)).not.toContain('budget');
    for (const path of [`/crm/leads/${lead.id}`, '/crm/leads', '/crm/leads/board', '/crm/my-day', '/crm/reports/sources/records?row=walk_in&column=added', `/crm/leads/check?phone=${lead.phone}&shopId=${crm.shopA}`, '/crm/setup']) {
      const answer = JSON.stringify(await crm.call(priya.token, 'get', path, 200));
      expect([path, answer]).not.toEqual([path, expect.stringMatching(SECRET)]);
      // Not empty: the lead is really in it.
      if (path !== '/crm/setup' && !path.startsWith('/crm/reports')) expect([path, answer]).toEqual([path, expect.stringContaining('Ravi Kumar')]);
    }
    const history = JSON.stringify((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200)).timeline);
    expect(history).toContain('CHANGED');
    expect(history).not.toMatch(/margin|budget/);
    await crm.call(priya.token, 'post', '/crm/leads', 403, { name: 'Meena', phone: '9812300000', need: 'Desk', sourceKey: 'walk_in', owner: 'me', shopId: crm.shopA, budget: 5 });
    // A file with a budget column writes into it, so it is refused too.
    const columns = { columns: ['name', 'phone', 'budget'], shopId: crm.shopA, sourceKey: 'walk_in', owner: 'none', agreed: 'enquiry', proof: 'Stand', known: 'add', key: randomUUID() };
    let upload = crm.send(priya.token, 'post', '/crm/imports').attach('file', Buffer.from('Name,Phone,Budget\nAsha,9810000001,500'), 'list.csv');
    for (const [key, value] of Object.entries(columns)) upload = upload.field(key, typeof value === 'string' ? value : JSON.stringify(value));
    expect((await upload.expect(403)).body.error).toMatchObject({ code: 'FIELD_HIDDEN' });
    const file = (await crm.send(priya.token, 'get', '/crm/leads/export').expect(200)).text;
    expect(file).toContain('Ravi Kumar');
    expect(file).toContain('Colour');
    expect(file).not.toMatch(SECRET);
    expect(file).not.toContain('Budget');
    expect((await crm.call(priya.token, 'get', '/crm/setup', 200)).hiddenFields.sort()).toEqual(['budget', 'margin']);
    expect((await crm.call(priya.token, 'get', '/crm/setup', 200)).document.automations).toEqual([]);

    for (const body of [{ budget: 1 }, { answers: { margin: 'x' } }]) expect(await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 403, body)).toMatchObject({ code: 'FIELD_HIDDEN' });
    await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { colour: 'Red' } });
    expect(await owners()).toMatchObject({ budget: '87654.5', answers: { margin: 'Zinc coated twice', colour: 'Red' } });
  });

  it('checks each type of field, works out a calculated one, and hides it with what it reads', async () => {
    if (!E2E_DB_ENABLED) return;
    const fields = [field('cost', 'Cost', 'money'), field('mail', 'Their email', 'email'), field('phone_two', 'Second phone', 'phone'), field('site', 'Website', 'link'), field('gain', 'Gain', 'calculated', 'budget - cost'), field('twice', 'Twice the cost', 'calculated', 'cost * 2')];
    const { crm, priya } = await company({ fields, hidden: forSales('budget') });
    const lead = await leadFor(crm, priya, { budget: 87654 });
    for (const answers of [{ cost: '1.234' }, { mail: 'nobody' }, { phone_two: '12' }, { site: 'javascript:alert(1)' }, { gain: 1 }]) await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 400, { answers });
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { cost: '7654.5', mail: 'A@Example.com', phone_two: '+91 98765-43210', site: 'https://ravi.example' } });
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).answers).toMatchObject({ cost: 7654.5, mail: 'a@example.com', phone_two: '+919876543210', gain: 79999.5, twice: 15309 });
    const seen = (await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200)).answers;
    expect(seen).toMatchObject({ cost: 7654.5, twice: 15309 });
    expect(seen).not.toHaveProperty('gain');
    // With the point: a made-up phone number can have the same digits.
    expect((await crm.send(priya.token, 'get', '/crm/leads/export').expect(200)).text).not.toMatch(/Gain|79999\.5/);
    expect((await crm.send(crm.owner.token, 'get', '/crm/leads/export').expect(200)).text).toContain('79999.5');
    // A formula that reads something that is not a number field is refused before it is published.
    await expect(crm.publish({ features: STARTER_SETUP.features, fields: [...fields, field('bad', 'Bad', 'calculated', 'mail * 2')] })).rejects.toThrow(/not a number field/);
  });

  it('sorts and narrows by the value as a number or a day, and never by a hidden field', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya } = await company({ fields: [field('seats', 'Seats', 'number'), field('visit', 'Visit on', 'date'), field('double', 'Double', 'calculated', 'seats * 2')], hidden: forSales('seats') });
    const add = (name: string, seats: number | null, visit: string) => crm.lead(crm.owner.token, { name, budget: seats === null ? undefined : seats * 10, answers: { ...(seats === null ? {} : { seats }), visit } });
    await add('Seats twenty', 20, '2027-01-05');
    await add('Seats hundred', 100, '2027-02-05');
    await add('Seats unknown', null, '2027-03-05');
    const names = async (query: string) => (await crm.call(crm.owner.token, 'get', `/crm/leads?q=Seats&${query}`, 200)).items.map((one: Json) => one.name);
    expect(await names('sort=seats&order=asc')).toEqual(['Seats twenty', 'Seats hundred', 'Seats unknown']);
    expect(await names('sort=seats&order=desc')).toEqual(['Seats hundred', 'Seats twenty', 'Seats unknown']);
    expect(await names('sort=budget&order=asc&limit=1&page=2')).toEqual(['Seats hundred']);
    expect(await names('sort=budget&order=desc')).toEqual(['Seats hundred', 'Seats twenty', 'Seats unknown']);
    expect(await names('by=seats&min=50&sort=seats')).toEqual(['Seats hundred']);
    expect(await names('by=seats&max=50&sort=seats')).toEqual(['Seats twenty']);
    expect(await names('by=double&min=50&sort=seats')).toEqual(['Seats hundred']);
    expect(await names('by=budget&min=200&max=200')).toEqual(['Seats twenty']);
    expect(await names('by=visit&max=2027-02-05&sort=visit&order=asc')).toEqual(['Seats twenty', 'Seats hundred']);
    expect(await names('by=needed_by&min=2020-01-01')).toEqual([]);
    expect(await names('by=created&min=2020-01-01&max=2099-01-01&sort=seats&order=asc')).toHaveLength(3);
    for (const [query, status] of [['by=seats&min=1', 403], ['sort=seats', 403], ['by=double&min=1', 403], ['sort=budget', 200]] as const) await crm.call(priya.token, 'get', `/crm/leads?${query}`, status);
    for (const query of ['sort=colour', 'by=seats&min=many', 'by=visit&min=soon']) await crm.call(crm.owner.token, 'get', `/crm/leads?${query}`, 400);
    const file = (await crm.send(crm.owner.token, 'get', '/crm/leads/export?q=Seats&sort=seats&order=asc').expect(200)).text;
    expect(file.indexOf('Seats twenty')).toBeLessThan(file.indexOf('Seats hundred'));
  });

  it('gives a role its own lead page, which brings no hidden field back', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya } = await company({ fields: [field('margin', 'Margin asked', 'text')], hidden: forSales('margin'), layouts: [{ role: 'SALES', cards: ['need', 'comments'] }] });
    const seen = await crm.call(priya.token, 'get', '/crm/setup', 200);
    expect(seen.pageCards).toEqual(['need', 'comments']);
    expect(JSON.stringify(seen.document.fields)).not.toContain('margin');
    expect((await crm.call(crm.owner.token, 'get', '/crm/setup', 200)).pageCards).toBeNull();
    await expect(crm.publish({ fields: [field('margin', 'Margin asked', 'text'), field('drawing', 'Drawing', 'file')], hidden: forSales('drawing') })).rejects.toThrow(/cannot be hidden/);
    await expect(crm.publish({ layouts: [{ role: 'SALES', cards: ['need', 'need'] }] })).rejects.toThrow(/listed twice/);
  });

  it('takes a person, a product or a file of the lead, and shows their names', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya } = await company({ fields: [field('helper', 'Helper', 'person'), field('wants', 'Wants', 'product'), field('drawing', 'Drawing', 'file')] });
    const lead = await leadFor(crm, priya, {});
    const { companyId } = crm.owner;
    const product = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
      crm.prisma.product.create({ data: { companyId, productCode: 'CH-9', description: 'Office chair', uom: 'NOS', category: 'Chairs', purchasePrice: 100, sellingPrice: 150 } }),
    );
    const nobody = '00000000-0000-4000-8000-000000000009';
    for (const answers of [{ helper: nobody }, { wants: nobody }, { drawing: nobody }, { helper: 'Priya' }]) await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 400, { answers });
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { helper: priya.id, wants: product.id } });
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).refs).toEqual({ helper: { name: expect.stringContaining('Priya') }, wants: { name: 'CH-9 · Office chair' } });
    const file = (await crm.send(crm.owner.token, 'get', '/crm/leads/export').expect(200)).text;
    expect(file).toContain('CH-9 · Office chair');
    expect(file).not.toContain(product.id);
  });
});
