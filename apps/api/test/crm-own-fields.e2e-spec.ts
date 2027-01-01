import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

const field = (key: string, label: string, type: 'text' | 'money' | 'date' | 'choice', choices: string[] = []) => ({ key, label, type, choices, active: true });
const moreFields: CrmSetup['moreFields'] = { deal: [field('deposit', 'Deposit', 'money'), field('site', 'Site', 'choice', ['Home', 'Office'])], person: [field('language', 'Language', 'text')], company: [field('since', 'Customer since', 'date')] };
const check = (more: Partial<CrmSetup['checks'][number]>): CrmSetup['checks'][number] => ({ key: 'rule', of: 'deal', field: 'discount', is: 'at_most', value: 10, message: '', active: true, ...more });

/** The shop's own fields beside a lead's, its rules, list prices, and what other systems are told (#1176). */
describe('own fields, rules and prices of the CRM (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let productId: string;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: { ...STARTER_SETUP.features, deals: true }, moreFields });
    priya = await crm.person('Priya');
    productId = crm.owner.productId;
  });
  afterAll(async () => { if (app) await app.close(); });

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const mine = (method: 'get' | 'post' | 'patch', path: string, status: number, body?: Json) => crm.call(priya.token, method, `/crm${path}`, status, body);
  const deal = async (body: Json = {}, status = 201) => mine('post', `/leads/${(await crm.lead(priya.token)).id}/deals`, status, { title: `Deal ${randomUUID().slice(0, 6)}`, ...body });

  it('a deal, a person and a company keep answers of their own, each checked by its kind', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await deal({ answers: { deposit: 500, site: 'Home' } });
    expect(made.answers).toEqual({ deposit: 500, site: 'Home' });
    const changed = await mine('patch', `/deals/${made.id}`, 200, { answers: { site: 'Office' } });
    expect(changed.answers).toEqual({ deposit: 500, site: 'Office' });
    expect(changed.events.at(-1).data.changes).toEqual([{ field: 'site', from: 'Home', to: 'Office' }]);
    expect((await mine('patch', `/deals/${made.id}`, 200, { answers: { deposit: null } })).answers).toEqual({ deposit: null, site: 'Office' });
    await mine('patch', `/deals/${made.id}`, 400, { answers: { site: 'Ship' } });
    // A lead's field is no field of a deal.
    await mine('patch', `/deals/${made.id}`, 400, { answers: { language: 'Tamil' } });

    const person = await mine('post', '/people', 201, { name: 'Tamil Reader', shopId: crm.shopA, answers: { language: 'Tamil' } });
    expect((await mine('patch', `/people/${person.id}`, 200, { city: 'Salem' })).answers).toEqual({ language: 'Tamil' });
    const company = await mine('post', '/organisations', 201, { name: `Old Friends ${randomUUID().slice(0, 6)}`, shopId: crm.shopA, answers: { since: '2019-04-01' } });
    expect((await mine('get', `/organisations/${company.id}`, 200)).answers).toEqual({ since: '2019-04-01' });
    await mine('patch', `/organisations/${company.id}`, 400, { answers: { since: 'long ago' } });
  });

  it('a price list is asked for each product, and the discount is measured against it', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    const ask = async (quantity = 1) => (await mine('post', '/deals/prices', 200, { shopId: crm.shopA, contactId: lead.contactId, items: [{ productId, quantity }] }))[0].listPrice;
    const selling = Number((await db(() => crm.prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { sellingPrice: true } }))).sellingPrice);
    expect(await ask()).toBe(selling);
    await setModule(app, crm.owner, 'pricing', true);
    await db(() => crm.prisma.priceList.create({ data: { companyId: crm.owner.companyId, name: 'Shop prices', shopId: crm.shopA, items: { create: [{ companyId: crm.owner.companyId, productId, rate: 200 }] } } }));
    expect(await ask()).toBe(200);
    // Somebody who does not know the person asks in vain.
    const arun = await crm.person('Arun');
    await crm.call(arun.token, 'post', '/crm/deals/prices', 404, { shopId: crm.shopA, contactId: lead.contactId, items: [{ productId, quantity: 1 }] });

    await crm.publish({ checks: [check({ message: 'Ask the owner for more than 10%' })] });
    expect(await deal({ items: [{ productId, quantity: 1, price: 170 }] }, 400)).toMatchObject({ code: 'CHECK', message: 'Ask the owner for more than 10%' });
    const made = await deal({ items: [{ productId, quantity: 2, price: 180 }] });
    expect(made.items).toMatchObject([{ price: '180', listPrice: '200' }]);
    expect(Number(made.value)).toBe(360);
    await mine('patch', `/deals/${made.id}`, 400, { items: [{ productId, quantity: 2, price: 100 }] });
    expect(Number((await mine('get', `/deals/${made.id}`, 200)).items[0].price)).toBe(180);
    // The list changes: a line that stays as it was keeps the price it was measured by.
    await db(() => crm.prisma.itemPrice.updateMany({ where: { productId }, data: { rate: 400 } }));
    expect((await mine('patch', `/deals/${made.id}`, 200, { items: [{ productId, quantity: 2, price: 185 }] })).items).toMatchObject([{ price: '185', listPrice: '200' }]);
    await crm.publish({ checks: [] });
  });

  it('rules hold for leads, people and companies, and not for what came in by a list', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await crm.lead(priya.token, { budget: 100 });
    await crm.publish({ checks: [check({ key: 'a', of: 'lead', field: 'budget', is: 'at_least', value: 1000 }), check({ key: 'b', of: 'person', field: 'phone', is: 'filled', value: null }), check({ key: 'c', of: 'company', field: 'gstin', is: 'filled', value: null })] });
    expect(await mine('patch', `/leads/${before.id}`, 400, { need: 'More chairs' })).toMatchObject({ message: 'Budget may be at least 1000' });
    await mine('patch', `/leads/${before.id}`, 200, { need: 'More chairs', budget: 2000 });
    // Without a budget the limit has nothing to look at.
    await crm.lead(priya.token);
    expect(await mine('post', '/people', 400, { name: 'No Number', shopId: crm.shopA })).toMatchObject({ message: 'Phone is needed' });
    expect(await mine('post', '/organisations', 400, { name: 'No Tax Number', shopId: crm.shopA })).toMatchObject({ message: 'GSTIN is needed' });
    await crm.publish({ checks: [] });
  });

  it('other systems are told of leads and deals only when they asked, and never who the person is', async () => {
    if (!E2E_DB_ENABLED) return;
    const told = () => db(() => crm.prisma.outboxEvent.findMany({ where: { companyId: crm.owner.companyId, eventType: { startsWith: 'crm.' }, AND: [{ OR: [{ eventType: { startsWith: 'crm.lead-' } }, { eventType: { startsWith: 'crm.deal-' } }] }] }, orderBy: { createdAt: 'asc' } }));
    await deal();
    expect(await told()).toEqual([]);
    await db(() => crm.prisma.webhookEndpoint.create({ data: { companyId: crm.owner.companyId, url: 'https://hooks.example.test/crm', events: ['crm.lead-created', 'crm.deal-stage-changed'], secretKekId: 'x', secretWrappedKey: 'x', secretCiphertext: 'x', secretHint: 'whsec_x', createdById: crm.owner.user.id } }));
    const lead = await crm.lead(priya.token, { name: 'Quiet Person', phone: '9812345670', email: 'quiet@person.test' });
    const made = await mine('post', `/leads/${lead.id}/deals`, 201, { title: 'Told', value: 900 });
    const won = (await mine('get', '/setup', 200)).document.pipelines[0].stages.find((one: Json) => one.kind === 'WON').key;
    await mine('post', `/deals/${made.id}/stage`, 200, { stageKey: won });
    const news = await told();
    expect(news.map((one) => one.eventType)).toEqual(['crm.lead-created', 'crm.deal-stage-changed']);
    expect(news[0]!.payload).toMatchObject({ leadId: lead.id, contactId: lead.contactId, sourceKey: 'walk_in' });
    expect(news[1]!.payload).toMatchObject({ dealId: made.id, stageKind: 'WON', value: '900' });
    expect(JSON.stringify(news.map((one) => one.payload))).not.toMatch(/Quiet|98123|quiet@/);
  });

  it('a key for another program reads and writes tasks, people and companies, with the rights it was given', async () => {
    if (!E2E_DB_ENABLED) return;
    await setModule(app, crm.owner, 'api-access', true);
    const key = (await crm.call(crm.owner.token, 'post', '/api-access/keys', 201, { name: 'Reader', permissions: ['crm_lead:read', 'crm_lead:company'] })).key as string;
    const lead = await crm.lead(priya.token, { name: 'Known To Key' });
    expect((await crm.call(key, 'get', `/crm/people/${lead.contactId}`, 200)).name).toBe('Known To Key');
    await crm.call(key, 'get', '/crm/tasks', 200);
    await crm.call(key, 'get', '/crm/organisations', 200);
    await crm.call(key, 'post', '/crm/tasks', 403, { title: 'Not allowed', shopId: crm.shopA });
    const writer = (await crm.call(crm.owner.token, 'post', '/api-access/keys', 201, { name: 'Writer', permissions: ['crm_lead:read', 'crm_lead:write', 'crm_lead:company'] })).key as string;
    await crm.call(writer, 'post', '/crm/tasks', 201, { title: 'From the other program', dueAt: '2027-12-01T04:30:00.000Z', leadId: lead.id });
  });
});
