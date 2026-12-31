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

  it('refuses to write them, and leaves what is there', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const body of [{ budget: 1 }, { answers: { margin: 'x' } }]) expect(await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 403, body)).toMatchObject({ code: 'FIELD_HIDDEN' });
    await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { answers: { colour: 'Red' } });
    expect(await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200)).toMatchObject({ budget: '87654', answers: { margin: 'Zinc coated', colour: 'Red' } });
  });
});
