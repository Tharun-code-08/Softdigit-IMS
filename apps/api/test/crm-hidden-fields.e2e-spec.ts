import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** A field hidden from a role is in nothing that role reads, and nothing it writes (#1097). */
describe('hidden fields (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let lead: Json;
  jest.setTimeout(240_000);

  /** The values and the name of what is hidden. None of them may reach Priya. */
  const SECRET = /87654|Zinc coated|Margin asked/;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    const { companyId } = crm.owner;
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
      crm.prisma.systemSetting.create({ data: { key: rolePermissionsKey(companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write', 'crm_lead:export'] } } }),
    );
    await crm.publish({
      features: STARTER_SETUP.features,
      fields: [{ key: 'margin', label: 'Margin asked', type: 'text', choices: [], active: true }, { key: 'colour', label: 'Colour', type: 'text', choices: [], active: true }],
      hidden: [{ key: 'margin', roles: ['SALES'] }, { key: 'budget', roles: ['SALES'] }],
    });
    priya = await crm.person('Priya');
    const made = await crm.lead(crm.owner.token, { name: 'Ravi Kumar', budget: 87654, answers: { margin: 'Zinc coated', colour: 'Blue' }, owner: undefined });
    lead = await crm.call(crm.owner.token, 'post', `/crm/leads/${made.id}/owner`, 200, { ownerId: priya.id });
  });
  afterAll(async () => { if (app) await app.close(); });

  it('shows the owner everything', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).toMatchObject({ budget: '87654', answers: { margin: 'Zinc coated', colour: 'Blue' } });
  });

  it('leaves them out of the lead, the lists, the report records, the file and the setup', async () => {
    if (!E2E_DB_ENABLED) return;
    const one = await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(one).toMatchObject({ budget: null, answers: { colour: 'Blue' } });
    expect(one.questions.map((question: Json) => question.key)).not.toContain('budget');
    const paths = [`/crm/leads/${lead.id}`, '/crm/leads', '/crm/leads/board', '/crm/my-day', '/crm/reports/sources/records?row=walk_in&column=added', '/crm/setup'];
    for (const path of paths) expect([path, JSON.stringify(await crm.call(priya.token, 'get', path, 200))]).not.toEqual([path, expect.stringMatching(SECRET)]);
    const file = (await crm.send(priya.token, 'get', '/crm/leads/export').expect(200)).text;
    expect(file).toContain('Ravi Kumar');
    expect(file).toContain('Colour');
    expect(file).not.toMatch(SECRET);
    expect(file).not.toContain('Budget');
    expect((await crm.call(priya.token, 'get', '/crm/setup', 200)).hiddenFields.sort()).toEqual(['budget', 'margin']);
  });

  it('checks each type of field, works out a calculated one, and hides it with what it reads', async () => {
    if (!E2E_DB_ENABLED) return;
    const field = (key: string, label: string, type: string, formula?: string) => ({ key, label, type, choices: [], active: true, ...(formula ? { formula } : {}) });
    await crm.publish({
      features: STARTER_SETUP.features,
      fields: [field('margin', 'Margin asked', 'text'), field('colour', 'Colour', 'text'), field('cost', 'Cost', 'money'), field('mail', 'Their email', 'email'), field('phone_two', 'Second phone', 'phone'), field('site', 'Website', 'link'), field('gain', 'Gain', 'calculated', 'budget - cost'), field('twice', 'Twice the cost', 'calculated', 'cost * 2')],
      hidden: [{ key: 'margin', roles: ['SALES'] }, { key: 'budget', roles: ['SALES'] }],
    });
    for (const answers of [{ cost: '1.234' }, { mail: 'nobody' }, { phone_two: '12' }, { site: 'javascript:alert(1)' }, { gain: 1 }]) await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 400, { answers });
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { cost: '7654.5', mail: 'A@Example.com', phone_two: '+91 98765-43210', site: 'https://ravi.example' } });
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).answers).toMatchObject({ cost: 7654.5, mail: 'a@example.com', phone_two: '+919876543210', gain: 79999.5, twice: 15309 });
    const seen = (await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200)).answers;
    expect(seen).toMatchObject({ cost: 7654.5, twice: 15309 });
    expect(seen).not.toHaveProperty('gain');
    expect((await crm.send(priya.token, 'get', '/crm/leads/export').expect(200)).text).not.toMatch(/Gain|79999/);
    expect((await crm.send(crm.owner.token, 'get', '/crm/leads/export').expect(200)).text).toContain('79999.5');
    // A formula that reads something that is not a number field is refused before it is published.
    await expect(crm.publish({ features: STARTER_SETUP.features, fields: [field('colour', 'Colour', 'text'), field('bad', 'Bad', 'calculated', 'colour * 2')] })).rejects.toThrow();
  });

  it('sorts and narrows by the value as a number or a day, and never by a hidden field', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({
      features: STARTER_SETUP.features,
      fields: [{ key: 'seats', label: 'Seats', type: 'number', choices: [], active: true }, { key: 'visit', label: 'Visit on', type: 'date', choices: [], active: true }],
      hidden: [{ key: 'seats', roles: ['SALES'] }],
    });
    const lead2 = (name: string, seats: number | null, visit: string) => crm.lead(crm.owner.token, { name, budget: seats === null ? undefined : seats * 10, answers: { ...(seats === null ? {} : { seats }), visit } });
    await lead2('Seats twenty', 20, '2027-01-05');
    await lead2('Seats hundred', 100, '2027-02-05');
    await lead2('Seats unknown', null, '2027-03-05');
    const names = async (query: string) => (await crm.call(crm.owner.token, 'get', `/crm/leads?q=Seats&${query}`, 200)).items.map((one: Json) => one.name);
    expect(await names('sort=seats&order=asc')).toEqual(['Seats twenty', 'Seats hundred', 'Seats unknown']);
    expect(await names('sort=seats&order=desc')).toEqual(['Seats hundred', 'Seats twenty', 'Seats unknown']);
    expect(await names('sort=budget&order=asc&limit=1&page=2')).toEqual(['Seats hundred']);
    expect(await names('by=seats&min=50&sort=seats')).toEqual(['Seats hundred']);
    expect(await names('by=visit&max=2027-02-05&sort=visit&order=asc')).toEqual(['Seats twenty', 'Seats hundred']);
    for (const query of ['by=seats&min=1', 'sort=seats', 'sort=budget']) await crm.call(priya.token, 'get', `/crm/leads?${query}`, query === 'sort=budget' ? 200 : 403);
    for (const query of ['sort=colour', 'by=seats&min=many', 'by=visit&min=soon']) await crm.call(crm.owner.token, 'get', `/crm/leads?${query}`, 400);
    const file = (await crm.send(crm.owner.token, 'get', '/crm/leads/export?q=Seats&sort=seats&order=asc').expect(200)).text;
    expect(file.indexOf('Seats twenty')).toBeLessThan(file.indexOf('Seats hundred'));
  });

  it('takes a person, a product or a file of the lead, and shows their names', async () => {
    if (!E2E_DB_ENABLED) return;
    const field = (key: string, label: string, type: string) => ({ key, label, type, choices: [], active: true });
    await crm.publish({ features: STARTER_SETUP.features, fields: [field('helper', 'Helper', 'person'), field('wants', 'Wants', 'product'), field('drawing', 'Drawing', 'file')] });
    const { companyId } = crm.owner;
    const product = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => crm.prisma.product.create({ data: { companyId, productCode: 'CH-9', description: 'Office chair', uom: 'NOS', category: 'Chairs', purchasePrice: 100, sellingPrice: 150 } }));
    const nobody = '00000000-0000-4000-8000-000000000009';
    for (const answers of [{ helper: nobody }, { wants: nobody }, { drawing: nobody }, { helper: 'Priya' }]) await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 400, { answers });
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { helper: priya.id, wants: product.id } });
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).refs).toEqual({ helper: { name: expect.stringContaining('Priya') }, wants: { name: 'CH-9 · Office chair' } });
    const file = (await crm.send(crm.owner.token, 'get', '/crm/leads/export').expect(200)).text;
    expect(file).toContain('CH-9 · Office chair');
    expect(file).not.toContain(product.id);
  });

  it('refuses to write them, and leaves what is there', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const body of [{ budget: 1 }, { answers: { margin: 'x' } }]) expect(await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 403, body)).toMatchObject({ code: 'FIELD_HIDDEN' });
    await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { colour: 'Red' } });
    expect(await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).toMatchObject({ budget: '87654', answers: { margin: 'Zinc coated', colour: 'Red' } });
  });
});
