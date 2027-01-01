import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { FollowUpReminders } from '../src/modules/crm/activities/follow-up-reminders.jobs';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';
import { settleRelay } from './helpers/relay';

const features = { ...STARTER_SETUP.features, deals: true };
const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const NEVER = '00000000-0000-4000-8000-00000000000a';

/** Tasks, and the work on a deal: comments, names in comments, people with a role, old and new values (#1171). */
describe('CRM tasks and deal work (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun, meera] = [] as unknown as Person[];
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
  });
  afterAll(async () => { if (app) await app.close(); });

  const call = (as: string, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const boss = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, status: number, body?: Json) => call(crm.owner.token, method, path, status, body);
  const task = (as: string, more: Json = {}, status = 201) => call(as, 'post', '/tasks', status, { title: 'Send samples', dueAt: soon(2), shopId: crm.shopA, ...more });
  const titles = async (as: string, query: string) => (await call(as, 'get', `/tasks?limit=100&${query}`, 200)).items.map((one: Json) => one.title);
  const noticesOf = async (who: Person, like: string) => { await settleRelay(app, crm.owner.companyId); return crm.prisma.notification.findMany({ where: { userId: who.id, title: { contains: like } } }); };

  it('a task is seen by whoever has it, whoever gave it, and the managers of the shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const title = `Collect cards ${randomUUID().slice(0, 6)}`;
    const made = await task(priya.token, { title, assigneeId: arun.id, note: 'At the fair' });
    expect(made).toMatchObject({ title, note: 'At the fair', repeat: 'NONE', doneAt: null, assignee: { id: arun.id }, createdBy: { id: priya.id }, about: null, mayDelete: true });
    expect(await titles(arun.token, 'of=mine')).toContain(title);
    expect(await titles(priya.token, 'of=mine')).not.toContain(title);
    expect(await titles(priya.token, 'of=given')).toContain(title);
    expect(await titles(crm.owner.token, 'of=all')).toContain(title);
    expect(await titles(meera.token, 'of=all')).not.toContain(title);
    const third = await crm.person('Kavi');
    expect(await titles(third.token, 'of=all')).not.toContain(title);
    await call(third.token, 'patch', `/tasks/${made.id}`, 404, { done: true });
    await call(meera.token, 'delete', `/tasks/${made.id}`, 404);
    // Only whoever made it, or a manager, deletes it.
    await call(arun.token, 'delete', `/tasks/${made.id}`, 403);
    expect(await noticesOf(arun, 'Priya gave you a task')).toHaveLength(1);

    await call(arun.token, 'patch', `/tasks/${made.id}`, 200, { done: true });
    expect(await titles(arun.token, 'of=mine')).not.toContain(title);
    expect(await titles(arun.token, 'of=mine&done=true')).toContain(title);
    await call(priya.token, 'delete', `/tasks/${made.id}`, 200);
  });

  it('only people who work in the shop get its tasks', async () => {
    if (!E2E_DB_ENABLED) return;
    await task(priya.token, { assigneeId: meera.id }, 400);
    await task(priya.token, { shopId: crm.shopB }, 403);
    const made = await task(priya.token);
    await call(priya.token, 'patch', `/tasks/${made.id}`, 400, { assigneeId: meera.id });
    expect((await call(priya.token, 'get', `/shops/${crm.shopA}/staff`, 200)).map((one: Json) => one.id)).toEqual(expect.arrayContaining([priya.id, arun.id]));
    await call(priya.token, 'get', `/shops/${crm.shopB}/staff`, 403);
  });

  it('a task on a record: only for who may see it, and a colleague is not told whom it is about', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Hidden Buyer' });
    await task(arun.token, { leadId: lead.id }, 404);
    await task(priya.token, { leadId: lead.id, contactId: lead.contactId }, 400);
    const made = await task(priya.token, { title: 'Pack the samples', leadId: lead.id, assigneeId: arun.id, shopId: undefined });
    expect(made).toMatchObject({ shop: { id: crm.shopA }, about: { kind: 'lead', id: lead.id, name: 'Hidden Buyer' } });
    expect(await titles(priya.token, `of=all&leadId=${lead.id}`)).toEqual(['Pack the samples']);
    const his = (await call(arun.token, 'get', '/tasks?limit=100', 200)).items.find((one: Json) => one.id === made.id);
    expect(his).toMatchObject({ title: 'Pack the samples', about: null });
    expect(JSON.stringify(await call(arun.token, 'get', '/my-day', 200))).not.toContain('Hidden Buyer');
    for (const on of [{ contactId: lead.contactId }, { organisationId: (await boss('post', '/organisations', 201, { name: `Firm ${randomUUID()}`, shopId: crm.shopA })).id }]) expect((await task(crm.owner.token, on)).about).toMatchObject({ id: Object.values(on)[0] });

    // In the Bin with its lead, and back with it.
    await boss('delete', `/leads/${lead.id}`, 200);
    expect(await titles(arun.token, 'of=mine')).not.toContain('Pack the samples');
    await boss('post', `/leads/${lead.id}/restore`, 200);
    expect(await titles(arun.token, 'of=mine')).toContain('Pack the samples');
  });

  it('a late task is in My day and the calendar, and reminds once; another time reminds again', async () => {
    if (!E2E_DB_ENABLED) return;
    const title = `Ring the printer ${randomUUID().slice(0, 6)}`;
    const made = await task(priya.token, { title, dueAt: soon(-0.02), assigneeId: arun.id });
    const day = (await call(arun.token, 'get', '/my-day', 200)).tasks;
    expect([...day.overdue, ...day.today].map((one: Json) => one.id)).toContain(made.id);
    expect(JSON.stringify((await call(arun.token, 'get', `/calendar?month=${made.dueAt.slice(0, 7)}`, 200)).tasks)).toContain(title);
    const reminders = app.get(FollowUpReminders);
    await reminders.run();
    await reminders.run();
    expect(await noticesOf(arun, `To do: ${title}`)).toHaveLength(1);
    await call(arun.token, 'patch', `/tasks/${made.id}`, 200, { dueAt: soon(-0.01) });
    await reminders.run();
    expect(await noticesOf(arun, `To do: ${title}`)).toHaveLength(2);
    await call(arun.token, 'patch', `/tasks/${made.id}`, 200, { dueAt: soon(-0.01), done: true });
    await reminders.run();
    expect(await noticesOf(arun, `To do: ${title}`)).toHaveLength(2);
  });

  it('a repeating task comes again once, and goes away when the tick is taken back', async () => {
    if (!E2E_DB_ENABLED) return;
    const title = `Weekly list ${randomUUID().slice(0, 6)}`;
    const made = await task(priya.token, { title, repeat: 'WEEKLY' });
    const open = async () => (await call(priya.token, 'get', '/tasks?limit=100', 200)).items.filter((one: Json) => one.title === title);
    // Ticked twice at the same moment: one next.
    await Promise.all([1, 2].map(() => call(priya.token, 'patch', `/tasks/${made.id}`, 200, { done: true })));
    const next = await open();
    expect(next).toHaveLength(1);
    expect(new Date(next[0].dueAt).getTime() - new Date(made.dueAt).getTime()).toBe(7 * 86_400_000);
    await call(priya.token, 'patch', `/tasks/${made.id}`, 200, { done: false });
    expect((await open()).map((one: Json) => one.id)).toEqual([made.id]);
  });

  // ── the work on a deal ────────────────────────────────────────────────────

  const dealOf = async (who: Person, more: Json = {}) => {
    const lead = await crm.lead(who.token, more);
    return { lead, deal: await call(who.token, 'post', `/leads/${lead.id}/deals`, 201, { title: 'Chairs' }) };
  };
  const comment = (as: string, path: string, body: string, status: number, more: Json = {}) => call(as, 'post', `${path}/comments`, status, { key: randomUUID(), body, ...more });

  it('a deal has comments under the rule of the deal, and a name in one tells that person', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lead, deal } = await dealOf(priya, { name: 'Named Buyer' });
    const head = { ...crm.owner.user, name: 'Owner', token: crm.owner.token } as Person;
    const key = randomUUID();
    const said = { key, mentions: [head.id] };
    await comment(priya.token, `/deals/${deal.id}`, '@Owner can you price this?', 201, said);
    await comment(priya.token, `/deals/${deal.id}`, '@Owner can you price this?', 201, said);
    const [notice, ...more] = await noticesOf(head, 'Priya named you: Named Buyer');
    expect(more).toEqual([]);
    expect(notice).toMatchObject({ type: 'CRM_MENTION', message: '@Owner can you price this?', deepLink: `/crm/deals/${deal.id}` });
    expect((await call(priya.token, 'get', `/deals/${deal.id}/comments`, 200)).map((one: Json) => one.body)).toEqual(['@Owner can you price this?']);
    for (const other of [arun, meera]) {
      await call(other.token, 'get', `/deals/${deal.id}/comments`, 404);
      await call(other.token, 'get', `/deals/${deal.id}/comments/people`, 404);
      await comment(other.token, `/deals/${deal.id}`, 'x', 404);
    }
    // Nobody is named who could not open the link: not a colleague whose deal it is not, nor another shop.
    const named = async (path: string) => (await call(priya.token, 'get', `${path}/comments/people`, 200)).map((one: Json) => one.id);
    for (const path of [`/deals/${deal.id}`, `/leads/${lead.id}`]) {
      expect(await named(path)).toEqual(expect.arrayContaining([priya.id, head.id]));
      for (const other of [arun, meera]) {
        expect(await named(path)).not.toContain(other.id);
        expect(await comment(priya.token, path, '@x', 400, { mentions: [other.id] })).toMatchObject({ code: 'CANNOT_OPEN' });
      }
    }
    // Where everybody of a shop sees all leads, a colleague is named and can open it.
    await crm.publish({ features, shopSeesAll: true });
    expect(await named(`/leads/${lead.id}`)).toContain(arun.id);
    await comment(priya.token, `/leads/${lead.id}`, '@Arun', 201, { mentions: [arun.id] });
    const [told] = await noticesOf(arun, 'Priya named you: Named Buyer');
    await call(arun.token, 'get', told!.deepLink!.replace('/crm', ''), 200);
    await crm.publish({ features, shopSeesAll: false });

    await boss('delete', `/deals/${deal.id}`, 200);
    await call(priya.token, 'get', `/deals/${deal.id}/comments`, 404);
    await boss('post', `/deals/${deal.id}/restore`, 200);
    expect(await call(priya.token, 'get', `/deals/${deal.id}/comments`, 200)).toHaveLength(1);
    await crm.publish({ features: { ...features, comments: false } });
    await call(priya.token, 'get', `/deals/${deal.id}/comments`, 403);
    await crm.publish({ features });
  });

  it('several people have a say in a deal, and whoever works the deal sees them', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lead, deal } = await dealOf(priya, { name: 'Main Buyer' });
    const payer = await call(priya.token, 'post', '/people', 201, { name: 'The Payer', shopId: crm.shopA });
    const put = (contactId: string, role: string, status = 200, as = priya.token) => call(as, 'put', `/deals/${deal.id}/contacts/${contactId}`, status, { role });
    await put(payer.id, 'PAYS');
    const now = await put(lead.contactId, 'DECIDES');
    expect(now.people).toEqual([expect.objectContaining({ id: payer.id, name: 'The Payer', role: 'PAYS', main: false }), expect.objectContaining({ id: lead.contactId, role: 'DECIDES', main: true })]);
    expect((await call(priya.token, 'get', `/people/${payer.id}`, 200)).parts.deals).toMatchObject({ total: 1, items: [{ id: deal.id }] });
    await put(NEVER, 'PAYS', 404);
    await put((await boss('post', '/people', 201, { name: 'Elsewhere', shopId: crm.shopB })).id, 'PAYS', 404, crm.owner.token);
    await put(payer.id, 'PAYS', 404, arun.token);
    await put(payer.id, 'BOSS', 400);
    // Given to a colleague: he sees the people of his deal.
    await call(arun.token, 'get', `/people/${payer.id}`, 404);
    await boss('post', `/deals/${deal.id}/owner`, 200, { ownerId: arun.id });
    await call(arun.token, 'get', `/people/${payer.id}`, 200);
    // Two who are the same person: one stays, with its own role.
    const twin = await boss('post', '/people', 201, { name: 'The Payer again', shopId: crm.shopA });
    await put(twin.id, 'USES', 200, crm.owner.token);
    await task(crm.owner.token, { title: 'Ask the twin', contactId: twin.id });
    await boss('post', '/people/merge', 200, { keepId: payer.id, otherId: twin.id });
    expect((await boss('get', `/deals/${deal.id}`, 200)).people.filter((one: Json) => one.id !== lead.contactId)).toEqual([expect.objectContaining({ id: payer.id, role: 'PAYS' })]);
    expect(await titles(crm.owner.token, `of=all&contactId=${payer.id}`)).toEqual(['Ask the twin']);
    await call(arun.token, 'delete', `/deals/${deal.id}/contacts/${payer.id}`, 200);
    expect((await call(arun.token, 'get', `/deals/${deal.id}`, 200)).people).toHaveLength(1);
  });

  it('the history tells the old and the new value', async () => {
    if (!E2E_DB_ENABLED) return;
    const { lead, deal } = await dealOf(priya, { budget: 50000, city: 'Chennai' });
    const changed = await call(priya.token, 'patch', `/leads/${lead.id}`, 200, { budget: 80000, city: 'Madurai', need: lead.need });
    expect(changed.timeline.find((one: Json) => one.type === 'CHANGED').data).toMatchObject({ changes: expect.arrayContaining([{ field: 'budget', from: '50000', to: 80000 }, { field: 'city', from: 'Chennai', to: 'Madurai' }]) });
    expect(changed.timeline.find((one: Json) => one.type === 'CHANGED').data.changes).toHaveLength(2);
    const worth = await call(priya.token, 'patch', `/deals/${deal.id}`, 200, { value: 900, items: [{ productId: crm.owner.productId, quantity: 2, price: 450 }] });
    expect(worth.events.at(-1).data.changes).toEqual(expect.arrayContaining([{ field: 'items', from: null, to: expect.stringMatching(/ × 2$/) }, { field: 'value', from: null, to: '900' }]));
    await boss('post', `/leads/${lead.id}/owner`, 200, { ownerId: arun.id });
    expect((await call(arun.token, 'get', `/leads/${lead.id}`, 200)).timeline.find((one: Json) => one.type === 'OWNER').data).toMatchObject({ from: 'Priya', to: 'Arun' });
  });

  it('another system reads and writes tasks, people and companies with a key, and no more than the key may', async () => {
    if (!E2E_DB_ENABLED) return;
    await setModule(app, crm.owner, 'api-access', true);
    const keyOf = async (permissions: string[]) => (await crm.call(crm.owner.token, 'post', '/api-access/keys', 201, { name: 'Other system', permissions })).key as string;
    const [reads, writes] = [await keyOf(['crm_lead:read']), await keyOf(['crm_lead:read', 'crm_lead:write'])];
    const ask = async (key: string, method: 'get' | 'post', path: string, status: number, body?: Json) => {
      const sent = request(app.getHttpServer())[method](`/api/v1/crm${path}`).set('X-Api-Key', key);
      const res = await (body ? sent.send(body) : sent);
      expect({ path, status: res.status }).toEqual({ path, status });
      return res.body.data;
    };
    const person = await ask(writes, 'post', '/people', 201, { name: 'From Outside', phone: '9822200011', shopId: crm.shopA });
    const company = await ask(writes, 'post', '/organisations', 201, { name: 'Outside Traders', shopId: crm.shopA });
    const task = await ask(writes, 'post', '/tasks', 201, { title: 'From outside', dueAt: soon(20), shopId: crm.shopA });
    expect(await ask(reads, 'get', `/people/${person.id}`, 200)).toMatchObject({ name: 'From Outside' });
    expect(await ask(reads, 'get', `/organisations/${company.id}`, 200)).toMatchObject({ name: 'Outside Traders' });
    expect(JSON.stringify(await ask(reads, 'get', '/tasks?of=all', 200))).toContain(task.id);
    await ask(reads, 'post', '/tasks', 403, { title: 'Not allowed', dueAt: soon(20), shopId: crm.shopA });
  });
});
