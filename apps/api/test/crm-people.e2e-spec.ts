import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { BinService } from '../src/modules/crm/bin/bin.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString } from './helpers/e2e-http';

const features = { ...STARTER_SETUP.features, deals: true, care: true, inbox: true };
const digits = () => `97${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

/** The pages of people and companies, and finding the ones that are there twice (#1171). */
describe('people and companies (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    const receipt = await crm.call(crm.owner.token, 'post', '/goods-receipts', 201, { grDate: todayDateString(), shopId: crm.shopA, supplierName: 'Stock Supplier', items: [grLineItem({ productId: crm.owner.productId, storageLocationId: crm.owner.storageLocationId, quantity: 100, purchaseRate: 60 })] });
    await crm.call(crm.owner.token, 'post', `/goods-receipts/${receipt.id}/post`, 201);
  });
  afterAll(async () => { if (app) await app.close(); });

  const call = (as: string, method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const boss = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => call(crm.owner.token, method, path, status, body);
  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const add = (as: string, more: Json = {}, status = 201) => call(as, 'post', '/people', status, { name: 'Lone Person', shopId: crm.shopA, ...more });
  const company = (as: string, more: Json = {}, status = 201) => call(as, 'post', '/organisations', status, { name: `Firm ${randomUUID().slice(0, 8)}`, shopId: crm.shopA, ...more });

  it('a person added without a lead is seen by whoever added them and by managers, and by nobody else', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = digits();
    const lone = await add(priya.token, { name: 'Lone Ranger', phone, email: 'Lone@Example.com', city: 'Salem', organisation: 'Ranger & Co', agreed: [{ channel: 'PHONE', purpose: 'ENQUIRY' }] });
    expect(lone).toMatchObject({ name: 'Lone Ranger', email: 'lone@example.com', organisation: { name: 'Ranger & Co', mayOpen: true }, owner: { name: 'Priya' }, isCustomer: false, manages: false, parts: { leads: { total: 0, items: [] }, deals: { total: 0 }, chats: { total: 0 } } });
    expect(lone.permissions.find((one: Json) => one.channel === 'PHONE' && one.purpose === 'ENQUIRY').state).toBe('YES');
    for (const other of [arun, meera]) {
      await call(other.token, 'get', `/people/${lone.id}`, 404);
      await call(other.token, 'patch', `/people/${lone.id}`, 404, { name: 'Mine now' });
      await call(other.token, 'get', `/organisations/${lone.organisation.id}`, 404);
      expect(JSON.stringify(await call(other.token, 'get', '/people?q=Ranger', 200))).not.toContain('Ranger');
      expect(JSON.stringify(await call(other.token, 'get', '/organisations?q=Ranger', 200))).not.toContain('Ranger');
    }
    expect((await call(priya.token, 'get', '/people?q=Ranger', 200)).items).toMatchObject([{ id: lone.id, leads: [] }]);
    expect(await boss('get', `/people/${lone.id}`, 200)).toMatchObject({ manages: true });
    const other = await crmCompany(app);
    await other.call(other.owner.token, 'get', `/crm/people/${lone.id}`, 404);

    // The same number again is the same person; a colleague gets a record of their own, without a word about hers.
    expect(await add(priya.token, { phone: `+91 ${phone}` }, 409)).toMatchObject({ code: 'KNOWN_PERSON', details: { id: lone.id } });
    const his = await add(arun.token, { name: 'L. Ranger', phone });
    expect(his).toMatchObject({ name: 'L. Ranger', email: null, organisation: null });
    // Her first lead goes to the record she has.
    const lead = await crm.lead(priya.token, { name: 'Somebody', phone });
    expect(lead).toMatchObject({ contactId: lone.id, name: 'Lone Ranger' });
    expect((await call(priya.token, 'get', `/people/${lone.id}`, 200)).parts.leads).toMatchObject({ total: 1, items: [{ id: lead.id, person: 'Lone Ranger', owner: 'Priya' }] });
    await add(priya.token, { shopId: crm.shopB }, 403);
  });

  it('a lead can be added to exactly this person, by a manager and without a number', async () => {
    if (!E2E_DB_ENABLED) return;
    const hers = await add(priya.token, { name: 'No Number' });
    await call(arun.token, 'post', '/leads', 404, { name: 'x', sourceKey: 'walk_in', shopId: crm.shopA, owner: 'me', contactId: hers.id });
    // Not in another shop than the person's.
    await boss('post', '/leads', 404, { name: 'x', sourceKey: 'walk_in', shopId: crm.shopB, owner: 'me', contactId: hers.id });
    const lead = await crm.lead(crm.owner.token, { name: 'Typed over', phone: undefined, contactId: hers.id });
    expect(lead).toMatchObject({ contactId: hers.id, name: 'No Number' });
    expect((await call(priya.token, 'get', `/people/${hers.id}`, 200)).parts.leads).toMatchObject({ total: 0, open: 0 });
    expect((await boss('get', `/people/${hers.id}`, 200)).parts.leads).toMatchObject({ total: 1, open: 1 });
  });

  it('somebody is added to exactly this company, and whoever added the company keeps seeing it', async () => {
    if (!E2E_DB_ENABLED) return;
    const firm = await company(priya.token);
    const his = await boss('post', '/people', 201, { name: 'Of The Owner', shopId: crm.shopA, organisationId: firm.id });
    expect(his.organisation).toMatchObject({ id: firm.id });
    // She sees the company, and not a person who is somebody else's.
    expect(await call(priya.token, 'get', `/organisations/${firm.id}`, 200)).toMatchObject({ people: [] });
    await call(arun.token, 'post', '/people', 404, { name: 'x', shopId: crm.shopA, organisationId: firm.id });
    await boss('post', '/people', 404, { name: 'x', shopId: crm.shopB, organisationId: firm.id });
  });

  it('changes a person, and keeps a number that is somebody else\'s', async () => {
    if (!E2E_DB_ENABLED) return;
    const [mine, theirs] = [digits(), digits()];
    const one = await add(priya.token, { name: 'Change Me', phone: mine });
    await add(priya.token, { name: 'Other One', phone: theirs });
    expect(await call(priya.token, 'patch', `/people/${one.id}`, 409, { phone: theirs })).toMatchObject({ code: 'OTHER_PERSON' });
    expect(await call(priya.token, 'patch', `/people/${one.id}`, 200, { name: 'Changed', city: 'Erode', organisation: 'New Firm' })).toMatchObject({ name: 'Changed', phone: mine, city: 'Erode', organisation: { name: 'New Firm' } });
    expect(await call(priya.token, 'patch', `/people/${one.id}`, 200, { phone: null, organisation: null })).toMatchObject({ phone: null, organisation: null });
    await call(priya.token, 'patch', `/people/${one.id}`, 400, { name: ' ' });
  });

  it('a person who was added by themselves stays when their only lead is removed for good', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = digits();
    const kept = await add(priya.token, { phone });
    const lead = await crm.lead(priya.token, { phone });
    await boss('delete', `/leads/${lead.id}`, 200);
    await TenantContext.runWithSystemAccess(() => app.get(BinService, { strict: false }).sweep(new Date(Date.now() + 31 * 86_400_000)));
    expect((await call(priya.token, 'get', `/people/${kept.id}`, 200)).parts.leads.total).toBe(0);
  });

  it('companies stand in each other, never in a circle', async () => {
    if (!E2E_DB_ENABLED) return;
    const top = await company(priya.token, { gstin: '33abcde1234f1z5', city: 'Salem' });
    expect(top).toMatchObject({ gstin: '33ABCDE1234F1Z5', gstinWrong: expect.any(Boolean), parent: null, branches: [], people: [] });
    const middle = await company(priya.token, { parentId: top.id });
    const low = await company(priya.token, { parentId: middle.id });
    expect(await call(priya.token, 'get', `/organisations/${middle.id}`, 200)).toMatchObject({ parent: { id: top.id }, branches: [{ id: low.id }] });
    for (const parentId of [top.id, low.id]) await call(priya.token, 'patch', `/organisations/${top.id}`, 400, { parentId });
    // Of another shop, or not theirs to see.
    await call(priya.token, 'patch', `/organisations/${top.id}`, 400, { parentId: (await company(meera.token, { shopId: crm.shopB })).id });
    await call(arun.token, 'patch', `/organisations/${top.id}`, 404, { name: 'Mine' });
    expect(await company(priya.token, { name: top.name.toUpperCase() }, 409)).toMatchObject({ code: 'KNOWN_ORGANISATION', details: { id: top.id } });
    expect(await call(priya.token, 'patch', `/organisations/${low.id}`, 200, { parentId: null, city: 'Erode' })).toMatchObject({ parent: null, city: 'Erode' });
  });

  it('merges two companies with their people and parts, whichever stood above the other', async () => {
    if (!E2E_DB_ENABLED) return;
    const top = await company(crm.owner.token, { gstin: '33ABCDE1234F1Z5' });
    const between = await company(crm.owner.token, { parentId: top.id });
    const low = await company(crm.owner.token, { parentId: between.id });
    const person = await add(crm.owner.token, { organisation: top.name });
    await call(priya.token, 'post', '/organisations/merge', 403, { keepId: low.id, otherId: top.id });
    await boss('post', '/organisations/merge', 200, { keepId: low.id, otherId: top.id });
    await boss('get', `/organisations/${top.id}`, 404);
    expect(await boss('get', `/organisations/${low.id}`, 200)).toMatchObject({ parent: null, gstin: '33ABCDE1234F1Z5', branches: [{ id: between.id }], people: [{ id: person.id }] });
    const elsewhere = await company(crm.owner.token, { shopId: crm.shopB });
    await boss('post', '/organisations/merge', 403, { keepId: low.id, otherId: elsewhere.id });
  });

  it('everything about a customer, each part by the rights of its own page', async () => {
    if (!E2E_DB_ENABLED) return;
    const tag = randomUUID().slice(0, 6);
    const lead = await crm.lead(priya.token, { name: `Buyer ${tag}`, email: `buyer-${tag}@example.com`, organisation: `Buyers ${tag}`, budget: 5000 });
    const deal = await call(priya.token, 'post', `/leads/${lead.id}/deals`, 201, { title: 'Chairs', items: [{ productId: crm.owner.productId, quantity: 2, price: 100 }] });
    await call(priya.token, 'post', `/leads/${lead.id}/convert`, 200, {});
    const quotation = await call(priya.token, 'post', `/deals/${deal.id}/quotations`, 201, {});
    await crm.call(crm.owner.token, 'post', `/sales-quotations/${quotation.id}/send`, 201);
    await crm.call(crm.owner.token, 'post', `/sales-quotations/${quotation.id}/convert-to-sales-order`, 201);
    const { customerId } = await call(priya.token, 'get', `/leads/${lead.id}`, 200);
    await boss('post', '/complaints', 201, { customerId, text: 'One chair wobbles' });
    await db(() => crm.prisma.invoiceHeader.create({ data: { invoiceNumber: `INV-${tag}`, invoiceDate: new Date(todayDateString()), shopId: crm.shopA, customerId, status: 'ISSUED', totalValue: 236 } }));

    const seen = await boss('get', `/people/${lead.contactId}`, 200);
    expect(seen).toMatchObject({
      isCustomer: true, customer: { id: customerId },
      parts: { leads: { total: 1 }, deals: { total: 1, items: [{ id: deal.id, title: 'Chairs' }] }, quotations: { total: 1, items: [{ number: quotation.number }] }, orders: { total: 1 }, complaints: { total: 1, items: [{ text: 'One chair wobbles', state: 'OPEN' }] }, care: { total: 0 }, money: null },
    });
    // A company's page adds up its people.
    const firm = await boss('get', `/organisations/${seen.organisation.id}`, 200);
    expect(firm).toMatchObject({ people: [{ id: lead.contactId, isCustomer: true }], parts: { leads: { total: 1 }, orders: { total: 1 }, complaints: { total: 1 }, money: null } });

    // Money only when the owner says so, and only for whoever may read Accounting.
    const { version } = await boss('get', '/setup', 200);
    await call(priya.token, 'patch', '/setup', 403, { version, changes: { customerMoney: true } });
    await boss('patch', '/setup', 200, { version, changes: { customerMoney: true } });
    expect((await boss('get', `/people/${lead.contactId}`, 200)).parts.money).toMatchObject({ balance: '236', customerId, entries: [{ type: 'INVOICE', reference: `INV-${tag}`, amount: '236' }] });
    expect((await boss('get', `/organisations/${seen.organisation.id}`, 200)).parts.money.balance).toBe('236');
    expect((await call(priya.token, 'get', `/people/${lead.contactId}`, 200)).parts).toMatchObject({ leads: { total: 1 }, money: null });
    // Who is no customer has no statement, which is not the same as owing nothing.
    const visitor = await add(crm.owner.token, { name: `Visitor ${tag}` });
    expect((await boss('get', `/people/${visitor.id}`, 200)).parts).toMatchObject({ orders: { total: 0 }, money: null });
    // Nothing of another shop's customers, and nothing where a part is switched off.
    await call(meera.token, 'get', `/people/${lead.contactId}`, 404);
    await crm.publish({ features: { ...features, deals: false, care: false, inbox: false } });
    expect((await boss('get', `/people/${lead.contactId}`, 200)).parts).toMatchObject({ deals: null, complaints: null, care: null, chats: null, orders: { total: 1 } });
    await crm.publish({ features });
  });

  it('finds who is there twice, and remembers who is not the same', async () => {
    if (!E2E_DB_ENABLED) return;
    const two = await crmCompany(app);
    const [her, him] = [await two.person('Priya'), await two.person('Arun')];
    const phone = digits();
    const first = await two.call(her.token, 'post', '/crm/people', 201, { name: 'Ravi Kumar', phone, shopId: two.shopA });
    const same = await two.call(him.token, 'post', '/crm/people', 201, { name: 'Ravi K', phone, shopId: two.shopA });
    const a = await two.call(her.token, 'post', '/crm/people', 201, { name: 'M. Meena', city: 'Salem', shopId: two.shopA });
    const b = await two.call(her.token, 'post', '/crm/people', 201, { name: 'm meena', city: ' salem ', shopId: two.shopA });
    // The same name in another shop, or without a city, says nothing.
    await two.call(two.owner.token, 'post', '/crm/people', 201, { name: 'M Meena', city: 'Salem', shopId: two.shopB });
    await two.call(her.token, 'post', '/crm/people', 201, { name: 'M Meena', shopId: two.shopA });
    await two.call(her.token, 'get', '/crm/duplicates', 403);
    const pairs = async (of = 'people') => (await two.call(two.owner.token, 'get', `/crm/duplicates?of=${of}`, 200)).map((one: Json) => [one.why, ...[one.a.id, one.b.id].sort()]);
    expect(await pairs()).toEqual([['NUMBER', ...[first.id, same.id].sort()], ['NAME', ...[a.id, b.id].sort()]]);
    await two.call(two.owner.token, 'post', '/crm/duplicates/not-same', 200, { of: 'people', aId: b.id, bId: a.id });
    await two.call(two.owner.token, 'post', '/crm/people/merge', 200, { keepId: first.id, otherId: same.id });
    expect(await pairs()).toEqual([]);
    await two.call(her.token, 'get', `/crm/people/${first.id}`, 200);

    const firm = (name: string, more: Json = {}) => two.call(two.owner.token, 'post', '/crm/organisations', 201, { name, shopId: two.shopA, ...more });
    const [x, y, z] = [await firm('Lakshmi Traders Pvt. Ltd.', { gstin: '33ABCDE1234F1Z5' }), await firm('LAKSHMI TRADERS'), await firm('Quite Different', { gstin: '33abcde1234f1z5' })];
    expect(await pairs('organisations')).toEqual([['GSTIN', ...[x.id, z.id].sort()], ['NAME', ...[x.id, y.id].sort()]]);
    await two.call(crm.owner.token, 'post', '/crm/duplicates/not-same', 404, { of: 'organisations', aId: x.id, bId: y.id });
  });
});
