import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const APP_ID = '111';
const APP_SECRET = 'app-secret';

/** Meta as far as lead ads need it. Page ids differ on each run: a Page belongs to one company only. */
function fakeMeta() {
  const state = {
    pages: [] as Array<{ id: string; name: string }>,
    leads: new Map<string, Json>(),
    subscribed: new Set<string>(),
    /** 'ok', 'down' (500) or 'expired' (Meta no longer takes the token). */
    mode: 'ok' as 'ok' | 'down' | 'expired',
    asked: [] as string[],
    /** Pages Meta refuses to subscribe. */
    refuse: new Set<string>(),
    /** A sign-in whose Pages are not under /me/accounts: only its token says which they are. */
    onlyInToken: false,
    /** A Page the token names and Meta will not hand out. */
    gone: [] as string[],
  };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://meta');
    const path = url.pathname.split('/').filter(Boolean);
    const token = (req.headers.authorization ?? '').replace('Bearer ', '');
    const answer = (status: number, body: Json) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    state.asked.push(`${req.method} ${url.pathname}`);
    if (path[0] === 'oauth') return url.searchParams.get('code') === 'bad' ? answer(400, { error: { message: 'This code has been used', code: 100 } }) : answer(200, { access_token: 'login-token' });
    if (path[0] === 'debug_token') return answer(200, { data: { is_valid: true, app_id: APP_ID, scopes: ['leads_retrieval'], granular_scopes: [{ scope: 'pages_show_list', target_ids: [...state.gone, ...state.pages.map((page) => page.id)] }, { scope: 'whatsapp_business_messaging', target_ids: ['1'] }] } });
    if (path[0] === 'me' && path[1] === 'accounts') return answer(200, { data: state.onlyInToken ? [] : state.pages.map((page) => ({ ...page, access_token: `page-token-${page.id}` })) });
    const asPage = state.pages.find((page) => page.id === path[0]);
    if (asPage && path.length === 1) return answer(200, { ...asPage, access_token: `page-token-${asPage.id}` });
    if (path[1] === 'subscribed_apps') {
      if (token !== `page-token-${path[0]}`) return answer(401, { error: { message: 'Invalid token', code: 190 } });
      if (req.method === 'POST' && state.refuse.has(path[0])) return answer(403, { error: { message: 'You do not have permission on this Page', code: 200 } });
      if (req.method === 'POST') state.subscribed.add(path[0]);
      else state.subscribed.delete(path[0]);
      return answer(200, { success: true });
    }
    if (state.mode === 'down') return answer(500, { error: { message: 'Something went wrong', code: 1 } });
    if (state.mode === 'expired') return answer(401, { error: { message: 'Error validating access token', code: 190 } });
    const lead = state.leads.get(path[0]);
    return lead ? answer(200, lead) : answer(400, { error: { message: 'Unsupported get request', code: 100 } });
  });
  return { state, server, listen: () => new Promise<string>((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))) };
}

