import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { CareSweep } from '../src/modules/crm/care/care-sweep.service';
import { CARE_QUEUE } from '../src/modules/crm/care/care.jobs';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import { findOrMakePerson } from '../src/modules/crm/people/same-person';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient, MetaGraphError } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const DAY = 86_400_000;
/** A day counted from today in India, where the company's calendar is. */
const dayFrom = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * DAY);
const ON = { ...STARTER_SETUP.features, inbox: true, care: true };
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59', holidays: [] };

/** What a shop does after a sale (#1098). Meta is never called. */
describe('CRM after the sale (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let seller: Person;
  let there: Person;
  let number: string;
  let plain: string;
  let question: string;
  let marketing: string;
  /** What Meta says a message is when it is asked, where that differs from what we have. */
  let filedAs: string | null = null;
  const sent: { to: string; words: string[] }[] = [];
  const next: (() => Promise<string>)[] = [];
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const owner = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, status = 200, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  const round = (now = new Date()) => app.get(CareSweep, { strict: false }).company(crm.owner.companyId, now);
  const customer = async (customerName: string, agreed: ('SERVICE' | 'PROMOTION')[] = []) => {
    const phone = `9${digits(9)}`;
    const { id } = await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName, shopId: crm.shopA, phone });
    if (agreed.length > 0) {
      await db(async () => {
        const personId = await crm.prisma.$transaction((tx) => findOrMakePerson(tx, crm.owner.companyId, [{ kind: 'PHONE', value: `+91${phone}` }]));
        await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId: crm.owner.companyId, shopId: crm.shopA, personId, actorId: null }, agreed.map((purpose) => ({ channel: 'WHATSAPP' as const, purpose })), { given: true, basis: 'PERMISSION', text: 'Test', source: 'Test' });
      });
    }
    return { id: id as string, phone, name: customerName };
  };
  const invoice = (customerId: string, daysAgo: number) => db(() => crm.prisma.invoiceHeader.create({
    data: {
      invoiceNumber: `T-${randomUUID().slice(0, 12)}`, invoiceDate: dayFrom(-daysAgo), customerId, shopId: crm.shopA, status: 'ISSUED', currency: 'INR', totalValue: 100,
      items: { create: [{ lineNo: 1, productId: crm.owner.productId, description: 'Item', quantity: 1, uom: 'EA', unitPrice: 100, taxableValue: 100, lineValue: 100 }] },
    },
  }));
  const serial = (customerId: string, endsIn: number) => db(() => crm.prisma.serialNumber.create({ data: { companyId: crm.owner.companyId, productId: crm.owner.productId, shopId: crm.shopA, serial: `SN-${digits(8)}`, status: 'SOLD', customerId, warrantyEnd: dayFrom(endsIn) } }));
  const rule = (kind: string, days: number, more: Json = {}) => owner('post', '/care/rules', 201, { name: `${kind} ${days}`, shopId: crm.shopA, kind, days, active: true, templateId: plain, ...more });
  const off = async (one: Json) => { await owner('delete', `/care/rules/${one.id}`); };
  const itemsOf = async (customerId: string): Promise<Json[]> => [...(await owner('get', '/care/items?view=all')), ...(await owner('get', '/care/items'))].filter((one: Json, i, all) => one.customer.id === customerId && all.findIndex((other: Json) => other.id === one.id) === i);
  const sentTo = (one: { phone: string }) => sent.filter((message) => message.to === `91${one.phone}`);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-care', PUBLIC_API_URL: 'https://api.shop.test' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    await app.get<Queue>(getQueueToken(CARE_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(CareSweep, { strict: false }), 'base').mockReturnValue('https://api.shop.test');
    jest.spyOn(app.get(MetaGraphClient, { strict: false }), 'sendTemplate').mockImplementation(async (_number, _token, to, _name, _language, components) => {
      const id = await (next.shift()?.() ?? Promise.resolve(`wamid.a-${randomUUID()}`));
      sent.push({ to, words: ((components[0] as Json | undefined)?.parameters ?? []).map((one: Json) => one.text) });
      return id;
    });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => (filedAs ? { ...row, category: filedAs } : row));
    crm = await crmCompany(app);
    number = `11${digits(13)}`;
    const companyId = crm.owner.companyId;
    const template = (title: string, body: string, variables: string[], category = 'UTILITY') => crm.prisma.crmWaTemplate.create({ data: { companyId, wabaId: `waba-${number}`, title, name: `t_${digits(8)}`, language: 'en', category, body, variables, status: 'APPROVED' } });
    await db(async () => {
      await crm.prisma.channelAccount.create({ data: { companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${number}`, phoneNumberId: number, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } });
      plain = (await template('Reminder', 'Hello {{1}}, about {{2}} on {{3}}.', ['name', 'product', 'date'])).id;
      marketing = (await template('Offer', 'Hello {{1}}, a new one instead of {{2}}?', ['name', 'product'], 'MARKETING')).id;
      question = (await template('Question', 'Hello {{1}}, how was it? {{2}} Thank you.', ['name', 'link'])).id;
    });
    await crm.publish({ features: ON, workingHours: ALWAYS });
    [seller, there] = [await crm.person('Seller'), await crm.person('There', crm.shopB)];
  });
  beforeEach(() => { next.length = 0; });
  // A reminder of one test must not find what another one sold: what Meta answers next is meant for its own customer.
  afterEach(async () => { if (E2E_DB_ENABLED) await db(() => crm.prisma.serialNumber.deleteMany({ where: { companyId: crm.owner.companyId } })); });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (!app) return;
    await app.get<Queue>(getQueueToken(CARE_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('writes to who agreed about a warranty that ends, once, and makes a task of the others', async () => {
    if (!E2E_DB_ENABLED) return;
    const [yes, not, late, over] = [await customer('Warranty yes', ['SERVICE']), await customer('Warranty not asked', ['PROMOTION']), await customer('Warranty later', ['SERVICE']), await customer('Warranty over', ['SERVICE'])];
    for (const [one, days] of [[yes, 20], [not, 20], [late, 60], [over, -1]] as const) await serial(one.id, days);
    const made = await rule('WARRANTY', 30);
    await Promise.all([round(), round()]);
    await round();
    expect(sentTo(yes)).toMatchObject([{ words: ['Warranty yes', expect.stringContaining('SN-'), expect.stringMatching(/20\d\d$/)] }]);
    expect(await itemsOf(yes.id)).toMatchObject([{ state: 'SENT', kind: 'WARRANTY' }]);
    expect(await itemsOf(not.id)).toMatchObject([{ state: 'TASK', note: 'No permission for service messages on record' }]);
    expect(sentTo(not)).toEqual([]);
    expect([...(await itemsOf(late.id)), ...(await itemsOf(over.id))]).toEqual([]);

    // Staff of the shop see and finish it; those of another shop do not.
    const [task] = await itemsOf(not.id);
    expect((await crm.call(there.token, 'get', '/crm/care/items', 200))).toEqual([]);
    await crm.call(there.token, 'post', `/crm/care/items/${task!.id}/done`, 404, {});
    await crm.call(seller.token, 'post', `/crm/care/items/${task!.id}/done`, 200, { note: 'Extended by a year' });
    await crm.call(seller.token, 'post', `/crm/care/items/${task!.id}/done`, 404, {});
    expect(await itemsOf(not.id)).toMatchObject([{ state: 'DONE', note: 'Extended by a year' }]);
    await off(made);
    expect(await itemsOf(yes.id)).toHaveLength(1);
  });

  it('takes a message Meta calls an offer for one, also when Meta changes its mind', async () => {
    if (!E2E_DB_ENABLED) return;
    const [service, offers] = [await customer('Service only', ['SERVICE']), await customer('Offers too', ['SERVICE', 'PROMOTION'])];
    for (const one of [service, offers]) await serial(one.id, 4);
    const made = await rule('WARRANTY', 5, { templateId: marketing });
    await round();
    expect(sentTo(service)).toEqual([]);
    expect(await itemsOf(service.id)).toMatchObject([{ state: 'TASK', note: 'No permission for offers on record' }]);
    expect(sentTo(offers)).toHaveLength(1);
    await off(made);

    const changed = await customer('Changed since', ['SERVICE']);
    await serial(changed.id, 4);
    const again = await rule('WARRANTY', 5);
    filedAs = 'MARKETING';
    await round();
    filedAs = null;
    expect(sentTo(changed)).toEqual([]);
    expect(await itemsOf(changed.id)).toMatchObject([{ state: 'TASK', note: 'No permission for offers on record' }]);
    await off(again);
  });

  it('writes once about many pieces, and does not ask a daily buyer every day', async () => {
    if (!E2E_DB_ENABLED) return;
    const [pumps, daily] = [await customer('Three pumps', ['SERVICE']), await customer('Daily buyer', ['SERVICE'])];
    for (let i = 0; i < 3; i += 1) await serial(pumps.id, 8);
    const warranty = await rule('WARRANTY', 9);
    await round();
    expect(sentTo(pumps)).toMatchObject([{ words: ['Three pumps', expect.stringMatching(/ and 2 more$/), expect.any(String)] }]);
    await off(warranty);
    await invoice(daily.id, 1);
    await invoice(daily.id, 1);
    const feedback = await rule('FEEDBACK', 1, { templateId: question });
    await round();
    expect(sentTo(daily)).toHaveLength(1);
    // Tomorrow, about what is bought today.
    await invoice(daily.id, 0);
    await round(new Date(Date.now() + DAY));
    expect(sentTo(daily)).toHaveLength(1);
    await off(feedback);
  });

  it('hands over what waited too long instead of sending it late', async () => {
    if (!E2E_DB_ENABLED) return;
    const slow = await customer('Waited', ['SERVICE']);
    await serial(slow.id, 2);
    const holidays = [0, 1].map((ahead) => dayFrom(ahead).toISOString().slice(0, 10));
    await crm.publish({ features: ON, workingHours: { ...ALWAYS, holidays } });
    const made = await rule('WARRANTY', 3);
    await round();
    expect(sentTo(slow)).toEqual([]);
    const body = { name: 'Paused', shopId: crm.shopA, kind: 'WARRANTY', days: 3, templateId: plain };
    await owner('put', `/care/rules/${made.id}`, 200, { ...body, active: false });
    await crm.publish({ features: ON, workingHours: ALWAYS });
    await round();
    expect(sentTo(slow)).toEqual([]);
    await owner('put', `/care/rules/${made.id}`, 200, { ...body, active: true });
    await round(new Date(Date.now() + 4 * DAY));
    expect(sentTo(slow)).toEqual([]);
    expect(await itemsOf(slow.id)).toMatchObject([{ state: 'TASK', note: 'It waited too long to be sent' }]);
    await off(made);
  });

  it('starts with the sales whose day comes now, never with old ones, and counts from the last purchase', async () => {
    if (!E2E_DB_ENABLED) return;
    const [due, old, again, offers] = [await customer('Service due', ['SERVICE']), await customer('Service old', ['SERVICE']), await customer('Bought again', ['PROMOTION']), await customer('Repeat due', ['PROMOTION'])];
    await invoice(due.id, 100);
    await invoice(old.id, 105);
    await invoice(again.id, 100);
    await invoice(again.id, 3);
    await invoice(offers.id, 100);
    const [service, repeat] = [await rule('SERVICE', 100), await rule('REPEAT', 100)];
    await round();
    await round();
    expect(sentTo(due)).toHaveLength(1);
    expect(await itemsOf(old.id)).toEqual([]);
    expect((await itemsOf(again.id)).filter((one) => one.kind === 'REPEAT')).toEqual([]);
    // "Time to buy again" is an offer: a yes to service messages alone is not enough, and the other way round.
    expect((await itemsOf(offers.id)).map((one) => [one.kind, one.state]).sort()).toEqual([['REPEAT', 'SENT'], ['SERVICE', 'TASK']]);
    expect((await itemsOf(due.id)).map((one) => [one.kind, one.state]).sort()).toEqual([['REPEAT', 'TASK'], ['SERVICE', 'SENT']]);
    await off(service);
    await off(repeat);
  });

  it('does not send again what may have gone, and switches a reminder off that WhatsApp refuses', async () => {
    if (!E2E_DB_ENABLED) return;
    const [lost, unpaid] = [await customer('Lost', ['SERVICE']), await customer('Unpaid', ['SERVICE'])];
    await serial(lost.id, 5);
    const made = await rule('WARRANTY', 10);
    next.push(async () => { throw new MetaGraphError('Bad gateway', 502); });
    await round();
    await round();
    expect(sentTo(lost)).toEqual([]);
    expect(await itemsOf(lost.id)).toMatchObject([{ state: 'TASK', note: 'A message may or may not have gone' }]);
    await serial(unpaid.id, 5);
    next.push(async () => { throw new MetaGraphError('Payment is missing', 400, 131042); });
    await round();
    expect((await owner('get', '/care/rules')).find((one: Json) => one.id === made.id)).toMatchObject({ active: false, stopReason: 'WhatsApp: Payment is missing' });
    expect(await itemsOf(unpaid.id)).toMatchObject([{ state: 'TASK' }]);
    await off(made);
  });

  it('asks how it was behind a link that works once, and makes a complaint of a bad answer', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = (link: string) => request(app.getHttpServer()).get(new URL(link).pathname);
    const answer = (link: string, body: Json) => request(app.getHttpServer()).post(new URL(link).pathname).type('form').send(body);
    await owner('post', '/care/rules', 400, { name: 'No link', shopId: crm.shopA, kind: 'FEEDBACK', days: 2, active: true, templateId: plain });
    const [bad, good, silent] = [await customer('Bad mark', ['SERVICE']), await customer('Good mark', ['SERVICE']), await customer('Feedback not agreed')];
    for (const one of [bad, good, silent]) await invoice(one.id, 2);
    const made = await rule('FEEDBACK', 2, { templateId: question });
    await round();
    // Nobody is phoned only for an opinion.
    expect(await itemsOf(silent.id)).toMatchObject([{ state: 'SKIPPED' }]);
    const [badLink, goodLink] = [bad, good].map((one) => sentTo(one)[0]!.words[1]!);
    expect(badLink).toMatch(/^https:\/\/api\.shop\.test\/api\/v1\/public\/crm\/feedback\/[\w-]{32}$/);
    // Staff never see the link, and the database holds only its hash.
    const token = badLink!.split('/').pop()!;
    expect(JSON.stringify(await db(() => Promise.all([crm.prisma.crmCampaignRecipient.findMany({ where: { customerId: bad.id } }), crm.prisma.crmFeedback.findMany({ where: { customerId: bad.id } })])))).not.toContain(token);

    const first = await page(badLink!).expect(200);
    const { companyName } = await db(() => crm.prisma.company.findUniqueOrThrow({ where: { id: crm.owner.companyId } }));
    expect(first.text).toContain(`How was it at ${companyName}, `);
    expect(first.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await answer(badLink!, { rating: '9', words: 'x' }).expect(200)).text).toContain('Please choose one of the five');
    await answer(badLink!, { rating: '1', words: 'It broke <b>at once</b>' }).expect(200);
    await answer(badLink!, { rating: '5' }).expect(404);
    await page(badLink!).expect(404);
    await answer(goodLink!, { rating: '5' }).expect(200);
    await page(`https://api.shop.test/api/v1/public/crm/feedback/${'x'.repeat(32)}`).expect(404);

    const feedback = await crm.call(seller.token, 'get', '/crm/care/feedback', 200);
    expect(feedback).toMatchObject({ answered: 2, average: 3 });
    const complaints = await crm.call(seller.token, 'get', '/crm/complaints', 200);
    expect(complaints).toMatchObject([{ customer: { name: 'Bad mark' }, text: 'It broke <b>at once</b>', state: 'OPEN', rating: 1, owner: null }]);

    // Switched off, an open link leads nowhere.
    const later = await customer('Later mark', ['SERVICE']);
    await invoice(later.id, 2);
    await round();
    await crm.publish({ features: { ...ON, care: false } });
    await page(sentTo(later)[0]!.words[1]!).expect(404);
    await crm.publish({ features: ON });
    await off(made);
  });

  it('keeps a complaint until somebody wrote what was done, for the people of its shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const angry = await customer('Angry');
    expect(await crm.call(seller.token, 'get', `/crm/care/customers?q=angr&shopId=${crm.shopA}`, 200)).toMatchObject([{ id: angry.id }]);
    await crm.call(there.token, 'get', `/crm/care/customers?q=angr&shopId=${crm.shopA}`, 403);
    await crm.call(there.token, 'post', '/crm/complaints', 404, { customerId: angry.id, text: 'x' });
    const made = await crm.call(seller.token, 'post', '/crm/complaints', 201, { customerId: angry.id, text: 'Came too late' });
    await crm.call(there.token, 'patch', `/crm/complaints/${made.id}`, 404, { state: 'WORKING' });
    expect((await crm.call(there.token, 'get', '/crm/complaints', 200))).toEqual([]);
    const change = (body: Json, status = 200) => crm.call(seller.token, 'patch', `/crm/complaints/${made.id}`, status, body);
    await change({ ownerId: there.id }, 400);
    expect(await change({ ownerId: seller.id, state: 'WORKING' })).toMatchObject({ state: 'WORKING', owner: { name: 'Seller' } });
    await change({ state: 'SOLVED' }, 400);
    expect(await change({ state: 'SOLVED', solution: 'Delivered free of charge' })).toMatchObject({ state: 'SOLVED', solvedAt: expect.any(String) });
    expect(await change({ state: 'WORKING' })).toMatchObject({ state: 'WORKING', solvedAt: null });
  });

  it('notes who sent a lead, and counts who became a customer', async () => {
    if (!E2E_DB_ENABLED) return;
    const friend = await customer('Friend');
    const lead = await crm.lead(seller.token);
    const path = `/crm/leads/${lead.id}/referral`;
    expect(await crm.call(seller.token, 'put', path, 200, { customerId: friend.id })).toMatchObject({ customer: { name: 'Friend' } });
    await crm.call(there.token, 'get', path, 404);
    await crm.call(there.token, 'put', path, 404, { customerId: null });
    expect(await owner('get', '/referrals')).toMatchObject([{ customer: { id: friend.id }, sent: 1, became: 0, leads: [{ id: lead.id, name: lead.name }] }]);
    await crm.call(seller.token, 'post', `/crm/leads/${lead.id}/convert`, 200, {});
    expect(await owner('get', '/referrals')).toMatchObject([{ sent: 1, became: 1 }]);
    await crm.call(seller.token, 'put', path, 200, { customerId: null });
    expect(await owner('get', '/referrals')).toEqual([]);
  });

  it('is shut while it is off, its rules for salespeople, and all of it for another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const made = await rule('WARRANTY', 1, { active: false });
    const body = { name: 'X', shopId: crm.shopA, kind: 'WARRANTY', days: 1, active: false };
    const managing: ['get' | 'post' | 'put' | 'delete', string, Json?][] = [['get', '/care/rules'], ['post', '/care/rules', body], ['put', `/care/rules/${made.id}`, body], ['delete', `/care/rules/${made.id}`], ['get', '/referrals']];
    for (const [method, path, more] of managing) await crm.call(seller.token, method, `/crm${path}`, 403, more);
    // Somebody who manages only the other shop.
    const key = rolePermissionsKey(crm.owner.companyId);
    await crm.prisma.systemSetting.create({ data: { key, value: { SALES: ['shop:read', 'crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] } } });
    expect(await crm.call(there.token, 'get', '/crm/care/rules', 200)).toEqual([]);
    await crm.call(there.token, 'put', `/crm/care/rules/${made.id}`, 404, { ...body, shopId: crm.shopB });
    await crm.call(there.token, 'post', '/crm/care/rules', 403, body);

    const other = await crmCompany(app);
    await other.publish({ features: ON });
    await other.call(other.owner.token, 'delete', `/crm/care/rules/${made.id}`, 404);
    expect(await other.call(other.owner.token, 'get', '/crm/complaints', 200)).toEqual([]);
    await crm.publish({ features: { ...ON, care: false } });
    for (const path of ['/care/rules', '/care/items', '/care/feedback', '/complaints', '/referrals']) expect(await owner('get', path, 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
  });
});
