import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { resolveRequestUser } from '../src/common/auth/membership-resolver';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

/** What was still open after the first part of #1091: switches per feature, teams, comments, the AI assistant. */
describe('CRM features, teams, comments and the assistant (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let lena: Person;
  let meera: Person;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await setModule(app, crm.owner, 'crm-groups', true);
    [priya, arun, lena, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Lena'), await crm.person('Meera', crm.shopB)];
  });
  afterAll(async () => { if (app) await app.close(); });

  const features = (off: Partial<CrmSetup['features']>) => crm.publish({ features: { ...STARTER_SETUP.features, ...off } });
  const say = (as: string, leadId: string, body: string, status = 201) => crm.call(as, 'post', `/crm/leads/${leadId}/comments`, status, { body, key: randomUUID() });

  describe('switches', () => {
    it.each<[keyof CrmSetup['features'], 'get' | 'post', string]>([
      ['export', 'get', '/crm/leads/export'],
      ['dashboard', 'get', '/crm/dashboard'],
      ['import', 'get', '/crm/imports'],
      ['import', 'post', `/crm/imports/${randomUUID()}/take-back`],
      ['quotations', 'get', '/crm/leads/:id/quotations'],
      ['comments', 'get', '/crm/leads/:id/comments'],
    ])('%s off: %s %s is refused, the rest of the CRM goes on', async (feature, method, path) => {
      if (!E2E_DB_ENABLED) return;
      const lead = await crm.lead(crm.owner.token);
      await features({ [feature]: false });
      expect(await crm.call(crm.owner.token, method, path.replace(':id', lead.id), 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
      await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200);
      await features({});
      await crm.call(crm.owner.token, method, path.replace(':id', lead.id), path.includes('take-back') ? 404 : 200);
    });

    it('a setup that was published before there were switches has everything on', async () => {
      if (!E2E_DB_ENABLED) return;
      const old = await crmCompany(app);
      const { features: _none, ...document } = STARTER_SETUP;
      await old.prisma.crmSetupVersion.create({ data: { companyId: old.owner.companyId, version: 1, state: 'PUBLISHED', publishedAt: new Date(), document } });
      expect((await old.call(old.owner.token, 'get', '/crm/setup', 200)).document.features).toEqual(STARTER_SETUP.features);
      await old.call(old.owner.token, 'get', '/crm/dashboard', 200);
    });

    it('the shop owner cannot turn them', async () => {
      if (!E2E_DB_ENABLED) return;
      const { version } = await crm.call(crm.owner.token, 'get', '/crm/setup', 200);
      await crm.call(crm.owner.token, 'patch', '/crm/setup', 403, { version, changes: { features: { ...STARTER_SETUP.features, export: false } } });
    });
  });

  describe('teams', () => {
    const node = (body: Json, status = 201, as = crm.owner.token) => crm.call(as, 'post', '/crm/sales-persons', status, body);

    it('the leader of a team sees and works the leads of its people, in shops where the leader works', async () => {
      if (!E2E_DB_ENABLED) return;
      const lead = await crm.lead(priya.token, { need: 'Team order' });
      const elsewhere = await crm.lead(meera.token, { need: 'Other shop', shopId: crm.shopB });
      await crm.call(lena.token, 'get', `/crm/leads/${lead.id}`, 404);

      const south = await node({ name: 'South', isGroup: true, userId: lena.id });
      const chennai = await node({ name: 'Chennai', isGroup: true, parentId: south.id });
      const seller = await node({ name: 'Priya', userId: priya.id, parentId: chennai.id });
      await node({ name: 'Meera', userId: meera.id, parentId: south.id });

      expect((await crm.call(lena.token, 'get', '/crm/leads?q=Team', 200)).items.map((one: Json) => one.id)).toEqual([lead.id]);
      expect((await crm.call(lena.token, 'post', `/crm/leads/${lead.id}/notes`, 200, { note: 'I called them too' })).manages).toBe(false);
      // Not the other way round, not for a colleague beside, and not in a shop where Lena does not work.
      const own = await crm.lead(lena.token, { need: 'Leader order' });
      await crm.call(priya.token, 'get', `/crm/leads/${own.id}`, 404);
      await crm.call(arun.token, 'get', `/crm/leads/${lead.id}`, 404);
      await crm.call(lena.token, 'get', `/crm/leads/${elsewhere.id}`, 404);
      // Handing out leads stays with the managers.
      await crm.call(lena.token, 'post', `/crm/leads/${lead.id}/owner`, 403, { ownerId: lena.id });
      // My day is one's own work.
      expect(JSON.stringify(await crm.call(lena.token, 'get', '/crm/my-day', 200))).not.toContain('Team order');

      await crm.call(crm.owner.token, 'patch', `/crm/sales-persons/${seller.id}`, 200, { parentId: null });
      await crm.call(lena.token, 'get', `/crm/leads/${lead.id}`, 404);
    });

    it('nobody opens leads to a leader, or to themselves, without the right to see them all', async () => {
      if (!E2E_DB_ENABLED) return;
      // A role that keeps customers and their trees, and sees no leads of others.
      const keeper = await crm.person('Keeper');
      const nodes = await crm.call(crm.owner.token, 'get', '/crm/sales-persons', 200);
      const south = nodes.find((one: Json) => one.name === 'South');
      const { CrmGroupsService } = await import('../src/modules/crm-groups/crm-groups.service');
      const service = app.get(CrmGroupsService, { strict: false });
      const user = { id: keeper.id, email: 'k', role: 'MANAGER', shopId: null, companyId: crm.owner.companyId, permissions: ['shop:read', 'shop:write'] } as never;
      const as = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
      await expect(as(() => service.update(user, 'salesPerson', south.id, { userId: keeper.id } as never))).rejects.toThrow('sees the leads of all shops');
      await expect(as(() => service.create(user, 'salesPerson', { name: 'Arun', userId: arun.id, parentId: south.id } as never))).rejects.toThrow('sees the leads of all shops');
      // Two changes that open nothing alone, sent at the same moment: a leader for an empty team, and a person into it.
      for (let i = 0; i < 3; i += 1) {
        const empty = await as(() => service.create(user, 'salesPerson', { name: `Empty ${i}`, isGroup: true } as never));
        const loose = await as(() => service.create(user, 'salesPerson', { name: `Loose ${i}`, userId: arun.id } as never));
        const both = await Promise.allSettled([
          as(() => service.update(user, 'salesPerson', empty.id, { userId: keeper.id } as never)),
          as(() => service.update(user, 'salesPerson', loose.id, { parentId: empty.id } as never)),
        ]);
        expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
      }
      // What opens nothing is theirs to change.
      await as(() => service.create(user, 'salesPerson', { name: 'North', isGroup: true } as never));
      await as(() => service.update(user, 'salesPerson', south.id, { name: 'South India' } as never));
    });
  });

  describe('comments', () => {
    it('whoever sees the lead reads and writes them; when the lead goes, so does the access', async () => {
      if (!E2E_DB_ENABLED) return;
      const lead = await crm.lead(priya.token);
      const said = await say(priya.token, lead.id, 'Wants teak');
      expect(said).toMatchObject({ body: 'Wants teak', author: { name: 'Priya' }, canDelete: true });
      await say(crm.owner.token, lead.id, 'Give 5 percent');
      expect((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}/comments`, 200)).map((one: Json) => [one.author.name, one.canDelete])).toEqual([['Priya', true], [expect.any(String), false]]);
      await crm.call(crm.owner.token, 'post', `/crm/leads/${lead.id}/owner`, 200, { ownerId: arun.id });
      await crm.call(priya.token, 'get', `/crm/leads/${lead.id}/comments`, 404);
      expect(await crm.call(arun.token, 'get', `/crm/leads/${lead.id}/comments`, 200)).toHaveLength(2);
    });

    it('a list that is taken back keeps the leads with comments, also when a comment comes at that moment', async () => {
      if (!E2E_DB_ENABLED) return;
      const file = Buffer.from(['Name,Phone,Need', ...Array.from({ length: 6 }, (_, i) => `Person ${i},98100000${String(i).padStart(2, '0')},Need ${i}`)].join('\n'));
      const fields = { columns: ['name', 'phone', 'need'], shopId: crm.shopA, sourceKey: 'exhibition', owner: 'none', agreed: 'enquiry', proof: 'Stand', known: 'add', key: randomUUID() };
      let req = crm.send(crm.owner.token, 'post', '/crm/imports').attach('file', file, 'list.csv');
      for (const [key, value] of Object.entries(fields)) req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value));
      const batch = (await req).body.data;
      expect(batch).toMatchObject({ added: 6 });
      const leads = await crm.prisma.crmLead.findMany({ where: { importId: batch.id }, orderBy: { need: 'asc' }, select: { id: true } });
      await say(crm.owner.token, leads[0].id, 'He came back to the stand');

      const comment = (id: string) => crm.send(crm.owner.token, 'post', `/crm/leads/${id}/comments`).send({ body: 'At once', key: randomUUID() });
      const [took, ...late] = await Promise.all([crm.call(crm.owner.token, 'post', `/crm/imports/${batch.id}/take-back`, 200), ...leads.slice(1).map((one) => comment(one.id))]);
      const left = new Set((await crm.prisma.crmLead.findMany({ where: { importId: batch.id }, select: { id: true } })).map((one) => one.id));
      expect(left.has(leads[0].id)).toBe(true);
      // Each comment was either kept with its lead, or refused because the lead was gone. Never written for nothing.
      late.forEach((res, i) => expect({ status: res.status, there: left.has(leads[i + 1].id) }).toEqual(res.status === 201 ? { status: 201, there: true } : { status: 404, there: false }));
      expect(took.removed + left.size).toBe(6);
    });
  });

  describe('the AI assistant', () => {
    // A company of its own: a plan has only so many users.
    beforeAll(async () => {
      if (!E2E_DB_ENABLED) return;
      crm = await crmCompany(app);
      [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    });
    const inCompany = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    /** The person as the assistant has them: from their membership, without the rights of a route. */
    const asked = async (who: { id: string }) => (await resolveRequestUser(crm.prisma, await crm.prisma.user.findUniqueOrThrow({ where: { id: who.id }, include: { role: true } }), crm.owner.companyId))!;
    const names = async (who: { id: string }) => inCompany(async () => (await app.get(ToolRegistry, { strict: false }).offeredTo(await asked(who), {})).map((one) => one.name).filter((name) => /lead|follow_up/.test(name)).sort());
    const run = async (who: { id: string }, name: string, input: Json = {}): Promise<Json> => inCompany(async () => app.get(ToolRegistry, { strict: false }).get(name)!.handler({ user: await asked(who) }, input) as Promise<Json>);

    it('reads what the person may see, and nothing of a colleague', async () => {
      if (!E2E_DB_ENABLED) return;
      const lead = await crm.lead(priya.token, { name: 'Hidden Harish', need: 'Harish wants beds', followUpAt: '2026-01-04T10:00:00Z' });
      expect(await names(priya)).toEqual(['find_leads', 'lead_details', 'my_follow_ups']);
      expect(await run(priya, 'find_leads', { search: 'Harish' })).toMatchObject({ total: 1, leads: [{ id: lead.id, name: 'Hidden Harish', owner: 'Priya', page: `/crm/leads/${lead.id}` }] });
      expect(await run(priya, 'lead_details', { lead_id: lead.id })).toMatchObject({ need: 'Harish wants beds', stillUnknown: ['Budget given', 'Delivery date given'] });
      expect(await run(priya, 'my_follow_ups')).toMatchObject({ counts: { late: 1 }, late: [{ name: 'Hidden Harish' }] });
      expect(await run(priya, 'find_leads', { status: 'Nonsense' })).toMatchObject({ problem: expect.any(String), statuses: expect.arrayContaining(['Qualified']) });

      for (const other of [arun, meera]) {
        expect(await run(other, 'find_leads', { search: 'Harish', include_closed: true })).toMatchObject({ total: 0 });
        await expect(run(other, 'lead_details', { lead_id: lead.id })).rejects.toThrow('not found');
        expect(JSON.stringify(await run(other, 'my_follow_ups'))).not.toContain('Harish');
      }
    });

    it('a role that is kept to nothing in one shop is kept from its leads here too', async () => {
      if (!E2E_DB_ENABLED) return;
      const both = await crm.person('Bala');
      await crm.lead(crm.owner.token, { name: 'Free Farida', need: 'Free lead', owner: undefined, shopId: crm.shopB });
      const viewer = await crm.prisma.role.findFirstOrThrow({ where: { name: 'WAREHOUSE_STAFF' } });
      await crm.prisma.userShopAccess.create({ data: { companyId: crm.owner.companyId, userId: both.id, shopId: crm.shopB, roleId: viewer.id } });
      expect(await run(both, 'find_leads', { search: 'Farida' })).toMatchObject({ total: 0 });
    });

    it('is not offered and refuses when the switch, the CRM or the right is off', async () => {
      if (!E2E_DB_ENABLED) return;
      await features({ assistant: false });
      expect(await names(priya)).toEqual([]);
      await expect(run(priya, 'find_leads')).rejects.toThrow('switched off');
      await features({});
      const store = await crm.person('Store', crm.shopA, 'WAREHOUSE_STAFF' as never);
      expect(await names(store)).toEqual([]);
      await setModule(app, crm.owner, 'crm', false);
      expect(await names(priya)).toEqual([]);
      for (const name of ['find_leads', 'lead_details', 'my_follow_ups']) await expect(run(priya, name, { lead_id: randomUUID() })).rejects.toThrow('not enabled');
      await setModule(app, crm.owner, 'crm', true);
    });
  });
});
