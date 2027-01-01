import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FollowUpReminders } from '../src/modules/crm/activities/follow-up-reminders.jobs';
import type { Automation, Step } from '../src/modules/crm/automations/automation.schema';
import { AUTOMATION_QUEUE } from '../src/modules/crm/automations/automation.jobs';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { BinService } from '../src/modules/crm/bin/bin.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';

const DAY = 86_400_000;
const features = { ...STARTER_SETUP.features, deals: true, automations: true };

/** Deleting, taking back and changing many at once (#1171). */
describe('the Bin and many at once (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // The program's own round, every half minute, would take a run at the moment this looks at it.
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).pause();
    crm = await crmCompany(app);
    await crm.publish({ features });
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
    // Something to sell, for the order.
    const receipt = await crm.call(crm.owner.token, 'post', '/goods-receipts', 201, { grDate: todayDateString(), shopId: crm.shopA, supplierName: 'Stock Supplier', items: [grLineItem({ productId: crm.owner.productId, storageLocationId: crm.owner.storageLocationId, quantity: 100, purchaseRate: 60 })] });
    await crm.call(crm.owner.token, 'post', `/goods-receipts/${receipt.id}/post`, 201);
  });
  afterAll(async () => {
    if (!app) return;
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).resume();
    await app.close();
  });

  const boss = (method: 'get' | 'post' | 'delete' | 'patch', path: string, status: number, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const deal = (leadId: string, more: Json = {}) => crm.call(priya.token, 'post', `/crm/leads/${leadId}/deals`, 201, { title: `Deal ${randomUUID().slice(0, 6)}`, ...more });
  const move = (id: string, stageKey: string, more: Json = {}) => boss('post', `/deals/${id}/stage`, 200, { stageKey, ...more });
  const stage = async (kind: string): Promise<string> => (await boss('get', '/setup', 200)).document.pipelines[0].stages.find((one: Json) => one.kind === kind && one.active).key;
  const inBin = async (of: 'leads' | 'deals'): Promise<string[]> => (await boss('get', `/bin?of=${of}&limit=100`, 200)).items.map((one: Json) => one.id);
  const sweep = (days: number) => TenantContext.runWithSystemAccess(() => app.get(BinService, { strict: false }).sweep(new Date(Date.now() + days * DAY)));
  /** As if it had been deleted this many days ago. */
  const age = (ids: string[], days: number) => db(async () => {
    const at = new Date(Date.now() - days * DAY);
    await crm.prisma.crmLead.updateMany({ where: { id: { in: ids } }, data: { deletedAt: at } });
    await crm.prisma.crmDeal.updateMany({ where: { OR: [{ id: { in: ids } }, { leadId: { in: ids }, deletedAt: { not: null } }] }, data: { deletedAt: at } });
  });

  it('only whoever manages the shop deletes, restores and sees the Bin', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    await crm.call(priya.token, 'delete', `/crm/leads/${lead.id}`, 403);
    await crm.call(priya.token, 'get', '/crm/bin', 403);
    // Through the door for many, too.
    for (const kind of ['leads', 'deals']) for (const action of ['delete', 'restore']) await crm.call(priya.token, 'post', `/crm/${kind}/batch`, 403, { ids: [lead.id], action });
    await boss('delete', `/leads/${lead.id}`, 200);
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/restore`, 403);
    const other = await crmCompany(app);
    await other.call(other.owner.token, 'post', `/crm/leads/${lead.id}/restore`, 404);
    expect((await other.call(other.owner.token, 'get', '/crm/bin', 200)).items).toEqual([]);
  });

  it('rights count shop by shop, and seeing the whole company is no right to delete', async () => {
    if (!E2E_DB_ENABLED) return;
    const two = await crmCompany(app);
    const sell = ['crm_lead:read', 'crm_lead:write'];
    await crm.prisma.systemSetting.create({ data: { key: `role_permissions_v1:company:${two.owner.companyId}`, value: { SALES: [...sell, 'crm_lead:manage'], SHOP_USER: sell, ACCOUNTANT: [...sell, 'crm_lead:company'] } } });
    const [meera, sees] = [await two.person('Meera'), await two.person('Anil', two.shopA, 'ACCOUNTANT')];
    // Meera manages shop A, and only sells in shop B.
    const seller = await crm.prisma.role.upsert({ where: { name: 'SHOP_USER' }, update: {}, create: { name: 'SHOP_USER', permissions: [] } });
    await TenantContext.runWithSystemAccess(() => crm.prisma.userShopAccess.create({ data: { companyId: two.owner.companyId, userId: meera.id, shopId: two.shopB, roleId: seller.id } }));
    const [here, there] = [await two.lead(two.owner.token, { owner: 'rule' }), await two.lead(two.owner.token, { owner: 'rule', shopId: two.shopB })];

    await two.call(sees.token, 'get', `/crm/leads/${there.id}`, 200);
    await two.call(sees.token, 'delete', `/crm/leads/${there.id}`, 403);
    await two.call(sees.token, 'post', '/crm/leads/batch', 403, { ids: [here.id, there.id], action: 'delete' });

    await two.call(meera.token, 'get', `/crm/leads/${there.id}`, 200);
    await two.call(meera.token, 'delete', `/crm/leads/${there.id}`, 404);
    expect(await two.call(meera.token, 'post', '/crm/leads/batch', 200, { ids: [here.id, there.id], action: 'delete' })).toMatchObject({ done: 1, skipped: [{ id: there.id, reason: 'Only a manager deletes a lead' }] });
    await two.call(two.owner.token, 'delete', `/crm/leads/${there.id}`, 200);
    expect((await two.call(meera.token, 'get', '/crm/bin', 200)).items.map((one: Json) => one.id)).toEqual([here.id]);
    await two.call(meera.token, 'post', `/crm/leads/${there.id}/restore`, 404);
    expect(await two.call(meera.token, 'post', '/crm/leads/batch', 200, { ids: [here.id, there.id], action: 'restore' })).toMatchObject({ done: 1, skipped: [{ id: there.id, name: null, reason: 'This is not in the Bin' }] });
  });

  it('a deleted lead is nowhere, and comes back with its history and its reminder', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Vanishing Point', phone: '9700011122', organisation: 'Vanishing Traders', neededBy: '2027-06-01', followUpAt: new Date(Date.now() - 60_000).toISOString() });
    const quiet = await deal(lead.id, { title: 'Vanishing deal', expectedOn: '2027-06-02' });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/notes`, 200, { note: 'Likes teak' });
    const places = ['/leads?closed=true&limit=100&q=Vanishing', '/leads/board?q=Vanishing', '/leads/check?phone=9700011122', '/my-day', '/deals?closed=true&limit=100&q=Vanishing', '/deals/board?q=Vanishing', '/calendar?month=2027-06'];
    const everywhere = async () => Promise.all(places.map(async (path) => JSON.stringify(await crm.call(priya.token, 'get', `/crm${path}`, 200))));
    for (const said of (await everywhere()).slice(0, 6)) expect(said).toContain('Vanishing');

    expect(await boss('delete', `/leads/${lead.id}`, 409)).toMatchObject({ code: 'HAS_DEALS', message: 'This lead has 1 open deal' });
    await boss('delete', `/leads/${lead.id}?withDeals=false`, 409);
    await boss('delete', `/leads/${lead.id}?withDeals=true`, 200);
    for (const said of await everywhere()) expect(said).not.toContain('Vanishing');
    for (const path of [`/leads/${lead.id}`, `/deals/${quiet.id}`, `/leads/${lead.id}/comments`]) await boss('get', path, 404);
    await boss('patch', `/leads/${lead.id}`, 404, { need: 'x' });
    await boss('delete', `/leads/${lead.id}`, 404);
    expect((await crm.send(crm.owner.token, 'get', '/crm/leads/export?closed=true')).text).not.toContain('Vanishing');
    // The person stays: only the enquiry was deleted.
    expect((await boss('get', '/people?q=Vanishing', 200)).items).toMatchObject([{ name: 'Vanishing Point', leads: [] }]);
    const reminded = () => crm.prisma.notification.count({ where: { userId: priya.id, title: 'Follow up: Vanishing Point' } });
    await app.get(FollowUpReminders).run();
    await settleRelay(app, crm.owner.companyId);
    expect(await reminded()).toBe(0);

    expect((await boss('get', '/bin', 200)).items.find((one: Json) => one.id === lead.id)).toMatchObject({ name: 'Vanishing Point', text: '20 chairs', deletedBy: expect.any(String), goneOn: expect.any(String) });
    expect(await inBin('deals')).toContain(quiet.id);
    expect(await boss('post', `/deals/${quiet.id}/restore`, 409)).toMatchObject({ code: 'LEAD_IN_BIN' });
    await boss('post', `/leads/${lead.id}/restore`, 200);
    const back = await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(back.nextFollowUpAt).not.toBeNull();
    expect(back.timeline.map((one: Json) => one.type)).toEqual(expect.arrayContaining(['CREATED', 'NOTE', 'DELETED', 'RESTORED']));
    await crm.call(priya.token, 'get', `/crm/deals/${quiet.id}`, 200);
    await app.get(FollowUpReminders).run();
    await settleRelay(app, crm.owner.companyId);
    expect(await reminded()).toBe(1);
  });

  it('sales history stays, and a deal deleted by itself before does not come back with the lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const [lead, won, customer] = [await crm.lead(priya.token), await crm.lead(priya.token), await crm.lead(priya.token, { name: `Buyer ${randomUUID().slice(0, 6)}` })];
    const [before, along, lost] = [await deal(lead.id), await deal(lead.id), await deal(lead.id)];
    await move(lost.id, await stage('LOST'), { lostReason: 'price' });
    await boss('delete', `/deals/${before.id}`, 200);
    await boss('delete', `/leads/${lead.id}?withDeals=true`, 200);
    // A lost deal is a figure of a past month. It stays, without a way to the deleted lead.
    expect(await boss('get', `/deals/${lost.id}`, 200)).toMatchObject({ leadId: null, nextFollowUpAt: null });
    await boss('post', `/leads/${lead.id}/restore`, 200);
    expect((await boss('get', `/leads/${lead.id}/deals`, 200)).map((one: Json) => one.id).sort()).toEqual([along.id, lost.id].sort());
    await boss('post', `/deals/${before.id}/restore`, 200);

    const sold = await deal(won.id);
    await move(sold.id, await stage('WON'));
    await boss('delete', `/deals/${sold.id}`, 400);
    await boss('delete', `/leads/${won.id}?withDeals=true`, 400);
    await crm.call(priya.token, 'post', `/crm/leads/${customer.id}/convert`, 200, {});
    await boss('delete', `/leads/${customer.id}`, 400);
  });

  it('a waiting automation is stopped for good', async () => {
    if (!E2E_DB_ENABLED) return;
    const steps: Step[] = [{ kind: 'wait', minutes: 5, workingHours: false }, { kind: 'do', action: 'label', label: 'late' }];
    const waits: Automation = { key: 'waits', name: 'waits', active: true, trigger: { type: 'lead_created', to: '' }, when: [], steps, activeSince: null };
    await crm.publish({ automations: [waits] });
    const tick = (later: number) => app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + later));
    const lead = await crm.lead(priya.token);
    await tick(1_000);
    const runs = () => db(() => crm.prisma.crmAutomationRun.findMany({ where: { leadId: lead.id }, select: { state: true, reason: true } }));
    expect(await runs()).toMatchObject([{ state: 'WAITING' }]);
    await boss('delete', `/leads/${lead.id}`, 200);
    expect(await runs()).toEqual([{ state: 'STOPPED', reason: 'The lead was deleted' }]);
    await boss('post', `/leads/${lead.id}/restore`, 200);
    await tick(600_000);
    expect(await runs()).toHaveLength(1);
    expect((await boss('get', `/leads/${lead.id}`, 200)).labels).toEqual([]);
    await crm.publish({ automations: [] });
  });

  it('a deleted lead outlives the merge of its person, and a lead added again is a new one', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = '9700033344';
    const [keep, other] = [await crm.lead(priya.token, { name: 'Keep Me' }), await crm.lead(priya.token, { name: 'Other Me', phone })];
    await boss('delete', `/leads/${other.id}`, 200);
    const again = await crm.lead(priya.token, { name: 'Other Me', phone });
    expect(again.id).not.toBe(other.id);
    await boss('delete', `/leads/${again.id}`, 200);
    await boss('post', '/people/merge', 200, { keepId: keep.contactId, otherId: other.contactId });
    await boss('post', `/leads/${other.id}/restore`, 200);
    expect(await boss('get', `/leads/${other.id}`, 200)).toMatchObject({ name: 'Keep Me' });
  });

  it('after 30 days it is removed for good, with the person nobody knows anything else about', async () => {
    if (!E2E_DB_ENABLED) return;
    const promotion = { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] };
    const [alone, stopped, sells, fresh] = [await crm.lead(priya.token), await crm.lead(priya.token, { phone: '9700055566' }), await crm.lead(priya.token), await crm.lead(priya.token)];
    await crm.call(priya.token, 'post', `/crm/leads/${stopped.id}/permissions`, 200, promotion);
    await crm.call(priya.token, 'post', `/crm/leads/${alone.id}/comments`, 201, { body: 'To go', key: randomUUID() });
    const lost = await deal(sells.id);
    await move(lost.id, await stage('LOST'), { lostReason: 'price' });
    const ids = [alone.id, stopped.id, sells.id, fresh.id];
    expect(await boss('post', '/leads/batch', 200, { ids, action: 'delete' })).toEqual({ done: 4, skipped: [] });
    await sweep(29);
    expect(await inBin('leads')).toEqual(expect.arrayContaining(ids));
    await age([alone.id, stopped.id, sells.id], 31);
    await sweep(0);
    expect((await inBin('leads')).filter((id) => ids.includes(id))).toEqual([fresh.id]);
    const people = async (contactId: string) => db(() => crm.prisma.crmContact.count({ where: { id: contactId } }));
    expect([await people(alone.contactId), await people(stopped.contactId), await people(sells.contactId)]).toEqual([0, 0, 1]);
    // The lost sale still counts, and the stop still holds.
    expect(await boss('get', `/deals/${lost.id}`, 200)).toMatchObject({ leadId: null });
    const later = await crm.lead(priya.token, { phone: '9700055566' });
    expect(later.permissions.find((one: Json) => one.purpose === 'PROMOTION').state).toBe('NO');
    // Its comment is left to the daily clean-up, which counts from the day of the deletion.
    const left = await db(() => crm.prisma.recordComment.findMany({ where: { recordId: alone.id }, select: { orphanedAt: true } }));
    expect(left).toHaveLength(1);
    expect(left[0]!.orphanedAt!.getTime()).toBeLessThan(Date.now() - 30 * DAY);
  });

  it('an order that comes from a deleted deal brings the deal back', async () => {
    if (!E2E_DB_ENABLED) return;
    const tag = randomUUID().slice(0, 6);
    const lead = await crm.lead(priya.token, { name: `Orders ${tag}`, email: `orders-${tag}@example.com` });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/convert`, 200, {});
    const sale = await deal(lead.id, { items: [{ productId: crm.owner.productId, quantity: 1, price: 100 }] });
    const quotation = await crm.call(priya.token, 'post', `/crm/deals/${sale.id}/quotations`, 201, {});
    await crm.call(crm.owner.token, 'post', `/sales-quotations/${quotation.id}/send`, 201);
    await boss('delete', `/deals/${sale.id}`, 200);
    await settleRelay(app, crm.owner.companyId);
    expect(await inBin('deals')).toContain(sale.id);
    await crm.call(crm.owner.token, 'post', `/sales-quotations/${quotation.id}/convert-to-sales-order`, 201);
    for (let turn = 0; turn < 150 && (await inBin('deals')).includes(sale.id); turn += 1) {
      await settleRelay(app, crm.owner.companyId);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const back = await boss('get', `/deals/${sale.id}`, 200);
    expect(back).toMatchObject({ stageKind: 'WON' });
    expect(back.events.map((one: Json) => one.type)).toEqual(expect.arrayContaining(['DELETED', 'RESTORED', 'STAGE']));
  });

  it('changes many at once by the rules of one, tells the new owner once, and starts no automation', async () => {
    if (!E2E_DB_ENABLED) return;
    const waits: Automation = { key: 'hears', name: 'hears', active: true, trigger: { type: 'lead_assigned', to: '' }, when: [], steps: [{ kind: 'do', action: 'label', label: 'heard' }], activeSince: null };
    const leads: Json[] = [];
    for (let at = 0; at < 12; at += 1) leads.push(await crm.lead(priya.token, { name: `Many ${at}` }));
    const converted = await crm.lead(priya.token, { name: `Sold ${randomUUID().slice(0, 6)}` });
    await crm.call(priya.token, 'post', `/crm/leads/${converted.id}/convert`, 200, {});
    await app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId);
    await crm.publish({ automations: [waits] });
    const ids = leads.map((one) => one.id as string);
    const many = (body: Json, as = crm.owner.token, status = 200) => crm.call(as, 'post', '/crm/leads/batch', status, body);

    // A salesperson may not give to others: every one is refused by itself, and nothing changed.
    const refused = await many({ ids: ids.slice(0, 2), action: 'give', ownerId: arun.id }, priya.token);
    expect(refused).toMatchObject({ done: 0, skipped: [{ name: 'Many 0', reason: 'Only a manager gives leads to others' }, {}] });
    const nobody = randomUUID();
    expect(await many({ ids: [...ids, nobody], action: 'give', ownerId: arun.id })).toEqual({ done: 12, skipped: [{ id: nobody, name: null, reason: 'Lead not found' }] });
    // The same again changes nothing and tells nobody.
    expect(await many({ ids, action: 'give', ownerId: arun.id })).toEqual({ done: 12, skipped: [] });
    await settleRelay(app, crm.owner.companyId);
    const told = await crm.prisma.notification.findMany({ where: { userId: arun.id }, select: { title: true } });
    expect(told).toHaveLength(1);
    expect(told[0]!.title).toContain('12');

    await many({ ids, action: 'label', label: ' Fair ' });
    expect(await boss('get', `/leads/${ids[0]}`, 200)).toMatchObject({ labels: ['Fair'], owner: { id: arun.id } });
    await many({ ids: ids.slice(0, 1), action: 'unlabel', label: 'Fair' });
    expect((await boss('get', `/leads/${ids[0]}`, 200)).labels).toEqual([]);

    const closed = (await boss('get', '/setup', 200)).document.statuses.find((one: Json) => one.kind === 'CLOSED' && one.active).key;
    expect((await many({ ids: ids.slice(0, 2), action: 'status', statusKey: closed })).skipped).toMatchObject([{ reason: 'Say why the lead is closed' }, {}]);
    const answer = await many({ ids: [...ids.slice(0, 2), converted.id], action: 'status', statusKey: closed, reason: 'Shop moved' });
    expect(answer).toMatchObject({ done: 2, skipped: [{ id: converted.id, reason: 'This lead is a customer already' }] });
    expect(await boss('get', `/leads/${ids[1]}`, 200)).toMatchObject({ statusKind: 'CLOSED', closedReason: 'Shop moved' });

    for (let round = 0; round < 3; round += 1) await app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + 1_000));
    expect(await db(() => crm.prisma.crmAutomationRun.count({ where: { leadId: { in: ids } } }))).toBe(0);
    await crm.publish({ automations: [] });

    await many({ ids: [], action: 'delete' }, crm.owner.token, 400);
    await many({ ids: Array.from({ length: 501 }, () => randomUUID()), action: 'delete' }, crm.owner.token, 400);
    await many({ ids, action: 'give' }, crm.owner.token, 400);
    await many({ ids, action: 'label', label: '  ' }, crm.owner.token, 400);
  });

  it('gives and deletes many deals', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    const deals = [await deal(lead.id), await deal(lead.id)];
    const ids = deals.map((one) => one.id as string);
    expect(await boss('post', '/deals/batch', 200, { ids, action: 'give', ownerId: arun.id })).toEqual({ done: 2, skipped: [] });
    expect(await boss('get', `/deals/${ids[0]}`, 200)).toMatchObject({ owner: { id: arun.id } });
    expect(await boss('post', '/deals/batch', 200, { ids, action: 'delete' })).toEqual({ done: 2, skipped: [] });
    expect(await inBin('deals')).toEqual(expect.arrayContaining(ids));
    // The lead itself stays.
    expect(await boss('get', `/leads/${lead.id}/deals`, 200)).toEqual([]);
    expect(await boss('post', '/deals/batch', 200, { ids, action: 'restore' })).toEqual({ done: 2, skipped: [] });
    expect(await boss('get', `/leads/${lead.id}/deals`, 200)).toHaveLength(2);
  });

  it('changes 500 leads in one request', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = await crm.lead(priya.token);
    const { contactId, personId, companyId, shopId, statusKey, statusKind, sourceKey } = await db(() => crm.prisma.crmLead.findUniqueOrThrow({ where: { id: first.id } }));
    const ids = Array.from({ length: 500 }, () => randomUUID() as string);
    await db(() => crm.prisma.crmLead.createMany({ data: ids.map((id) => ({ id, contactId, personId, companyId, shopId, statusKey, statusKind, sourceKey, latestSourceKey: sourceKey, ownerId: priya.id })) }));
    const began = Date.now();
    expect(await boss('post', '/leads/batch', 200, { ids, action: 'give', ownerId: arun.id })).toEqual({ done: 500, skipped: [] });
    console.log(`500 leads given in ${Date.now() - began} ms`);
    expect(Date.now() - began).toBeLessThan(45_000);
  });
});
