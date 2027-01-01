import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { settleRelay } from './helpers/relay';

const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

/** What the CRM pages of the phone app lean on: a step sent twice is taken once, and its notices (#1172). */
describe('CRM in the phone app (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun] = [] as unknown as Person[];
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: { ...STARTER_SETUP.features, deals: true } });
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => { if (app) await app.close(); });

  async function keyed(as: string, method: 'post' | 'patch', path: string, key: string, body: Json, status?: number): Promise<any> {
    const res = await crm.send(as, method, `/crm${path}`).set('X-Idempotency-Key', key).send(body);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status: status ?? expect.any(Number) });
    if (!status) expect(res.status).toBeLessThan(300);
    return res.status < 400 ? unwrap<any>(res.body) : (res.body.error ?? res.body);
  }
  const ofType = (lead: Json, type: string) => lead.timeline.filter((one: Json) => one.type === type);

  it('a lead is made once for each key, also when both sends arrive together and when its source was switched off since', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = randomUUID();
    const body = { name: 'Once Only', phone: '9844455566', need: 'A cupboard', sourceKey: 'exhibition', owner: 'me', shopId: crm.shopA };
    const [one, two] = await Promise.all([keyed(priya.token, 'post', '/leads', key, body), keyed(priya.token, 'post', '/leads', key, body)]);
    expect(two.id).toBe(one.id);
    await crm.publish({ sources: STARTER_SETUP.sources.map((source) => (source.key === 'exhibition' ? { ...source, active: false } : source)) });
    expect((await keyed(priya.token, 'post', '/leads', key, body)).id).toBe(one.id);
    await crm.publish({ sources: STARTER_SETUP.sources });
    expect(await crm.prisma.crmLead.count({ where: { companyId: crm.owner.companyId, contact: { name: 'Once Only' } } })).toBe(1);
    expect(await crm.call(priya.token, 'get', `/saves/${key}`, 200)).toEqual({ saved: true, kind: 'crm-lead', id: one.id });
    // Given away since: the same as on the first answer, and nothing about the lead.
    await crm.call(crm.owner.token, 'post', `/crm/leads/${one.id}/owner`, 200, { ownerId: arun.id });
    expect(await keyed(priya.token, 'post', '/leads', key, body)).toEqual({ id: one.id, givenAway: true });
  });

  it('a call, a note and a follow-up are written once for each key, and a lead that was closed since is no reason to refuse', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Steps' });
    const [call, note, plan, done] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const twice = async (method: 'post' | 'patch', path: string, key: string, body: Json) => {
      await Promise.all([keyed(priya.token, method, path, key, body), keyed(priya.token, method, path, key, body)]);
      return keyed(priya.token, method, path, key, body);
    };
    await twice('post', `/leads/${lead.id}/calls`, call, { outcome: 'CALL_BACK', note: 'Busy' });
    await twice('post', `/leads/${lead.id}/notes`, note, { note: 'Has two shops' });
    const planned = await twice('post', `/leads/${lead.id}/follow-ups`, plan, { dueAt: soon(30) });
    expect([ofType(planned, 'CALL'), ofType(planned, 'NOTE'), ofType(planned, 'FOLLOW_UP')].map((list) => list.length)).toEqual([1, 1, 1]);
    const followUp = ofType(planned, 'FOLLOW_UP')[0];
    await keyed(priya.token, 'patch', `/follow-ups/${followUp.id}`, done, { done: true });
    // Opened again by somebody, and then the old "done" arrives once more.
    await crm.call(crm.owner.token, 'patch', `/crm/follow-ups/${followUp.id}`, 200, { done: false });
    const after = await keyed(priya.token, 'patch', `/follow-ups/${followUp.id}`, done, { done: true });
    expect(ofType(after, 'FOLLOW_UP')[0].doneAt).toBeNull();

    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/status`, 200, { statusKey: 'lost', reason: 'Bought elsewhere' });
    expect(ofType(await keyed(priya.token, 'post', `/leads/${lead.id}/follow-ups`, plan, { dueAt: soon(30) }), 'FOLLOW_UP')).toHaveLength(1);
    await keyed(priya.token, 'post', `/leads/${lead.id}/follow-ups`, randomUUID(), { dueAt: soon(30) }, 400);
    // The same key on another lead would hide that nothing was written there.
    const other = await crm.lead(priya.token, { name: 'Another' });
    await keyed(priya.token, 'post', `/leads/${other.id}/calls`, call, { outcome: 'INTERESTED' }, 409);
    // And a colleague's key is not this person's, nor does it open the lead.
    await keyed(arun.token, 'post', `/leads/${lead.id}/notes`, note, { note: 'x' }, 404);
  });

  it('a call is told of later with the time it was made, never with one to come', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'No Signal', followUpAt: soon(-3) });
    const madeAt = soon(-2);
    await crm.call(crm.owner.token, 'post', `/crm/leads/${lead.id}/follow-ups`, 200, { dueAt: soon(-1) });
    const called = await keyed(priya.token, 'post', `/leads/${lead.id}/calls`, randomUUID(), { outcome: 'INTERESTED', madeAt });
    expect(ofType(called, 'CALL')[0].at).toBe(madeAt);
    // Of the two follow-ups only the one that was due by then is this call.
    expect(ofType(called, 'FOLLOW_UP').filter((one: Json) => one.doneAt).map((one: Json) => one.dueAt)).toEqual([lead.nextFollowUpAt]);
    const early = await keyed(priya.token, 'post', `/leads/${lead.id}/calls`, randomUUID(), { outcome: 'NO_ANSWER', madeAt: soon(5) });
    for (const one of ofType(early, 'CALL')) expect(new Date(one.at).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('a task is added and ticked once for each key: a repeating one does not come twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const [add, tick] = [randomUUID(), randomUUID()];
    const title = `Visit ${add.slice(0, 6)}`;
    const body = { title, dueAt: soon(2), repeat: 'DAILY', shopId: crm.shopA };
    const [one, two] = await Promise.all([keyed(priya.token, 'post', '/tasks', add, body), keyed(priya.token, 'post', '/tasks', add, body)]);
    expect(two.id).toBe(one.id);
    for (let i = 0; i < 2; i += 1) expect((await keyed(priya.token, 'patch', `/tasks/${one.id}`, tick, { done: true })).doneAt).not.toBeNull();
    expect(await crm.prisma.crmTask.count({ where: { companyId: crm.owner.companyId, title } })).toBe(2);
  });

  it('a stage that is sent again does not take the deal back from where it is now', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Mover' });
    const made = randomUUID();
    const deal = await keyed(priya.token, 'post', `/leads/${lead.id}/deals`, made, { title: 'Chairs', value: 5000 });
    expect((await keyed(priya.token, 'post', `/leads/${lead.id}/deals`, made, { title: 'Chairs', value: 5000 })).id).toBe(deal.id);
    expect(await crm.call(priya.token, 'get', `/crm/leads/${lead.id}/deals`, 200)).toHaveLength(1);
    const key = randomUUID();
    expect((await keyed(priya.token, 'post', `/deals/${deal.id}/stage`, key, { stageKey: 'quoted' })).stageKey).toBe('quoted');
    await crm.call(crm.owner.token, 'post', `/crm/deals/${deal.id}/stage`, 200, { stageKey: 'negotiation' });
    expect((await keyed(priya.token, 'post', `/deals/${deal.id}/stage`, key, { stageKey: 'quoted' })).stageKey).toBe('negotiation');
    // A refused one leaves its key free: the same press works once what was missing is there.
    const again = randomUUID();
    await keyed(priya.token, 'post', `/deals/${deal.id}/stage`, again, { stageKey: 'lost' }, 400);
    expect((await keyed(priya.token, 'post', `/deals/${deal.id}/stage`, again, { stageKey: 'lost', lostReason: 'price' })).stageKind).toBe('LOST');
  });

  it('its notices are listed for a build with the CRM pages, and no more once the CRM is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(crm.owner.token, { name: 'For Arun', owner: arun.id });
    await settleRelay(app, crm.owner.companyId);
    const inbox = async (capabilities?: string) => {
      const ask = (path: string) => {
        const sent = crm.send(arun.token, 'get', path);
        return capabilities === undefined ? sent : sent.set({ 'X-Client': 'mobile-app', 'X-Device-Id': 'crm-phone-of-arun', 'X-Client-Capabilities': capabilities });
      };
      const list = unwrap<Json>((await ask('/notifications?limit=50').expect(200)).body);
      const unread = unwrap<Json>((await ask('/notifications/unread/count').expect(200)).body).count;
      return { links: (Array.isArray(list) ? list : list.data).map((one: Json) => one.deepLink), unread };
    };
    const link = `/crm/leads/${lead.id}`;
    const website = await inbox();
    expect(website.links).toContain(link);
    expect(await inbox('onboarding,hr,crm')).toEqual(website);
    expect(await inbox('onboarding,hr')).toEqual({ links: [], unread: 0 });

    await setModule(app, crm.owner, 'crm', false);
    expect(await inbox('onboarding,hr,crm')).toEqual({ links: [], unread: 0 });
    await setModule(app, crm.owner, 'crm', true);
    expect(await inbox('onboarding,hr,crm')).toEqual(website);
  });
});
