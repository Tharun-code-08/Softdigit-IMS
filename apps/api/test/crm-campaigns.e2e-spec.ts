import { createHmac, randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { CAMPAIGN_LIMITS } from '../src/modules/crm/campaigns/campaign-limits';
import { CampaignSender } from '../src/modules/crm/campaigns/campaign-sender.service';
import { CAMPAIGN_QUEUE } from '../src/modules/crm/campaigns/campaign.jobs';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import { findOrMakePerson } from '../src/modules/crm/people/same-person';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { MetaGraphClient, MetaGraphError } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const APP_SECRET = 'e2e-campaign-secret';
const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const DAY = 86_400_000;
const ON = { ...STARTER_SETUP.features, inbox: true, campaigns: true, deals: true };
/** At work round the clock, so the tests do not depend on when they run. */
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59', holidays: [] };

/** Groups of customers and campaigns to them (#1098). Meta is never called. */
describe('CRM campaigns (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let number: string;
  let offer: string;
  let service: string;
  let category: string;
  const sent: { to: string; id: string; words: string[] }[] = [];
  /** What Meta does with the next messages, one each: takes it when there is nothing here. */
  const next: ((to: string) => Promise<string>)[] = [];
  const saved: Record<string, string | undefined> = {};
  const limits = { ...CAMPAIGN_LIMITS };
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const owner = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status = 200, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  const phone = () => `9${digits(9)}`;
  /** One round for this company, as the queue does it every minute. */
  const round = (now = new Date()) => app.get(CampaignSender, { strict: false }).company(crm.owner.companyId, now);
  const customer = async (customerName: string, more: Json = {}) => {
    const mobile = (more.phone as string | undefined) ?? phone();
    const row = await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName, shopId: crm.shopA, city: 'Salem', ...more, phone: mobile });
    return { id: row.id as string, phone: mobile };
  };
  /** Says yes or no to offers, as a tick on a form or a note of staff does. */
  const says = (mobile: string, given: boolean, shopId = crm.shopA) => db(async () => {
    const personId = await crm.prisma.$transaction((tx) => findOrMakePerson(tx, crm.owner.companyId, [{ kind: 'PHONE', value: `+91${mobile}` }]));
    await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId: crm.owner.companyId, shopId, personId, actorId: null }, [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }], { given, basis: 'PERMISSION', text: 'Test', source: 'Test' });
  });
  const invoice = (customerId: string, daysAgo: number, value: number, more: Json = {}) => db(() => crm.prisma.invoiceHeader.create({
    data: {
      invoiceNumber: `T-${randomUUID().slice(0, 12)}`, invoiceDate: new Date(Date.now() - daysAgo * DAY), customerId, shopId: crm.shopA, status: 'ISSUED', currency: 'INR', totalValue: value,
      items: { create: [{ lineNo: 1, productId: crm.owner.productId, description: 'Item', quantity: 1, uom: 'EA', unitPrice: value, taxableValue: value, lineValue: value }] }, ...more,
    },
  }));
  const count = (all: Json[], shopId = crm.shopA) => owner('post', '/segments/count', 200, { shopId, definition: { all } });
  /** A group by its own city, so each test has its own people. */
  const campaign = async (city: string, more: Json = {}) => {
    const group = await owner('post', '/segments', 201, { name: city, shopId: crm.shopA, definition: { all: [{ kind: 'city', anyOf: [city] }] } });
    return owner('post', '/campaigns', 201, { name: `To ${city}`, shopId: crm.shopA, segmentId: group.id, templateId: offer, ...more });
  };
  const approve = async (id: string) => {
    const { people, cost } = await owner('get', `/campaigns/${id}/preview`);
    return owner('post', `/campaigns/${id}/approve`, 200, { people, cost });
  };
  const result = (id: string) => owner('get', `/campaigns/${id}/result`);
  const list = (id: string) => db(() => crm.prisma.crmCampaignRecipient.findMany({ where: { campaignId: id }, orderBy: { id: 'asc' } }));
  /** People of one city who all agreed to offers. */
  const people = async (city: string, names: string[]) => {
    const made = [];
    for (const name of names) {
      const one = await customer(name, { city });
      await says(one.phone, true);
      made.push(one);
    }
    return made;
  };
  const sentTo = (mobile: string) => sent.filter((one) => one.to === `91${mobile}`);

  /** Posts to the webhook as Meta does, and waits until `done`: it is worked on after the answer. */
  async function fromMeta(value: Json, done: () => Promise<boolean>): Promise<void> {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: number }, ...value } }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    expect((await request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body)).status).toBe(200);
    for (let tries = 0; tries < 100; tries += 1) {
      if (await done()) return;
      await new Promise((wait) => setTimeout(wait, 100));
    }
    throw new Error('Meta’s delivery was not worked on');
  }
  const writes = async (mobile: string, text: string) => {
    const id = `wamid.${randomUUID()}`;
    const message = { id, from: `91${mobile}`, type: 'text', text: { body: text }, timestamp: String(Math.ceil(Date.now() / 1000)) };
    await fromMeta({ contacts: [{ wa_id: message.from, profile: { name: 'Asha' } }], messages: [message] }, () => db(async () => (await crm.prisma.crmMessage.count({ where: { companyId: crm.owner.companyId, externalId: id } })) > 0));
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ WHATSAPP_APP_SECRET: APP_SECRET, SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-campaigns' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    // The tests turn the rounds by hand.
    await app.get<Queue>(getQueueToken(CAMPAIGN_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(MetaGraphClient, { strict: false }), 'sendTemplate').mockImplementation(async (_number, _token, to, _name, _language, components) => {
      const id = await (next.shift()?.(to) ?? Promise.resolve(`wamid.c-${randomUUID()}`));
      sent.push({ to, id, words: ((components[0] as Json | undefined)?.parameters ?? []).map((one: Json) => one.text) });
      return id;
    });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => row);
    crm = await crmCompany(app);
    number = `11${digits(13)}`;
    const companyId = crm.owner.companyId;
    const template = (title: string, kind: string) => crm.prisma.crmWaTemplate.create({ data: { companyId, wabaId: `waba-${number}`, title, name: `t_${digits(8)}`, language: 'en', category: kind, body: 'Hello {{1}}, there is an offer at {{2}} today.', variables: ['name', 'shop'], status: 'APPROVED' } });
    await db(async () => {
      await crm.prisma.channelAccount.create({ data: { companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${number}`, phoneNumberId: number, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } });
      offer = (await template('Offer', 'MARKETING')).id;
      service = (await template('Service', 'UTILITY')).id;
      category = (await crm.prisma.product.findUniqueOrThrow({ where: { id: crm.owner.productId } })).category;
    });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(CAMPAIGN_LIMITS, limits);
    next.length = 0;
    await crm.publish({ features: ON, workingHours: ALWAYS, whatsapp: { ...STARTER_SETUP.whatsapp, campaignRate: 0.5, campaignsADay: 1000 } });
  });
  afterAll(async () => {
    Object.assign(CAMPAIGN_LIMITS, limits);
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (!app) return;
    await app.get<Queue>(getQueueToken(CAMPAIGN_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('is shut while it is off, for salespeople, for another shop and for another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const mine = await campaign('Shutville');
    const group = mine.segment.id as string;
    const body = { name: 'X', shopId: crm.shopA, segmentId: group, templateId: offer };
    const define = { name: 'X', shopId: crm.shopA, definition: { all: [{ kind: 'city', anyOf: ['X'] }] } };
    const routes: ['get' | 'post' | 'patch' | 'delete', string, Json?][] = [
      ['get', '/segments'], ['get', `/segments/choices?shopId=${crm.shopA}`], ['post', '/segments/count', { shopId: crm.shopA, definition: define.definition }], ['post', '/segments', define], ['patch', `/segments/${group}`, define], ['delete', `/segments/${group}`],
      ['get', '/campaigns'], ['post', '/campaigns', body], ['patch', `/campaigns/${mine.id}`, body], ['get', `/campaigns/${mine.id}/preview`], ['get', `/campaigns/${mine.id}/result`],
      ['post', `/campaigns/${mine.id}/approve`, { people: 1, cost: '0.50' }], ['post', `/campaigns/${mine.id}/stop`], ['post', `/campaigns/${mine.id}/restart`], ['delete', `/campaigns/${mine.id}`],
    ];
    const seller = await crm.person('Seller');
    for (const [method, path, more] of routes) await crm.call(seller.token, method, `/crm${path}`, 403, more);

    // Whoever manages the other shop finds neither, and cannot make one here.
    const key = rolePermissionsKey(crm.owner.companyId);
    await crm.prisma.systemSetting.create({ data: { key, value: { SALES: ['shop:read', 'crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] } } });
    const here = await crm.person('Here');
    expect(await crm.call(here.token, 'get', `/crm/campaigns/${mine.id}/preview`, 200)).toMatchObject({ people: 0, problem: expect.stringContaining('Nobody') });
    // Preparing one is not approving it.
    await crm.call(here.token, 'post', `/crm/campaigns/${mine.id}/approve`, 403, { people: 1, cost: '0.50' });
    const there = await crm.person('There', crm.shopB);
    expect(await crm.call(there.token, 'get', '/crm/campaigns', 200)).toEqual([]);
    expect(await crm.call(there.token, 'get', '/crm/segments', 200)).toEqual([]);
    await crm.call(there.token, 'get', `/crm/campaigns/${mine.id}/result`, 404);
    await crm.call(there.token, 'post', '/crm/segments', 403, define);
    await crm.call(there.token, 'post', '/crm/segments/count', 403, { shopId: crm.shopA, definition: define.definition });

    const other = await crmCompany(app);
    await other.publish({ features: ON });
    await other.call(other.owner.token, 'get', `/crm/campaigns/${mine.id}/preview`, 404);
    await other.call(other.owner.token, 'delete', `/crm/segments/${group}`, 404);

    await crm.publish({ features: { ...ON, campaigns: false } });
    for (const [method, path, more] of routes) expect(await owner(method, path, 403, more)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
  });

  it('knows who bought what and for how much', async () => {
    if (!E2E_DB_ENABLED) return;
    const [recent, old, credited, opening, never] = [await customer('Recent', { city: 'Buyton' }), await customer('Old', { city: 'Buyton' }), await customer('Credited', { city: 'Buyton' }), await customer('Opening', { city: 'buyton ' }), await customer('Never', { city: 'Buyton' })];
    await invoice(recent.id, 10, 6_000);
    await invoice(recent.id, 20, 5_000, { creditedValue: 1_000 });
    await invoice(recent.id, 5, 90_000, { status: 'DRAFT' });
    await invoice(old.id, 200, 50_000);
    await invoice(credited.id, 10, 7_000, { creditedValue: 7_000 });
    await invoice(opening.id, 10, 70_000, { isOpening: true });
    for (const one of [recent, old, credited, opening, never]) await says(one.phone, true);
    const here = { kind: 'city', anyOf: ['BUYTON'] };
    const names = async (...more: Json[]) => (await count([here, ...more])).first.sort();
    expect(await names()).toEqual(['Credited', 'Never', 'Old', 'Opening', 'Recent']);
    expect(await names({ kind: 'bought', days: 90 })).toEqual(['Recent']);
    expect(await names({ kind: 'bought', days: 365, category: category.toUpperCase() })).toEqual(['Old', 'Recent']);
    expect(await names({ kind: 'bought', days: 365, category: 'Nothing like it' })).toEqual([]);
    // Bought once, but not lately.
    expect(await names({ kind: 'bought', days: 365 }, { kind: 'bought', days: 90, not: true })).toEqual(['Old']);
    // 6,000 and 5,000 less 1,000.
    expect(await names({ kind: 'spent', atLeast: 10_000, days: 90 })).toEqual(['Recent']);
    expect(await names({ kind: 'spent', atLeast: 10_001, days: 90 })).toEqual([]);
    // A new sale puts somebody into the group without anybody touching it.
    await invoice(never.id, 1, 100);
    expect(await names({ kind: 'bought', days: 90 })).toEqual(['Never', 'Recent']);
    expect((await owner('get', `/segments/choices?shopId=${crm.shopA}`)).categories).toContain(category);
  });

  it('writes only to those who agreed to offers of this shop, and says why not to the others', async () => {
    if (!E2E_DB_ENABLED) return;
    const [asha] = await people('Yesville', ['Asha']);
    await customer('Same number', { city: 'Yesville', phone: asha!.phone });
    await customer('Not asked', { city: 'Yesville' });
    const elsewhere = await customer('Other shop', { city: 'Yesville' });
    await says(elsewhere.phone, true, crm.shopB);
    const no = await customer('Stopped', { city: 'Yesville' });
    await says(no.phone, true);
    await says(no.phone, false);
    await customer('Landline', { city: 'Yesville', phone: '044 2345 6789' });
    // Meta calls this message a service. It is still an offer to somebody who asked for nothing.
    const made = await campaign('Yesville', { templateId: service });
    const seen = await owner('get', `/campaigns/${made.id}/preview`);
    expect(seen).toMatchObject({ customers: 6, people: 1, cost: '0.50', problem: null, first: ['Asha'], without: { sameNumber: 1, notAsked: 2, stopped: 1, noNumber: 1 } });

    // What the person saw must still be so.
    await owner('post', `/campaigns/${made.id}/approve`, 409, { people: 2, cost: '1.00' });
    await crm.publish({ features: ON, whatsapp: { ...STARTER_SETUP.whatsapp, campaignRate: 0.9 } });
    expect(await owner('post', `/campaigns/${made.id}/approve`, 409, { people: 1, cost: '0.50' })).toMatchObject({ code: 'LIST_CHANGED' });
    await crm.publish({ features: ON, whatsapp: STARTER_SETUP.whatsapp });
    expect((await owner('get', `/campaigns/${made.id}/preview`)).problem).toMatch(/has not set what a message costs/);
    await owner('post', `/campaigns/${made.id}/approve`, 400, { people: 1, cost: null });
    await crm.publish({ features: ON, whatsapp: { ...STARTER_SETUP.whatsapp, campaignRate: 0.5 } });

    expect(await approve(made.id)).toMatchObject({ state: 'RUNNING', people: 1, cost: '0.50' });
    // Once approved, it is what it was.
    await owner('patch', `/campaigns/${made.id}`, 409, { name: 'Other', shopId: crm.shopA, segmentId: made.segment.id, templateId: offer });
    await owner('delete', `/campaigns/${made.id}`, 409);
    await owner('post', `/campaigns/${made.id}/approve`, 409, { people: 1, cost: '0.50' });
    await round();
    await round();
    expect(sentTo(asha!.phone)).toMatchObject([{ words: ['Asha', expect.any(String)] }]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 1, waiting: 0 } });
  });

  it('writes nothing to somebody who took the permission back after it started', async () => {
    if (!E2E_DB_ENABLED) return;
    const [first, second] = await people('Backton', ['Anbu', 'Bala']);
    const made = await campaign('Backton');
    await approve(made.id);
    for (const one of [first!, second!]) await says(one.phone, false);
    await round();
    expect(sentTo(first!.phone)).toEqual([]);
    expect(sentTo(second!.phone)).toEqual([]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 0, skipped: 2 }, reasons: [{ note: 'Asked for no more messages', people: 2 }] });
  });

  it('stops in the middle, and sends nothing twice when it goes on', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = await people('Stopham', ['One', 'Two', 'Three', 'Four']);
    const made = await campaign('Stopham');
    await approve(made.id);
    CAMPAIGN_LIMITS.perRound = 1;
    await round();
    const total = () => all.reduce((sum, one) => sum + sentTo(one.phone).length, 0);
    expect(total()).toBe(1);
    expect(await owner('post', `/campaigns/${made.id}/stop`)).toMatchObject({ state: 'STOPPED', stopReason: 'Stopped by hand' });
    await round();
    await round();
    expect(total()).toBe(1);
    await owner('post', `/campaigns/${made.id}/restart`);
    CAMPAIGN_LIMITS.perRound = 20;
    // Two rounds at the same time: each takes its own people.
    await Promise.all([round(), round()]);
    await round();
    expect(all.map((one) => sentTo(one.phone).length)).toEqual([1, 1, 1, 1]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 4 } });
  });

  it('leaves out who said stop on WhatsApp for something else while they waited', async () => {
    if (!E2E_DB_ENABLED) return;
    const [otto] = await people('Otherstop', ['Otto']);
    const made = await campaign('Otherstop');
    await approve(made.id);
    await db(async () => {
      const { personId } = await crm.prisma.crmContactPoint.findFirstOrThrow({ where: { companyId: crm.owner.companyId, value: `+91${otto!.phone}` } });
      await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId: crm.owner.companyId, shopId: crm.shopA, personId, actorId: null }, [{ channel: 'WHATSAPP', purpose: 'SERVICE' }], { given: false, basis: 'PERMISSION', text: 'Test', source: 'Test' });
    });
    await round();
    await round();
    expect(sentTo(otto!.phone)).toEqual([]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, reasons: [{ note: 'Asked for no more messages', people: 1 }] });
  });

  it('does not send again what may have gone, keeps to the hours and to the number of a day', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = await people('Hangley', ['Hari', 'Indu', 'Jaya']);
    const made = await campaign('Hangley');
    await approve(made.id);
    // The server is killed while it waits for Meta.
    let reached!: () => void;
    const waiting = new Promise<void>((done) => { reached = done; });
    next.push(() => { reached(); return new Promise<string>(() => undefined); });
    void round();
    await waiting;
    expect((await list(made.id)).filter((one) => one.state === 'SENDING')).toHaveLength(1);

    const closed = { ...ALWAYS, holidays: [0, 1].map((ahead) => new Date(Date.now() + ahead * DAY + 5.5 * 3_600_000).toISOString().slice(0, 10)) };
    await crm.publish({ features: ON, workingHours: closed });
    await round();
    expect(all.map((one) => sentTo(one.phone).length)).toEqual([0, 0, 0]);

    const today = await db(() => crm.prisma.crmCampaignRecipient.count({ where: { companyId: crm.owner.companyId, claimedAt: { gte: new Date(Date.now() - DAY) }, state: { not: 'SKIPPED' } } }));
    await crm.publish({ features: ON, workingHours: ALWAYS, whatsapp: { ...STARTER_SETUP.whatsapp, campaignRate: 0.5, campaignsADay: today + 1 } });
    await round();
    await round();
    expect(all.reduce((sum, one) => sum + sentTo(one.phone).length, 0)).toBe(1);

    await crm.publish({ features: ON, workingHours: ALWAYS, whatsapp: { ...STARTER_SETUP.whatsapp, campaignRate: 0.5, campaignsADay: 1000 } });
    CAMPAIGN_LIMITS.hungMs = 0;
    await round(new Date(Date.now() + 1_000));
    await round(new Date(Date.now() + 1_000));
    expect(all.reduce((sum, one) => sum + sentTo(one.phone).length, 0)).toBe(2);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 2, unknown: 1 } });
  });

  it('takes a refusal for what it is: one person, a stop, or the whole campaign', async () => {
    if (!E2E_DB_ENABLED) return;
    const refuse = (code: number) => async () => { throw new MetaGraphError(`Refused ${code}`, 400, code); };
    const all = await people('Refuseton', ['Ravi', 'Sita', 'Tara']);
    const made = await campaign('Refuseton');
    await approve(made.id);
    next.push(refuse(131026), refuse(131050), refuse(131048));
    await round();
    const rows = await list(made.id);
    expect(rows.map((one) => one.state)).toEqual(['FAILED', 'FAILED', 'QUEUED']);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'STOPPED', stopReason: 'WhatsApp: Refused 131048' }, people: { waiting: 1, failed: 2, stopped: 1 } });
    // Switched off in WhatsApp is a stop here too, for every later campaign.
    expect(await count([{ kind: 'city', anyOf: ['Refuseton'] }])).toMatchObject({ people: 2, without: { stopped: 1 } });
    await owner('post', `/campaigns/${made.id}/restart`);
    // Too fast: the same person is tried again in the next round.
    next.push(refuse(130429));
    await round();
    expect(all.flatMap((one) => sentTo(one.phone))).toEqual([]);
    await round();
    expect(all.flatMap((one) => sentTo(one.phone))).toHaveLength(1);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 1, failed: 2 } });
  });

  it('stops when the fault is not the person, also when Meta says so later', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = await people('Faultbury', ['Uma', 'Vani', 'Wasim']);
    const made = await campaign('Faultbury');
    await approve(made.id);
    // Meta is down: one is lost, and the round ends there.
    next.push(async () => { throw new MetaGraphError('Bad gateway', 502); });
    await round();
    expect((await result(made.id)).people).toMatchObject({ unknown: 1, waiting: 2, sent: 0 });
    // Something nobody has heard of: it would go wrong for the next one too.
    next.push(async () => { throw new MetaGraphError('Something new', 400, 999_999); });
    await round();
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'STOPPED', stopReason: 'WhatsApp: Something new' }, people: { failed: 1, waiting: 1 } });
    await owner('post', `/campaigns/${made.id}/restart`);
    await round();
    await round();
    expect((await result(made.id)).campaign.state).toBe('DONE');
    // Taken, and then not delivered because the account is not paid.
    const reached = all.find((one) => sentTo(one.phone).length === 1)!;
    const id = sentTo(reached.phone)[0]!.id;
    await fromMeta({ statuses: [{ id, status: 'failed', errors: [{ code: 131042, message: 'Payment is missing' }] }] }, async () => (await list(made.id)).some((one) => one.state === 'QUEUED'));
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'STOPPED', stopReason: 'WhatsApp: Payment is missing', finishedAt: null }, people: { waiting: 1, sent: 0 } });
    await owner('post', `/campaigns/${made.id}/restart`);
    await round();
    expect(sentTo(reached.phone)).toHaveLength(2);
  });

  it('keeps a group made of a field from those who may not read that field', async () => {
    if (!E2E_DB_ENABLED) return;
    const companyId = crm.owner.companyId;
    await db(() => crm.prisma.customFieldDefinition.create({ data: { companyId, moduleKey: 'customers', fieldKey: 'rating', label: 'Rating', fieldType: 'text', readRoles: ['OWNER'], writeRoles: ['OWNER'] } }));
    const [rated] = await people('Fieldham', ['Xavier']);
    await db(() => crm.prisma.customer.update({ where: { id: rated!.id }, data: { customFields: { rating: 'Gold' } } }));
    const definition = { all: [{ kind: 'field', key: 'rating', anyOf: ['gold'] }] };
    expect(await count(definition.all)).toMatchObject({ customers: 1, people: 1, first: ['Xavier'] });
    const group = await owner('post', '/segments', 201, { name: 'Gold ones', shopId: crm.shopA, definition });
    const made = await owner('post', '/campaigns', 201, { name: 'To gold', shopId: crm.shopA, segmentId: group.id, templateId: offer });

    const key = rolePermissionsKey(companyId);
    const value = { SALES: ['shop:read', 'crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] };
    await crm.prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    const manager = await crm.person('Manager');
    const theirs = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => crm.call(manager.token, method, `/crm${path}`, status, body);
    expect((await theirs('get', '/segments', 200)).map((one: Json) => one.id)).not.toContain(group.id);
    expect((await theirs('get', `/segments/choices?shopId=${crm.shopA}`, 200)).fields).toEqual([]);
    await theirs('post', '/segments/count', 400, { shopId: crm.shopA, definition });
    await theirs('patch', `/segments/${group.id}`, 404, { name: 'Mine', shopId: crm.shopA, definition: { all: [{ kind: 'city', anyOf: ['X'] }] } });
    await theirs('delete', `/segments/${group.id}`, 404);
    await theirs('get', `/campaigns/${made.id}/preview`, 404);
  });

  it('shows what came of it: read, answered, stopped, and the invoices, each counted once', async () => {
    if (!E2E_DB_ENABLED) return;
    const [asha, banu, chitra] = await people('Resulton', ['Esha', 'Fathima', 'Gita']);
    const before = await invoice(asha!.id, 0, 999);
    const made = await campaign('Resulton');
    await approve(made.id);
    await round();
    const row = async (mobile: string) => (await list(made.id)).find((one) => one.address === `+91${mobile}`)!;
    const report = (mobile: string, status: string, more: Json = {}) => ({ statuses: [{ id: sentTo(mobile)[0]!.id, status, ...more }] });
    await fromMeta(report(asha!.phone, 'read'), async () => (await row(asha!.phone)).readAt !== null);
    await fromMeta(report(banu!.phone, 'delivered'), async () => (await row(banu!.phone)).deliveredAt !== null);
    await fromMeta(report(chitra!.phone, 'failed', { errors: [{ code: 131049, title: 'Not delivered' }] }), async () => (await row(chitra!.phone)).state === 'FAILED');
    // Nobody is in the inbox because of it, until somebody answers.
    const chats = () => db(() => crm.prisma.crmPeriod.findMany({ where: { companyId: crm.owner.companyId, conversation: { address: { in: [asha, banu, chitra].map((one) => `+91${one!.phone}`) } } }, include: { contact: true, messages: { orderBy: { at: 'asc' } } } }));
    expect(await chats()).toEqual([]);
    await writes(asha!.phone, 'How much is it?');
    await writes(banu!.phone, 'STOP');
    const opened = await chats();
    expect(opened).toHaveLength(2);
    // Staff see their customer, not what somebody calls themselves on WhatsApp.
    expect(opened.map((one) => [one.contact!.name, one.contact!.customerId]).sort()).toEqual([['Esha', asha!.id], ['Fathima', banu!.id]]);
    for (const chat of opened) expect(chat).toMatchObject({ shopId: crm.shopA, messages: [{ direction: 'OUT', kind: 'template' }, { direction: 'IN' }] });

    await invoice(asha!.id, 0, 5_000, { creditedValue: 500 });
    await invoice(banu!.id, 0, 700, { status: 'DRAFT' });
    const first = await result(made.id);
    expect(first).toMatchObject({ people: { sent: 2, failed: 1, delivered: 2, read: 1, answered: 1, stopped: 1 }, sales: { count: 1, value: '4500.00', invoices: [{ customer: 'Esha', value: '4500.00' }] } });
    expect(JSON.stringify(first.sales)).not.toContain(before.invoiceNumber);

    // A second campaign goes to whoever is left, and later sales are its own.
    const again = await owner('post', '/campaigns', 201, { name: 'Again', shopId: crm.shopA, segmentId: made.segment.id, templateId: offer });
    await approve(again.id);
    await round();
    expect(sentTo(banu!.phone)).toHaveLength(1);
    await invoice(asha!.id, 0, 300);
    expect((await result(again.id)).sales).toMatchObject({ count: 1, value: '300.00' });
    expect((await result(made.id)).sales).toMatchObject({ count: 1, value: '4500.00' });
  });

  it('puts a chat where the enquiry of the person is open, instead of making a second lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const seller = await crm.person('Meera', crm.shopB);
    const mobile = phone();
    const lead = await crm.lead(seller.token, { shopId: crm.shopB, phone: mobile });
    await writes(mobile, 'Any news on my chairs?');
    const leads = await db(() => crm.prisma.crmLead.findMany({ where: { companyId: crm.owner.companyId, person: { contactPoints: { some: { value: `+91${mobile}` } } } }, include: { periods: true } }));
    expect(leads.map((one) => one.id)).toEqual([lead.id]);
    expect(leads[0]!.periods).toMatchObject([{ shopId: crm.shopB, ownerId: seller.id }]);
  });
});
