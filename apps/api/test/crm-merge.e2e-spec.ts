import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const features = { ...STARTER_SETUP.features, deals: true, comments: true, meetings: true };

/** Two leads, or two deals, that are one (#1176). */
describe('merging leads and deals (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features, shopSeesAll: false });
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => { if (app) await app.close(); });

  const boss = (method: 'get' | 'post' | 'delete' | 'patch', path: string, status: number, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  const mine = (method: 'get' | 'post' | 'patch' | 'put', path: string, status: number, body?: Json) => crm.call(priya.token, method, `/crm${path}`, status, body);
  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const phone = () => `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  /** Two leads of one person, both Priya's. */
  async function two(one: Json = {}, other: Json = {}) {
    const number = phone();
    const first = await crm.lead(priya.token, { name: 'Twice Here', phone: number, need: 'Chairs', ...one });
    const made = await crm.lead(priya.token, { name: 'Twice Here', phone: number, need: 'Chairs and a table', ...other });
    expect(made.id).not.toBe(first.id);
    return [first, made];
  }

  it('what people did goes to the lead that stays, and nothing that stands there is overwritten', async () => {
    if (!E2E_DB_ENABLED) return;
    const [keep, other] = await two({ budget: 5000 }, { budget: 9000, quantity: '12', neededBy: '2027-08-01' });
    await mine('post', `/leads/${other.id}/notes`, 200, { note: 'Wants teak' });
    await mine('post', `/leads/${other.id}/labels`, 200, { label: 'Urgent' });
    await mine('post', `/leads/${other.id}/comments`, 201, { key: randomUUID(), body: 'Ask about delivery' });
    const task = await mine('post', '/tasks', 201, { title: 'Send photos', dueAt: '2027-12-01T04:30:00.000Z', leadId: other.id });
    const deal = await mine('post', `/leads/${other.id}/deals`, 201, { title: 'Table deal' });
    const meeting = await mine('post', '/meetings', 201, { title: 'Look at wood', startsAt: '2027-12-02T04:30:00.000Z', minutes: 30, leadId: other.id });

    expect(await boss('post', '/leads/merge', 200, { keepId: keep.id, otherId: other.id })).toEqual({ id: keep.id });
    const now = await mine('get', `/leads/${keep.id}`, 200);
    expect(now).toMatchObject({ need: 'Chairs', quantity: '12', neededBy: '2027-08-01', labels: ['Urgent'], otherLeads: [] });
    expect(Number(now.budget)).toBe(5000);
    expect(JSON.stringify(now.timeline)).toContain('Wants teak');
    expect(now.timeline.find((one: Json) => one.type === 'LEADS_MERGED').data).toMatchObject({ kept: true, need: 'Chairs and a table' });
    expect((await mine('get', `/leads/${keep.id}/comments`, 200)).map((one: Json) => one.body)).toEqual(['Ask about delivery']);
    expect((await mine('get', `/leads/${keep.id}/deals`, 200)).map((one: Json) => one.id)).toEqual([deal.id]);
    expect(await db(() => crm.prisma.crmTask.findUniqueOrThrow({ where: { id: task.id }, select: { leadId: true } }))).toEqual({ leadId: keep.id });
    expect(await db(() => crm.prisma.crmMeeting.findUniqueOrThrow({ where: { id: meeting.id }, select: { leadId: true } }))).toEqual({ leadId: keep.id });
    // The other waits in the Bin.
    await boss('get', `/leads/${other.id}`, 404);
    expect((await boss('get', '/bin?of=leads&limit=100', 200)).items.map((one: Json) => one.id)).toContain(other.id);
  });

  it('two colleagues had a card each of one person: what moves stands on the card of the lead that stays', async () => {
    if (!E2E_DB_ENABLED) return;
    const number = phone();
    const keep = await crm.lead(priya.token, { name: 'Ours Both', phone: number });
    const other = await crm.lead(arun.token, { name: 'Ours Both', phone: number });
    expect(other.contactId).not.toBe(keep.contactId);
    const deal = await crm.call(arun.token, 'post', `/crm/leads/${other.id}/deals`, 201, { title: 'Sofa deal' });
    expect((await boss('get', `/leads/${keep.id}`, 200)).otherLeads.map((one: Json) => one.id)).toEqual([other.id]);
    await boss('post', '/leads/merge', 200, { keepId: keep.id, otherId: other.id });
    expect(await db(() => crm.prisma.crmDeal.findUniqueOrThrow({ where: { id: deal.id }, select: { leadId: true, contactId: true } }))).toEqual({ leadId: keep.id, contactId: keep.contactId });
  });

  it('only whoever manages the shop merges, only leads of one person, and never away from a customer', async () => {
    if (!E2E_DB_ENABLED) return;
    const [keep, other] = await two();
    await mine('post', '/leads/merge', 403, { keepId: keep.id, otherId: other.id });
    await crm.call(arun.token, 'post', '/crm/deals/merge', 403, { keepId: keep.id, otherId: other.id });
    await boss('post', '/leads/merge', 400, { keepId: keep.id, otherId: keep.id });
    const stranger = await crm.lead(priya.token, { name: 'Somebody Else', phone: phone() });
    expect(await boss('post', '/leads/merge', 409, { keepId: keep.id, otherId: stranger.id })).toMatchObject({ code: 'TWO_PEOPLE' });
    const company = await crmCompany(app);
    await company.call(company.owner.token, 'post', '/crm/leads/merge', 404, { keepId: keep.id, otherId: other.id });
    await db(() => crm.prisma.crmLead.update({ where: { id: other.id }, data: { statusKey: 'converted', statusKind: 'CONVERTED' } }));
    expect(await boss('post', '/leads/merge', 400, { keepId: keep.id, otherId: other.id })).toMatchObject({ message: 'This lead became a customer. Keep that one' });
    await boss('post', '/leads/merge', 200, { keepId: other.id, otherId: keep.id });
  });

  it('two open deals of one customer become one', async () => {
    if (!E2E_DB_ENABLED) return;
    const [lead, second] = await two();
    const keep = await mine('post', `/leads/${lead.id}/deals`, 201, { title: 'Chairs' });
    const other = await mine('post', `/leads/${second.id}/deals`, 201, { title: 'Chairs again', items: [{ productId: crm.owner.productId, quantity: 2, price: 100 }], expectedOn: '2027-09-01' });
    await mine('put', `/deals/${other.id}/contacts/${lead.contactId}`, 200, { role: 'PAYS' });
    await mine('post', `/deals/${other.id}/comments`, 201, { key: randomUUID(), body: 'Same sale' });
    await boss('post', '/deals/merge', 200, { keepId: keep.id, otherId: other.id });
    const now = await mine('get', `/deals/${keep.id}`, 200);
    expect(now).toMatchObject({ title: 'Chairs', expectedOn: '2027-09-01', items: [{ productId: crm.owner.productId }], people: [{ id: lead.contactId, role: 'PAYS' }] });
    expect(Number(now.value)).toBe(200);
    expect(now.events.at(-1)).toMatchObject({ type: 'DEALS_MERGED', data: { from: 'Chairs again' } });
    expect(await mine('get', `/deals/${keep.id}/comments`, 200)).toMatchObject([{ body: 'Same sale' }]);
    await boss('get', `/deals/${other.id}`, 404);

    const stranger = await crm.lead(priya.token, { name: 'Another Customer', phone: phone() });
    const theirs = await mine('post', `/leads/${stranger.id}/deals`, 201, { title: 'Theirs' });
    expect(await boss('post', '/deals/merge', 409, { keepId: keep.id, otherId: theirs.id })).toMatchObject({ code: 'TWO_PEOPLE' });
    const won = (await boss('get', '/setup', 200)).document.pipelines[0].stages.find((one: Json) => one.kind === 'WON').key;
    await boss('post', `/deals/${keep.id}/stage`, 200, { stageKey: won });
    const late = await mine('post', `/leads/${lead.id}/deals`, 201, { title: 'Late' });
    expect(await boss('post', '/deals/merge', 400, { keepId: late.id, otherId: keep.id })).toMatchObject({ message: expect.stringContaining('Only open deals are merged') });
  });
});
