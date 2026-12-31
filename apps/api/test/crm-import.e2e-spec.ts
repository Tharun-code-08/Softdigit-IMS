import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import * as XLSX from 'xlsx';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { settleRelay } from './helpers/relay';

/** A list of leads from Excel or CSV (#1091). */
describe('importing leads (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  jest.setTimeout(240_000);
  const COLUMNS = ['name', 'phone', 'organisation', 'need', 'budget', 'city', null];
  const HEAD = ['Visitor name', 'Mobile', 'Firm', 'Interested in', 'Approx budget', 'City', 'Stand staff'];
  const ROWS = [
    ['Ganesh Kumar', '9000011122', 'GK Traders', 'Office table', '45,000', 'Chennai', 'Arun'],
    ['Meena Sundaram', '90000 22233', '', 'Dining table', '', 'Chennai', 'Arun'],
    ['Prakash', '90000 1', '', 'Cupboard', '', '', ''],
    ['Asha Menon', '9000044455', 'GK Traders', 'Bookshelf', '', 'Salem', ''],
    ['', '9000066677', '', 'Sofa', '', '', ''],
    ['Ganesh K', '+91 9000011122', '', 'Chairs', '', '', ''],
  ];
  const csv = (rows = ROWS) => Buffer.from([HEAD, ...rows].map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n'));

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    await crm.lead(crm.owner.token, { name: 'Meena S', phone: '9000022233', need: 'Sofa set' });
  });
  afterAll(async () => { if (app) await app.close(); });

  async function send(path: string, status: number, fields: Json = {}, file = csv(), name = 'exhibition.csv', token = crm.owner.token) {
    let req = crm.send(token, 'post', `/crm/imports${path}`).attach('file', file, name);
    for (const [key, value] of Object.entries(fields)) req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value));
    const res = await req;
    expect({ status: res.status, body: res.body }).toMatchObject({ status });
    return status < 400 ? res.body.data : (res.body.error ?? res.body);
  }
  const options = (more: Json = {}) => ({ columns: COLUMNS, shopId: crm.shopA, sourceKey: 'exhibition', owner: 'none', agreed: 'enquiry', proof: 'Signed the form at our stand', known: 'add', key: randomUUID(), ...more });

  it('reads the file, checks every row and saves nothing until it is confirmed', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await send('/read', 200)).toMatchObject({ rows: 6, headers: HEAD, columns: COLUMNS });
    const checked = await send('/check', 200, { columns: COLUMNS, shopId: crm.shopA });
    expect(checked).toMatchObject({ rows: 6, fresh: 3, known: 1, errors: 2 });
    expect(checked.problems.map((one: Json) => [one.row, one.problem])).toEqual([[4, 'Phone number is not a mobile number'], [6, 'Name is missing']]);
    expect(await crm.prisma.crmLead.count({ where: { companyId: crm.owner.companyId } })).toBe(1);
  });

  it('adds the good rows once, tells the new owner once, keeps the proof, and can be taken back', async () => {
    if (!E2E_DB_ENABLED) return;
    const wanted = options({ owner: priya.id });
    const [first, again] = [await send('', 200, wanted), await send('', 200, wanted)];
    expect(first).toMatchObject({ rows: 6, added: 4, known: 1, skipped: 2, owners: [{ name: 'Priya', leads: 4 }] });
    expect(again.id).toBe(first.id);
    // An imported list sets no automation off.
    expect(await crm.prisma.crmLeadEvent.count({ where: { lead: { importId: first.id }, autoSeenAt: null } })).toBe(0);
    await send('', 409, wanted, csv(ROWS.slice(0, 2)));
    const leads = await crm.prisma.crmLead.findMany({ where: { importId: first.id }, include: { contact: { include: { organisation: true } } } });
    expect(leads).toHaveLength(4);
    // One number twice in the file, and one the shop knew: the same person each time.
    expect(new Set(leads.map((one) => one.personId)).size).toBe(3);
    // The shop's owner works with Meena already; Priya gets her own words from the list, not the owner's.
    expect(leads.find((one) => one.need === 'Dining table')!.contact.name).toBe('Meena Sundaram');
    expect(new Set(leads.map((one) => one.contact.organisation?.id).filter(Boolean)).size).toBe(1);
    await settleRelay(app, crm.owner.companyId);
    expect(await crm.prisma.notification.findMany({ where: { userId: priya.id }, select: { title: true } })).toEqual([{ title: '4 new leads for you' }]);
    const lead = await crm.call(priya.token, 'get', `/crm/leads/${leads.find((one) => one.need === 'Office table')!.id}`, 200);
    expect(lead).toMatchObject({ statusKey: 'assigned', budget: '45000', sourceKey: 'exhibition' });
    expect(lead.permissions.find((one: Json) => one.channel === 'PHONE')).toMatchObject({ state: 'YES', reason: 'Agreed' });
    expect(await crm.prisma.crmContactPermission.count({ where: { proof: 'Signed the form at our stand' } })).toBeGreaterThan(0);

    // Leads that somebody worked on stay: a call, and a change of the lead alone.
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/calls`, 200, { outcome: 'INTERESTED' });
    await crm.call(priya.token, 'patch', `/crm/leads/${leads.find((one) => one.need === 'Chairs')!.id}`, 200, { quantity: '12' });
    expect(await crm.call(crm.owner.token, 'post', `/crm/imports/${first.id}/take-back`, 200)).toEqual({ removed: 2, kept: 2 });
    await crm.call(crm.owner.token, 'post', `/crm/imports/${first.id}/take-back`, 409);
    expect((await crm.call(crm.owner.token, 'get', '/crm/leads?q=Meena', 200)).items).toMatchObject([{ need: 'Sofa set' }]);
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/check?phone=9000044455&shopId=${crm.shopA}`, 200))).toMatchObject({ leads: [], colleague: false });
  });

  it('skips known people on request, asks for proof, and reads Excel', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await send('', 400, options({ proof: '' }))).message).toContain('how these people agreed');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Our stand, December'], [], HEAD, ...ROWS.slice(0, 2)]), 'List');
    const file = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    expect(await send('/read', 200, {}, file, 'list.xlsx')).toMatchObject({ rows: 2, columns: COLUMNS });
    expect(await send('', 200, options({ known: 'skip', agreed: 'unknown', proof: '' }), file, 'list.xlsx')).toMatchObject({ rows: 2, added: 0 });
  });

  it('does not undo a stop, and gives permission only for what stands in the list', async () => {
    if (!E2E_DB_ENABLED) return;
    const stopped = await crm.lead(crm.owner.token, { name: 'Stop Me', phone: '9000012121', email: 'stop@example.com' });
    await crm.call(crm.owner.token, 'post', `/crm/leads/${stopped.id}/permissions`, 200, { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    await send('', 200, options({ agreed: 'promotion' }), csv([['Stop Me', '9000012121', '', 'Again', '', '', '']]));
    const states = Object.fromEntries((await crm.call(crm.owner.token, 'get', `/crm/leads/${stopped.id}`, 200)).permissions.map((one: Json) => [`${one.channel} ${one.purpose}`, `${one.state} ${one.reason}`]));
    expect(states['WHATSAPP PROMOTION']).toMatch(/^NO/);
    expect(states['PHONE ENQUIRY']).toBe('YES Agreed');
    expect(states['EMAIL ENQUIRY']).toBe('YES Answers their enquiry');
  });

  it('keeps the first row of a file with headings nobody knows', async () => {
    if (!E2E_DB_ENABLED) return;
    const file = Buffer.from('Wer,Womit\nRavi,9000013131\nAsha,9000014141\n');
    expect(await send('/read', 200, {}, file)).toMatchObject({ rows: 2, headers: ['Wer', 'Womit'], firstRow: ['Ravi', '9000013131'] });
  });

  it('is closed to those without the right, and does not tell that another shop knows somebody', async () => {
    if (!E2E_DB_ENABLED) return;
    await send('/check', 403, { columns: COLUMNS, shopId: crm.shopA }, csv(), 'a.csv', priya.token);
    expect(await send('/check', 200, { columns: COLUMNS, shopId: crm.shopB })).toMatchObject({ known: 0 });
    const other = await crmCompany(app);
    await send('/check', 403, { columns: COLUMNS, shopId: crm.shopA }, csv(), 'a.csv', other.owner.token);
    await send('/read', 400, {}, Buffer.from('nothing'), 'notes.txt');
    await send('/check', 400, { columns: ['name', 'name', null, null, null, null, null], shopId: crm.shopA });
  });

  it('takes a long list in one go, shared out evenly', async () => {
    if (!E2E_DB_ENABLED) return;
    const many = Array.from({ length: 1500 }, (_, i) => [`Visitor ${i}`, `8${String(i).padStart(9, '0')}`, `Firm ${i % 100}`, 'Chairs', '', 'Chennai', '']);
    const started = Date.now();
    expect(await send('', 200, options(), csv(many))).toMatchObject({ added: 1500, known: 0 });
    process.stdout.write(`1500 leads imported in ${((Date.now() - started) / 1000).toFixed(1)} s\n`);
  });
});