describe('CRM leads from Facebook and Instagram forms (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let other: CrmCompany;
  const meta = fakeMeta();
  jest.setTimeout(240_000);

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const id = () => `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const web = () => request(app.getHttpServer());
  /** The queue's own worker may be on the same rows: wait until none is untouched. */
  const work = async () => {
    for (let tries = 0; tries < 100; tries += 1) {
      await app.get(IntakeService, { strict: false }).sweep();
      const untouched = await inCompany(crm, () => crm.prisma.crmSubmission.count({ where: { companyId: crm.owner.companyId, state: 'NEW', attempts: 0 } }));
      if (untouched === 0) return;
      await new Promise((done) => setTimeout(done, 100));
    }
  };
  const notice = (pairs: Array<{ page: string; lead: string }>) => JSON.stringify({ object: 'page', entry: pairs.map(({ page, lead }) => ({ id: page, time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: lead, page_id: page, form_id: '1' } }] })) });
  const send = (body: string, secret = APP_SECRET) =>
    web().post('/api/v1/public/crm/meta/webhook').set('content-type', 'application/json').set('x-hub-signature-256', `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`).send(body);
  const aLead = (phone: string, more: Json = {}) => {
    const leadgen = id();
    meta.state.leads.set(leadgen, { id: leadgen, platform: 'fb', campaign_name: 'Diwali offer', field_data: [{ name: 'full_name', values: ['Meena'] }, { name: 'phone_number', values: [`+91${phone}`] }, { name: 'how_many?', values: ['10'] }], ...more });
    return leadgen;
  };
  const leadsOf = (company: CrmCompany, phone: string) =>
    inCompany(company, async () => {
      const points = await company.prisma.crmContactPoint.findMany({ where: { companyId: company.owner.companyId, value: `+91${phone}` } });
      return company.prisma.crmLead.findMany({ where: { companyId: company.owner.companyId, personId: { in: points.map((one) => one.personId) } } });
    });
  const pagesOf = async (company: CrmCompany) => (await company.call(company.owner.token, 'get', '/crm/meta-pages', 200)).pages as Json[];
  const formOf = async (company: CrmCompany) => (await company.call(company.owner.token, 'post', '/crm/forms', 201, { name: `Meta ${randomUUID().slice(0, 6)}`, shopId: company.shopA, active: false, content: { title: 'Ask us' } })).id as string;
  /** Signs in with Meta, then feeds a Page into a lead form. */
  const connected = async (company: CrmCompany) => {
    const page = { id: id(), name: `Page ${randomUUID().slice(0, 6)}` };
    meta.state.pages = [page];
    await company.call(company.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' });
    const row = (await pagesOf(company)).find((one) => one.pageId === page.id)!;
    await company.call(company.owner.token, 'put', `/crm/meta-pages/${row.id}`, 200, { formId: await formOf(company) });
    return { ...page, rowId: row.id as string };
  };
  const on = { ...STARTER_SETUP.features, forms: true, metaLeads: true };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.WHATSAPP_BUSINESS_GRAPH_URL = await meta.listen();
    process.env.META_APP_ID = APP_ID;
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    process.env.META_LEADS_CONFIG_ID = '222';
    process.env.META_LEADS_VERIFY_TOKEN = 'verify-me';
    app = await createE2eApp();
    crm = await crmCompany(app);
    other = await crmCompany(app);
    await crm.publish({ features: on });
    await other.publish({ features: on });
  });
  afterAll(async () => {
    meta.server.close();
    if (app) await app.close();
  });
  beforeEach(() => {
    meta.state.mode = 'ok';
    meta.state.refuse.clear();
    meta.state.onlyInToken = false;
    meta.state.gone = [];
  });

  it("answers Meta's check of the address only with the right word", async () => {
    if (!E2E_DB_ENABLED) return;
    const url = '/api/v1/public/crm/meta/webhook?hub.mode=subscribe&hub.challenge=12345&hub.verify_token=';
    expect((await web().get(`${url}verify-me`).expect(200)).text).toBe('12345');
    await web().get(`${url}wrong`).expect(403);
    // What is echoed comes from the address, so it must never be read as a web page.
    const echoed = await web().get(`/api/v1/public/crm/meta/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=${encodeURIComponent('<script>alert(1)</script>')}`).expect(200);
    expect(echoed.headers['content-type']).toMatch(/^text\/plain/);
    expect(echoed.text).not.toContain('<');
  });

  it('connects the Pages of a sign-in and never gives a token out', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = { id: id(), name: 'My shop page' };
    meta.state.pages = [page];
    await crm.call(crm.owner.token, 'post', '/crm/meta-pages/connect', 400, { code: 'bad' });
    const added = await crm.call(crm.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' });
    expect(added).toEqual({ added: 1, taken: [] });
    const listed = await crm.call(crm.owner.token, 'get', '/crm/meta-pages', 200);
    expect(listed).toMatchObject({ login: { appId: APP_ID, configId: '222' }, pages: expect.arrayContaining([expect.objectContaining({ pageId: page.id, name: 'My shop page', formId: null })]) });
    expect(JSON.stringify(listed)).not.toContain('page-token');
    expect(meta.state.subscribed.has(page.id)).toBe(false);
    const stored = await inCompany(crm, () => crm.prisma.crmMetaPage.findFirstOrThrow({ where: { pageId: page.id } }));
    expect(stored.accessToken).not.toContain('page-token');
    // Another company cannot take a Page that is connected here.
    expect(await other.call(other.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' })).toEqual({ added: 0, taken: ['My shop page'] });
    expect((await pagesOf(other)).some((one) => one.pageId === page.id)).toBe(false);
  });

  it('makes one lead of a notice, also when Meta sends it twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    expect(meta.state.subscribed.has(page.id)).toBe(true);
    const phone = digits();
    const leadgen = aLead(phone);
    await send(notice([{ page: page.id, lead: leadgen }])).expect(200);
    await send(notice([{ page: page.id, lead: leadgen }])).expect(200);
    await work();
    const leads = await leadsOf(crm, phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'facebook', campaign: 'Diwali offer', shopId: crm.shopA, need: 'how many?: 10' });
    const [sent] = await crm.call(crm.owner.token, 'get', `/crm/leads/${leads[0].id}/submissions`, 200);
    expect(sent).toMatchObject({ via: 'META', name: 'Meena', phone: `+91${phone}`, answers: [{ question: 'how many?', answer: '10' }], agreed: [] });
  });

  it('keeps Instagram apart, and counts the dummy lead of the testing tool as a test', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    const phone = digits();
    const dummy = aLead(digits(), { field_data: [{ name: 'full_name', values: ['<test lead: dummy data for full_name>'] }] });
    await send(notice([{ page: page.id, lead: aLead(phone, { platform: 'ig' }) }, { page: page.id, lead: dummy }])).expect(200);
    await work();
    expect((await leadsOf(crm, phone))[0]).toMatchObject({ sourceKey: 'instagram' });
    expect((await pagesOf(crm)).find((one) => one.pageId === page.id)).toMatchObject({ received: 1, tests: 1 });
  });

  it('keeps nothing that Meta did not sign', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    const phone = digits();
    const body = notice([{ page: page.id, lead: aLead(phone) }]);
    await send(body, 'somebody-else').expect(401);
    await web().post('/api/v1/public/crm/meta/webhook').set('content-type', 'application/json').send(body).expect(401);
    await work();
    expect(await leadsOf(crm, phone)).toEqual([]);
  });

  it('serves the company that is switched on when the other one in the same notice is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const [mine, theirs] = [await connected(crm), await connected(other)];
    await other.publish({ features: { ...on, metaLeads: false } });
    const [kept, dropped] = [digits(), digits()];
    await send(notice([{ page: '1', lead: aLead(digits()) }, { page: theirs.id, lead: aLead(dropped) }, { page: mine.id, lead: aLead(kept) }])).expect(200);
    await work();
    expect(await leadsOf(crm, kept)).toHaveLength(1);
    expect(await inCompany(other, () => other.prisma.crmSubmission.count({ where: { companyId: other.owner.companyId } }))).toBe(0);
    expect((await other.call(other.owner.token, 'get', '/crm/meta-pages', 403)).code).toBe('CRM_FEATURE_OFF');
    await other.publish({ features: on });
  });

  it('waits while Meta is down without holding up other leads, and takes them when it is back', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    const [first, second, direct] = [digits(), digits(), digits()];
    const hooked = await formOf(other);
    await other.call(other.owner.token, 'put', `/crm/forms/${hooked}`, 200, { name: 'Partner', shopId: other.shopA, active: false, content: { title: 'Ask us' } });
    meta.state.mode = 'down';
    await send(notice([{ page: page.id, lead: aLead(first) }, { page: page.id, lead: aLead(second) }])).expect(200);
    const form = await inCompany(other, () => other.prisma.crmForm.findUniqueOrThrow({ where: { id: hooked } }));
    await app.get(IntakeService, { strict: false }).keep({ form, via: 'HOOK', externalId: randomUUID(), typed: { name: 'Direct', phone: `+91${direct}`, email: null, city: null, message: null, answers: [], campaign: null, ticks: [], textVersion: null } });
    await work();
    // The queue's own worker may be the one holding it.
    for (let tries = 0; tries < 100 && (await leadsOf(other, direct)).length === 0; tries += 1) await new Promise((done) => setTimeout(done, 100));
    expect(await leadsOf(other, direct)).toHaveLength(1);
    expect(await leadsOf(crm, first)).toEqual([]);
    meta.state.mode = 'ok';
    // A day later, so both are due however often they were tried; again while the queue's own worker holds one.
    const made = async () => (await leadsOf(crm, first)).length + (await leadsOf(crm, second)).length;
    for (let tries = 0; tries < 100 && (await made()) < 2; tries += 1) {
      await app.get(IntakeService, { strict: false }).sweep(new Date(Date.now() + 25 * 3_600_000));
      await new Promise((done) => setTimeout(done, 100));
    }
    expect(await leadsOf(crm, first)).toHaveLength(1);
    expect(await leadsOf(crm, second)).toHaveLength(1);
  });

  it('keeps the other Pages when Meta refuses one, and says why beside it', async () => {
    if (!E2E_DB_ENABLED) return;
    const [one, two] = [await connected(crm), await connected(crm)];
    meta.state.pages = [one, two].map(({ id: pageId, name }) => ({ id: pageId, name }));
    meta.state.refuse.add(one.id);
    await crm.call(crm.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' });
    const pages = await pagesOf(crm);
    expect(pages.find((row) => row.pageId === one.id)).toMatchObject({ lastError: 'You do not have permission on this Page. Connect the Page again to sign in anew.' });
    expect(pages.find((row) => row.pageId === two.id)).toMatchObject({ lastError: null });
  });

  it('finds the Pages from the token when Meta lists none for the sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = { id: id(), name: 'Only in the token' };
    meta.state.pages = [page];
    meta.state.onlyInToken = true;
    meta.state.gone = [id()];
    expect(await crm.call(crm.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' })).toEqual({ added: 1, taken: [] });
    expect((await pagesOf(crm)).find((row) => row.pageId === page.id)).toMatchObject({ name: 'Only in the token' });
  });

  it('after a sign-in again, reads what a dead token could not', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    const phone = digits();
    meta.state.mode = 'expired';
    await send(notice([{ page: page.id, lead: aLead(phone) }])).expect(200);
    await work();
    expect(await leadsOf(crm, phone)).toEqual([]);
    expect((await pagesOf(crm)).find((one) => one.pageId === page.id)).toMatchObject({ waiting: 1, lastError: 'Error validating access token. Connect the Page again to sign in anew.' });
    // As after eight tries: given up.
    await inCompany(crm, () => crm.prisma.crmSubmission.updateMany({ where: { companyId: crm.owner.companyId, state: 'NEW', via: 'META' }, data: { state: 'FAILED', attempts: 8 } }));
    meta.state.mode = 'ok';
    meta.state.pages = [{ id: page.id, name: page.name }];
    await crm.call(crm.owner.token, 'post', '/crm/meta-pages/connect', 200, { code: 'one-time' });
    await work();
    expect(await leadsOf(crm, phone)).toHaveLength(1);
    expect((await pagesOf(crm)).find((one) => one.pageId === page.id)).toMatchObject({ waiting: 0, failed: 0, lastError: null });
  });

  it('stops listening to a Page that is disconnected', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await connected(crm);
    await crm.call(crm.owner.token, 'delete', `/crm/meta-pages/${page.rowId}`, 200);
    expect(meta.state.subscribed.has(page.id)).toBe(false);
    const phone = digits();
    await send(notice([{ page: page.id, lead: aLead(phone) }])).expect(200);
    await work();
    expect(await leadsOf(crm, phone)).toEqual([]);
  });

  it('lets only somebody who looks after the whole company connect a Page', async () => {
    if (!E2E_DB_ENABLED) return;
    const sales = await crm.person('Sunil');
    await crm.call(sales.token, 'get', '/crm/meta-pages', 403);
    await crm.call(sales.token, 'post', '/crm/meta-pages/connect', 403, { code: 'one-time' });
  });
});
