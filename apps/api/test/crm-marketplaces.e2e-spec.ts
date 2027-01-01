import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { MarketplaceRefusal, type Answer } from '../src/modules/crm/marketplaces/connector';
import { MarketplaceFetcher } from '../src/modules/crm/marketplaces/marketplace-fetcher.service';
import { MarketplaceWeb } from '../src/modules/crm/marketplaces/marketplace-web';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** Enquiries of IndiaMART, TradeIndia and JustDial become leads (#1174). The marketplaces are stand-ins: none is ever asked. */
describe('CRM leads from marketplaces (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  jest.setTimeout(240_000);

  /** What a marketplace answers to a key. Without an entry it has no leads. */
  const answers = new Map<string, (query: Record<string, string>) => Answer>();
  const asked: { address: string; query: Record<string, string> }[] = [];
  const askedWith = (key: string) => asked.filter(({ query }) => (query.glusr_crm_key ?? query.key) === key);
  const pulled = (rows: Json[]) => (): Answer => ({ status: 200, text: JSON.stringify({ CODE: 200, STATUS: 'SUCCESS', RESPONSE: rows }) });

  const inCompany = <T>(company: CrmCompany, work: () => Promise<T>) => TenantContext.run({ companyId: company.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const number = () => String(Math.floor(Math.random() * 1e12));
  const aKey = () => `made-up-${randomUUID()}`;
  const web = () => request(app.getHttpServer());
  const boss = (method: 'get' | 'post' | 'put' | 'delete', path: string, status: number, body?: Json, company = crm) => company.call(company.owner.token, method, `/crm/marketplaces${path}`, status, body);
  const listed = async (id: string, company = crm): Promise<Json> => (await boss('get', '', 200, undefined, company)).connections.find((one: Json) => one.id === id);
  /** One connection per marketplace and shop: the one before is taken away first. */
  const connect = async (marketplace: string, more: Json = {}, company = crm): Promise<{ id: string; path: string }> => {
    const shopId = (more.shopId as string) ?? company.shopA;
    for (const one of (await boss('get', '', 200, undefined, company)).connections as Json[]) if (one.marketplace === marketplace && one.shopId === shopId) await boss('delete', `/${one.id}`, 200, undefined, company);
    return boss('post', '', 201, { marketplace, shopId, ...more }, company);
  };
  /** The queue's own worker may be on the same rows: wait until none is untouched. */
  const work = async (company = crm) => {
    for (let tries = 0; tries < 100; tries += 1) {
      await app.get(IntakeService, { strict: false }).sweep();
      if ((await inCompany(company, () => company.prisma.crmSubmission.count({ where: { companyId: company.owner.companyId, state: 'NEW', attempts: 0 } }))) === 0) return;
      await new Promise((done) => setTimeout(done, 100));
    }
  };
  /** Its turn to be fetched is now. The queue's own worker may take it: wait for what came of it. */
  const fetchNow = async (id: string, company = crm) => {
    const row = () => inCompany(company, () => company.prisma.crmMarketplace.findUniqueOrThrow({ where: { id } }));
    await inCompany(company, () => company.prisma.crmMarketplace.update({ where: { id }, data: { nextFetchAt: new Date(Date.now() - 1_000), answeredAt: null, lastError: null } }));
    for (let tries = 0; tries < 100; tries += 1) {
      await app.get(MarketplaceFetcher, { strict: false }).sweep();
      const now = await row();
      if (now.answeredAt || now.lastError) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    await work(company);
    return row();
  };
  const leadsOf = (phone: string, company = crm) =>
    inCompany(company, async () => {
      const points = await company.prisma.crmContactPoint.findMany({ where: { companyId: company.owner.companyId, value: `+91${phone}` } });
      return company.prisma.crmLead.findMany({ where: { companyId: company.owner.companyId, personId: { in: points.map((one) => one.personId) } }, include: { contact: true, events: true } });
    });
  /** As IndiaMART writes it, in the time of India. */
  const indiamart = (phone: string, more: Json = {}): Json => ({
    UNIQUE_QUERY_ID: number(), QUERY_TYPE: 'W', QUERY_TIME: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 19).replace('T', ' '), SENDER_NAME: 'Asha', SENDER_MOBILE: `+91-${phone}`, SENDER_EMAIL: '', SENDER_COMPANY: 'Asha Traders', SENDER_CITY: 'Salem', SENDER_COUNTRY_ISO: 'IN',
    QUERY_PRODUCT_NAME: 'Steel rack', QUERY_MCAT_NAME: 'Storage racks', QUERY_MESSAGE: 'Please send the price.', ...more,
  });
  const push = (path: string, row: Json) => web().post(path).send({ CODE: 200, STATUS: 'SUCCESS', RESPONSE: row });
  const on = { ...STARTER_SETUP.features, marketplaces: true };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    jest.spyOn(app.get(MarketplaceWeb, { strict: false }), 'ask').mockImplementation(async (address, query) => {
      asked.push({ address, query });
      return answers.get(query.glusr_crm_key ?? query.key)?.(query) ?? { status: 200, text: JSON.stringify(query.userid ? [] : { CODE: 204, STATUS: 'FAILURE', RESPONSE: [] }) };
    });
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    await crm.publish({ features: on, assignment: [{ shopIds: [], sources: ['indiamart'], cities: ['Salem'], productGroups: ['Storage racks'], userIds: [priya.id] }] });
  });
  afterAll(async () => {
    if (!app) return;
    // Nothing stays that another suite would fetch from.
    await TenantContext.runWithSystemAccess(async () => await crm.prisma.crmMarketplace.deleteMany());
    await app.close();
  });

  it('is off until SoftDigit switches it on', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await crmCompany(app);
    expect((await boss('get', '', 403, undefined, other)).code).toBe('CRM_FEATURE_OFF');
  });

  it('makes one lead of an IndiaMART enquiry, given away by a rule for its source, city and product, also when it is sent twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id, path } = await connect('indiamart');
    const phone = digits();
    const row = indiamart(phone);
    await push(path, row).expect(200);
    await push(path, row).expect(200);
    await work();
    await push(path, row).expect(200);
    await work();
    const leads = await leadsOf(phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'indiamart', productGroup: 'Storage racks', need: 'Steel rack: Please send the price.', ownerId: priya.id, shopId: crm.shopA, contact: { name: 'Asha', city: 'Salem' } });
    expect(leads[0]!.events.filter((one) => one.type === 'ENQUIRED_AGAIN')).toEqual([]);
    expect((await crm.call(priya.token, 'get', `/crm/leads/${leads[0]!.id}/submissions`, 200))[0]).toMatchObject({ via: 'MARKETPLACE', form: 'IndiaMART', answers: expect.arrayContaining([{ question: 'Product asked for', answer: 'Steel rack' }, { question: 'Company', answer: 'Asha Traders' }]), agreed: [] });
    expect(await listed(id)).toMatchObject({ received: 1, waiting: 0, failed: 0, problem: null, lastLead: { at: expect.any(String), product: 'Steel rack' } });
  });

  it('puts an enquiry of somebody who is known on their open lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const { path } = await connect('indiamart');
    const phone = digits();
    const lead = await crm.lead(crm.owner.token, { phone, name: 'Known one', need: 'A table' });
    await push(path, indiamart(phone)).expect(200);
    await work();
    const leads = await leadsOf(phone);
    expect(leads.map((one) => one.id)).toEqual([lead.id]);
    expect(leads[0]).toMatchObject({ sourceKey: 'walk_in', latestSourceKey: 'indiamart', need: 'A table', contact: { name: 'Known one' } });
    expect(leads[0]!.events.filter((one) => one.type === 'ENQUIRED_AGAIN')).toHaveLength(1);
  });

  it('refuses a wrong secret, an old address and an unknown one, and keeps nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id, path } = await connect('indiamart');
    const phone = digits();
    await push(path.replace(/[^/]+$/, 'x'.repeat(32)), indiamart(phone)).expect(404);
    await push(`/api/v1/public/crm/marketplaces/${'x'.repeat(32)}/${'x'.repeat(32)}`, indiamart(phone)).expect(404);
    const fresh = await boss('post', `/${id}/address`, 200);
    await push(path, indiamart(phone)).expect(404);
    expect(await inCompany(crm, () => crm.prisma.crmSubmission.count({ where: { formId: id } }))).toBe(0);
    await push(fresh.path, indiamart(phone)).expect(200);
    // The address is shown once: only the hash of its secret is kept.
    const secret = (fresh.path as string).split('/').pop()!;
    expect(JSON.stringify([await boss('get', '', 200), await inCompany(crm, () => crm.prisma.crmMarketplace.findMany())])).not.toContain(secret);
  });

  it('says nothing is wrong to IndiaMART, and the shop what could not be read', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id, path } = await connect('indiamart');
    await web().post(path).send({}).expect(200);
    expect(await listed(id)).toMatchObject({ received: 0, problem: null });
    await push(path, { SOMETHING: 'else' }).expect(200);
    expect((await listed(id)).problem).toContain('could not read');
    await push(path, indiamart(digits())).expect(200);
    expect(await listed(id)).toMatchObject({ received: 1, problem: null });
  });

  it('fetches from IndiaMART with the key of the shop, and the same enquiry by both ways is one lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = aKey();
    const { id, path } = await connect('indiamart', { keys: { key } });
    const [both, only] = [digits(), digits()];
    const sent = indiamart(both);
    await push(path, sent).expect(200);
    answers.set(key, pulled([sent, indiamart(only)]));
    const first = await fetchNow(id);
    expect(await leadsOf(both)).toHaveLength(1);
    expect(await leadsOf(only)).toHaveLength(1);
    expect(first).toMatchObject({ failures: 0, lastError: null, fetchedTo: expect.any(Date) });
    // Not again within the time IndiaMART asks for.
    expect(first.nextFetchAt!.getTime() - first.triedAt!.getTime()).toBeGreaterThanOrEqual(5 * 60_000);
    const before = askedWith(key).length;
    await app.get(MarketplaceFetcher, { strict: false }).sweep();
    expect(askedWith(key)).toHaveLength(before);
    expect(askedWith(key)[0]!.query).toMatchObject({ start_time: expect.stringMatching(/^\d\d-[A-Z][a-z]{2}-\d{4}\d\d:\d\d:\d\d$/), end_time: expect.any(String) });
    // Neither shown, nor kept as it is, nor written into the history.
    const kept = await inCompany(crm, async () => [await crm.prisma.crmMarketplace.findMany(), await crm.prisma.auditLog.findMany({ where: { companyId: crm.owner.companyId, entityType: 'CrmMarketplace' } })]);
    expect(kept[1]!.length).toBeGreaterThan(0);
    expect(JSON.stringify([kept, await boss('get', '', 200)])).not.toContain(key);
  });

  it('stops at a refused key, says so, and goes on with a new one', async () => {
    if (!E2E_DB_ENABLED) return;
    const [dead, good] = [aKey(), aKey()];
    const { id, path } = await connect('indiamart', { keys: { key: dead } });
    answers.set(dead, () => ({ status: 200, text: JSON.stringify({ CODE: 401, STATUS: 'FAILURE', MESSAGE: 'Pull API Key that you are using is incorrect', RESPONSE: [] }) }));
    expect(await fetchNow(id)).toMatchObject({ nextFetchAt: null });
    expect(await listed(id)).toMatchObject({ stopped: true, problem: expect.stringContaining('did not accept your key') });
    const times = askedWith(dead).length;
    await app.get(MarketplaceFetcher, { strict: false }).sweep(new Date(Date.now() + 86_400_000));
    expect(askedWith(dead)).toHaveLength(times);
    // What IndiaMART sends by itself still comes in, and does not take the message away.
    await push(path, indiamart(digits())).expect(200);
    expect(await listed(id)).toMatchObject({ stopped: true, received: 1, problem: expect.stringContaining('did not accept your key') });
    await boss('put', `/${id}/keys`, 400, { keys: { key: ' ' } });
    await boss('put', `/${id}/keys`, 200, { keys: { key: good } });
    const row = await inCompany(crm, () => crm.prisma.crmMarketplace.findUniqueOrThrow({ where: { id } }));
    // The new key waits, too: IndiaMART was asked a moment ago.
    expect(row.nextFetchAt!.getTime()).toBeGreaterThan(Date.now());
    const phone = digits();
    answers.set(good, pulled([indiamart(phone)]));
    await fetchNow(id);
    expect(await leadsOf(phone)).toHaveLength(1);
    expect(await listed(id)).toMatchObject({ stopped: false, problem: null });
  });

  it('waits longer each time it gets no answer, and when it is asked to', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = aKey();
    const { id } = await connect('indiamart', { keys: { key } });
    answers.set(key, () => { throw new MarketplaceRefusal('DOWN'); });
    const waits: number[] = [];
    for (let time = 0; time < 2; time += 1) {
      const row = await fetchNow(id);
      waits.push(row.nextFetchAt!.getTime() - row.triedAt!.getTime());
    }
    expect(waits.map((one) => one / 60_000)).toEqual([10, 20]);
    expect(await listed(id)).toMatchObject({ stopped: false, problem: expect.stringContaining('did not answer') });
    answers.set(key, () => ({ status: 429, text: '{"CODE":429}' }));
    const busy = await fetchNow(id);
    expect((busy.nextFetchAt!.getTime() - busy.triedAt!.getTime()) / 60_000).toBe(30);
  });

  it('fetches from TradeIndia, and takes each enquiry once however often it is listed', async () => {
    if (!E2E_DB_ENABLED) return;
    await boss('post', '', 400, { marketplace: 'tradeindia', shopId: crm.shopA });
    const key = aKey();
    const { id, path } = await connect('tradeindia', { keys: { userId: '11', profileId: '22', key } });
    expect(path).toBeNull();
    const phone = digits();
    const row = { rfi_id: number(), sender_name: 'Ravi', sender_mobile: phone, sender_city: 'Madurai', product_name: 'Steel racks', message: 'Need 20', generated_date: '2027-01-01' };
    answers.set(key, () => ({ status: 200, text: JSON.stringify([row]) }));
    await fetchNow(id);
    await fetchNow(id);
    const leads = await leadsOf(phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'tradeindia', productGroup: 'Steel racks', need: 'Steel racks: Need 20', contact: { city: 'Madurai' } });
    expect(leads[0]!.events.filter((one) => one.type === 'ENQUIRED_AGAIN')).toEqual([]);
    expect(askedWith(key)[0]).toMatchObject({ address: 'https://www.tradeindia.com/utils/my_inquiry.html', query: { userid: '11', profile_id: '22', page_no: '1' } });
    await boss('delete', `/${id}/keys`, 400);
    await boss('post', `/${id}/address`, 400);
  });

  it('takes an enquiry that JustDial puts into the address, and answers as it expects', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id, path } = await connect('justdial');
    const [first, second] = [digits(), digits()];
    const query = { leadid: number(), prefix: 'Ms', name: 'Kavya', mobile: first, category: 'Furniture Dealers', city: 'Chennai' };
    for (let time = 0; time < 2; time += 1) {
      const said = await web().get(path).query(query).expect(200);
      expect(said.text).toBe('RECEIVED');
      expect(said.headers['content-type']).toMatch(/^text\/plain/);
    }
    await web().post(path).type('form').send({ ...query, leadid: number(), mobile: second }).expect(200);
    await work();
    expect(await leadsOf(first)).toHaveLength(1);
    expect((await leadsOf(second))[0]).toMatchObject({ sourceKey: 'justdial', productGroup: 'Furniture Dealers', contact: { name: 'Ms Kavya', city: 'Chennai' } });
    await web().get(path).query({ kunde: 'x', telefon: first }).expect(200);
    expect((await listed(id)).problem).toContain('kunde, telefon');
    await boss('put', `/${id}/keys`, 400, { keys: { key: aKey() } });
  });

  it('does not bring back somebody whose data was deleted, unless they ask again', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = aKey();
    const { id, path } = await connect('indiamart', { keys: { key } });
    const phone = digits();
    const row = indiamart(phone);
    await push(path, row).expect(200);
    await work();
    const [lead] = await leadsOf(phone);
    await crm.call(crm.owner.token, 'post', `/crm/people/${lead!.contactId}/erase`, 200, { askedBy: 'PERSON', confirmed: true });
    // The same one again, and another one from before, which only arrives now.
    answers.set(key, pulled([row, indiamart(phone, { QUERY_TIME: row.QUERY_TIME })]));
    await push(path, row).expect(200);
    await fetchNow(id);
    expect(await leadsOf(phone)).toEqual([]);
    expect(await inCompany(crm, () => crm.prisma.crmSubmission.findMany({ where: { formId: id } }))).toEqual([]);
    // A second passes: IndiaMART tells the time to the second.
    await new Promise((done) => setTimeout(done, 1_100));
    await push(path, indiamart(phone)).expect(200);
    await work();
    expect(await leadsOf(phone)).toHaveLength(1);
  });

  it('asks to send again while it is paused, and refuses when it is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const key = aKey();
    const { id, path } = await connect('indiamart', { keys: { key } });
    const phone = digits();
    const row = indiamart(phone);
    await boss('put', `/${id}`, 200, { active: false });
    const times = askedWith(key).length;
    await push(path, row).expect(503);
    await app.get(MarketplaceFetcher, { strict: false }).sweep(new Date(Date.now() + 86_400_000));
    expect(askedWith(key)).toHaveLength(times);
    expect(await listed(id)).toMatchObject({ active: false, received: 0 });
    await boss('put', `/${id}`, 200, { active: true });
    await push(path, row).expect(200);
    await work();
    expect(await leadsOf(phone)).toHaveLength(1);
    await crm.publish({ features: { ...on, marketplaces: false } });
    await push(path, indiamart(digits())).expect(404);
    await crm.publish({ features: on });
  });

  it('makes the lead also when the shop disconnects at that moment, and repeats nothing when it connects again', async () => {
    if (!E2E_DB_ENABLED) return;
    const { id, path } = await connect('indiamart');
    const phone = digits();
    const row = indiamart(phone);
    await push(path, row).expect(200);
    await boss('delete', `/${id}`, 200);
    await work();
    expect(await leadsOf(phone)).toHaveLength(1);
    await push(path, row).expect(404);
    const again = await connect('indiamart');
    await push(again.path, row).expect(200);
    await work();
    expect((await leadsOf(phone))[0]!.events.filter((one) => one.type === 'ENQUIRED_AGAIN')).toEqual([]);
  });

  it('is for who may change the setup, one connection to a shop, and one account to one shop', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(priya.token, 'get', '/crm/marketplaces', 403);
    await crm.call(priya.token, 'post', '/crm/marketplaces', 403, { marketplace: 'justdial', shopId: crm.shopA });
    const key = aKey();
    const { id } = await connect('indiamart', { keys: { key } });
    await boss('post', '', 409, { marketplace: 'indiamart', shopId: crm.shopA });
    await boss('post', '', 400, { marketplace: 'somewhere', shopId: crm.shopA });
    await boss('post', '', 403, { marketplace: 'indiamart', shopId: randomUUID() });
    const owner = { ...crm, owner: { ...crm.owner, token: await crm.signIn(crm.owner.user.id) } } as CrmCompany;
    expect((await boss('post', '', 409, { marketplace: 'indiamart', shopId: crm.shopB, keys: { key } }, owner)).message).toContain('another shop');
    await connect('indiamart', { shopId: crm.shopB, keys: { key: aKey() } }, owner);
    const other = await crmCompany(app);
    await other.publish({ features: on });
    expect((await boss('get', '', 200, undefined, other)).connections).toEqual([]);
    const tries: ['put' | 'post' | 'delete', string, Json?][] = [['put', `/${id}`, { active: false }], ['put', `/${id}/keys`, { keys: { key: aKey() } }], ['delete', `/${id}/keys`], ['post', `/${id}/address`], ['delete', `/${id}`]];
    for (const [method, path, body] of tries) await boss(method, path, 404, body, other);
    await boss('delete', `/${id}/keys`, 200);
    expect(await listed(id)).toMatchObject({ keysSet: false, addressSet: true, stopped: false });
  });

  it('keeps what came in a backup, and neither the address nor the keys', async () => {
    if (!E2E_DB_ENABLED) return;
    const company = await crmCompany(app);
    await company.publish({ features: on });
    const { path } = await connect('indiamart', { keys: { key: aKey() } }, company);
    await push(path, indiamart(digits())).expect(200);
    await work(company);
    const backups = app.get(TenantBackupService, { strict: false });
    const payload = backups.parseBackupBuffer(backups.serializeBackup(await inCompany(company, () => backups.exportCompany(company.owner.companyId))));
    const row = await inCompany(company, () => company.prisma.crmMarketplace.findFirstOrThrow({ where: { companyId: company.owner.companyId } }));
    for (const secret of [row.publicKey, row.secretHash!, row.credentials!]) expect(JSON.stringify(payload)).not.toContain(secret);
    const tag = randomUUID().slice(0, 8);
    const target = (await TenantContext.runWithSystemAccess(async () => await company.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await TenantContext.run({ companyId: target, inRLSTx: false, systemAccess: false }, async () => {
      await backups.applyTenantReplace(target, { ...payload, shops: payload.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, company.owner.user.id);
      expect(await company.prisma.crmSubmission.findMany({ where: { companyId: target } })).toMatchObject([{ via: 'MARKETPLACE', state: 'DONE', leadId: expect.any(String), data: { marketplace: 'indiamart', name: 'Asha' } }]);
      expect(await company.prisma.crmMarketplace.count({ where: { companyId: target } })).toBe(0);
    });
  });
});
