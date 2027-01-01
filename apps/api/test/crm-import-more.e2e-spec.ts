import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { BinService } from '../src/modules/crm/bin/bin.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const field = (key: string, label: string, type: string, choices: string[] = []) => ({ key, label, type, choices, active: true });

/** Lists of people, companies and deals, known ones updated, and the exports (#1171). */
describe('importing more than leads (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun] = [] as unknown as Person[];
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: { ...STARTER_SETUP.features, deals: true }, fields: [field('visit', 'Wants a visit', 'yes_no'), field('buyer', 'Kind of buyer', 'choice', ['Retailer', 'Dealer'])] as never });
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => { if (app) await app.close(); });

  const boss = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  async function send(path: string, status: number, rows: string[][], fields: Json) {
    let req = crm.send(crm.owner.token, 'post', `/crm/imports${path}`).attach('file', Buffer.from(rows.map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n')), 'list.csv');
    for (const [key, value] of Object.entries(fields)) req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value));
    const res = await req;
    expect({ status: res.status, body: res.body }).toMatchObject({ status });
    return status < 400 ? res.body.data : (res.body.error ?? res.body);
  }
  /** Reads, checks and saves a list as the page does. */
  async function bring(what: string, rows: string[][], more: Json = {}) {
    const { columns } = await send('/read', 200, rows, { what });
    const base = { what, columns, shopId: crm.shopA };
    const checked = await send('/check', 200, rows, base);
    return { columns, checked, done: await send('', 200, rows, { ...base, sourceKey: 'exhibition', owner: 'none', agreed: 'unknown', known: 'skip', key: randomUUID(), ...more }) };
  }
  const number = () => `7${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const csv = async (path: string, as = crm.owner.token) => (await crm.send(as, 'get', `/crm${path}`).expect(200)).text;

  it('adds people without an enquiry, once each, and takes back those nobody used', async () => {
    if (!E2E_DB_ENABLED) return;
    const [a, b] = [number(), number()];
    const { checked, done } = await bring('people', [['Name', 'Mobile', 'Firm', 'City'], ['Anu', a, 'Anu Stores', 'Salem'], ['Anu again', a, '', ''], ['Balu', b, '', '']], { owner: priya.id });
    expect(checked).toMatchObject({ rows: 3, fresh: 3, known: 0, errors: 0 });
    expect(done).toMatchObject({ what: 'people', rows: 3, added: 2, skipped: 1 });
    const mine = (await crm.call(priya.token, 'get', '/crm/people?limit=100', 200)).items;
    expect(mine.map((one: Json) => [one.name, one.organisation, one.leads.length])).toEqual([['Anu', 'Anu Stores', 0], ['Balu', null, 0]]);
    expect((await crm.call(arun.token, 'get', '/crm/people?limit=100', 200)).items).toEqual([]);
    // A lead for one of them goes to the person who is there, also from a list.
    await bring('leads', [['Name', 'Mobile', 'Interested in'], ['Anu S', a, 'Shelves']], { known: 'add', owner: priya.id });
    expect((await crm.call(priya.token, 'get', '/crm/people?q=Anu', 200)).items).toMatchObject([{ name: 'Anu', leads: [{ need: 'Shelves' }] }]);
    expect(await boss('post', `/imports/${done.id}/take-back`, 200)).toEqual({ removed: 1, kept: 1 });
    expect((await crm.call(priya.token, 'get', '/crm/people?limit=100', 200)).items.map((one: Json) => one.name)).toEqual(['Anu']);
  });

  it('changes what is known, says so before, and keeps the old values for 30 days', async () => {
    if (!E2E_DB_ENABLED) return;
    const [phone, his] = [number(), number()];
    const lead = await crm.lead(crm.owner.token, { name: 'Meena', phone, city: 'Chennai', organisation: 'Meena Traders' });
    const rows = [['Name', 'Mobile', 'Firm', 'City', 'E-mail'], ['Meena R', phone, 'Meena Group', '', 'new@example.com'], ['Fresh One', his, '', 'Erode', '']];
    const { checked, done } = await bring('people', rows, { known: 'update' });
    expect(checked).toMatchObject({ known: 1, changing: 1, updates: [{ row: 2, changes: [{ field: 'name', from: 'Meena', to: 'Meena R' }, { field: 'organisation', from: 'Meena Traders', to: 'Meena Group' }] }] });
    expect(done).toMatchObject({ added: 1, updated: 1, skipped: 0, hasOldValues: true });
    // An empty cell changes nothing, and a list never changes a number or an email.
    expect(await boss('get', `/leads/${lead.id}`, 200)).toMatchObject({ name: 'Meena R', city: 'Chennai', organisation: 'Meena Group', email: null });
    expect(await csv(`/imports/${done.id}/old-values`)).toContain('2,Meena R,Company,Meena Traders,Meena Group');
    await crm.call(priya.token, 'get', `/crm/imports/${done.id}/old-values`, 403);
    await app.get(BinService).sweep(new Date(Date.now() + 31 * 86_400_000));
    await boss('get', `/imports/${done.id}/old-values`, 404);
  });

  it('leaves a colleague\'s own words alone when a person of the staff imports', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = number();
    const lead = await crm.lead(priya.token, { name: 'Her Words', phone });
    // The owner sees both; who sees none of them changes nothing (`personUpdates` asks the rule for people).
    await crm.lead(arun.token, { name: 'His Words', phone });
    const { checked, done } = await bring('people', [['Name', 'Mobile'], ['New Words', phone]], { known: 'update' });
    expect(checked).toMatchObject({ changing: 0, leftOut: 1, leftOutSample: [{ row: 2, reason: 'There are several of them in this shop. Merge them first' }] });
    expect(done).toMatchObject({ added: 0, updated: 0, skipped: 1 });
    expect((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200)).name).toBe('Her Words');
  });

  it('adds companies and updates them by their GSTIN', async () => {
    if (!E2E_DB_ENABLED) return;
    const name = `Firm ${randomUUID().slice(0, 6)}`;
    const head = ['Company', 'GSTIN', 'City'];
    expect((await bring('companies', [head, [name, '27AAPFU0939F1ZV', 'Pune']])).done).toMatchObject({ added: 1 });
    expect((await bring('companies', [head, [`${name} Ltd`, '27AAPFU0939F1ZV', 'Mumbai']], { known: 'update' })).done).toMatchObject({ added: 0, updated: 1 });
    expect((await boss('get', `/organisations?q=${encodeURIComponent(name)}`, 200)).items).toMatchObject([{ name: `${name} Ltd`, city: 'Mumbai' }]);
    await send('', 400, [head, ['X', '', '']], { what: 'companies', columns: ['name', 'gstin', 'city'], shopId: crm.shopA, owner: 'none', agreed: 'unknown', known: 'add', key: randomUUID() });
  });

  it('fills the own fields of the shop, and refuses what does not fit', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = [['Name', 'Mobile', 'Wants a visit', 'Kind of buyer'], ['Own Fields', number(), 'Yes', 'dealer'], ['Wrong One', number(), 'perhaps', '']];
    const { columns, checked, done } = await bring('leads', rows);
    expect(columns).toEqual(['name', 'phone', 'field:visit', 'field:buyer']);
    expect(checked.problems).toMatchObject([{ row: 3, problem: 'Wants a visit: choose yes or no' }]);
    expect(done).toMatchObject({ added: 1, skipped: 1 });
    expect((await boss('get', '/leads?q=Own%20Fields', 200)).items[0].answers).toEqual({ visit: true, buyer: 'Dealer' });
  });

  it('adds deals with their leads, starts no automation, and takes them back together', async () => {
    if (!E2E_DB_ENABLED) return;
    const rows = [['Name', 'Mobile', 'Deal name', 'Stage', 'Deal value', 'Closing date'], ['Deal Maker', number(), 'Forty chairs', 'New', '1,20,000', '05/02/2027'], ['Too Far', number(), 'x', 'Won', '', '']];
    const { checked, done } = await bring('deals', rows, { owner: priya.id });
    expect(checked.problems).toMatchObject([{ row: 3, problem: 'There is no open stage "Won"' }]);
    expect(done).toMatchObject({ what: 'deals', added: 1 });
    const [deal] = (await crm.call(priya.token, 'get', '/crm/deals?q=Forty', 200)).items;
    expect(deal).toMatchObject({ title: 'Forty chairs', value: '120000', expectedOn: '2027-02-05', stageKind: 'OPEN', owner: { id: priya.id }, leadId: expect.any(String) });
    expect(await crm.prisma.crmDealEvent.count({ where: { dealId: deal.id, autoSeenAt: null } })).toBe(0);

    const file = await csv('/deals/export?q=Forty');
    expect(file.split('\r\n')[1]).toMatch(/^Forty chairs,Deal Maker,,7\d{9},,[^,]+,New,120000,2027-02-05,/);
    expect((await csv('/people/export?q=Deal%20Maker')).split('\r\n')[1]).toMatch(/^Deal Maker,7\d{9},/);
    for (const path of ['/deals/export', '/people/export']) await crm.call(priya.token, 'get', `/crm${path}`, 403);

    expect(await boss('post', `/imports/${done.id}/take-back`, 200)).toEqual({ removed: 1, kept: 0 });
    await boss('get', `/deals/${deal.id}`, 404);
    // One that somebody works on stays with its lead.
    const second = await bring('deals', rows.slice(0, 2), { owner: priya.id, known: 'add' });
    const [kept] = (await crm.call(priya.token, 'get', '/crm/deals?q=Forty', 200)).items;
    await crm.call(priya.token, 'post', '/crm/tasks', 201, { title: 'Call them', dealId: kept.id, dueAt: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await boss('post', `/imports/${second.done.id}/take-back`, 200)).toEqual({ removed: 0, kept: 1 });
  });
});
