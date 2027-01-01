import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { LIMITS } from '../src/modules/crm/report-builder/report-limits';
import { ReportSendsService } from '../src/modules/crm/report-builder/report-sends.service';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString } from './helpers/e2e-http';

const ON = { ...STARTER_SETUP.features, reportBuilder: true };
const list = (more: Json = {}): Json => ({ dataset: 'leads', columns: ['name', 'owner'], filters: [], period: { field: 'added', range: 'all' }, group: null, across: null, measure: { how: 'count', of: null }, chart: 'none', ...more });
/** The first column of a worked report. */
const firsts = (worked: Json) => (worked.rows as unknown[][]).map((row) => row[0]).sort();
const bytes = (res: NodeJS.ReadableStream, done: (error: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/**
 * Reports a company builds for itself (#1097). Whoever made one, it shows its reader only the records and fields that
 * reader may see: on the screen, in a file and in the email. Each story has a company of its own.
 */
describe('saved reports (e2e)', () => {
  let app: INestApplication;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
  });
  afterAll(async () => { if (app) await app.close(); });

  /** A company with the builder on, Priya and Arun in the first shop and Meera in the second, each with one lead. */
  async function company(changes: Partial<CrmSetup> = {}, salesMayExport = false) {
    const crm = await crmCompany(app);
    const { companyId } = crm.owner;
    if (salesMayExport) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        crm.prisma.systemSetting.create({ data: { key: rolePermissionsKey(companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write', 'crm_lead:export'] } } }),
      );
    }
    await crm.publish({ features: ON, ...changes });
    const [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    return { crm, companyId, priya, arun, meera };
  }

  const leadFor = (crm: CrmCompany, person: Person, name: string, more: Json = {}) => crm.lead(person.token, { name, ...more });
  const save = (crm: CrmCompany, body: Json) => crm.call(crm.owner.token, 'post', '/crm/saved-reports', 201, body);
  const run = (crm: CrmCompany, token: string, id: string, status = 200) => crm.call(token, 'get', `/crm/saved-reports/${id}/run`, status);

  it('is refused on every route where SoftDigit switched it off', async () => {
    if (!E2E_DB_ENABLED) return;
    const crm = await crmCompany(app);
    await crm.publish({ features: { ...STARTER_SETUP.features, reportBuilder: false } });
    await crm.call(crm.owner.token, 'get', '/crm/saved-reports', 403);
    await crm.call(crm.owner.token, 'post', '/crm/saved-reports', 403, { name: 'x', definition: list() });
    await crm.call(crm.owner.token, 'post', '/crm/saved-reports/preview', 403, { definition: list() });
  });

  it('shows each reader only their own leads, and only the reports meant for them', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya, arun, meera } = await company();
    await leadFor(crm, priya, 'Priya lead');
    await leadFor(crm, arun, 'Arun lead');
    await leadFor(crm, meera, 'Meera lead', { shopId: crm.shopB });
    const shared = await save(crm, { name: 'Enquiries', definition: list(), sharedRoles: ['SALES'], onDashboard: true });
    const own = await save(crm, { name: 'For the owner', definition: list() });

    expect(firsts(await run(crm, crm.owner.token, shared.id))).toEqual(['Arun lead', 'Meera lead', 'Priya lead']);
    expect(firsts(await run(crm, priya.token, shared.id))).toEqual(['Priya lead']);
    expect(firsts(await run(crm, meera.token, shared.id))).toEqual(['Meera lead']);

    const seen = await crm.call(priya.token, 'get', '/crm/saved-reports', 200);
    expect(seen.map((one: Json) => one.id)).toEqual([shared.id]);
    expect(seen[0]).toMatchObject({ mayChange: false });
    // To whom it goes is not hers to know.
    expect(seen[0].sharedRoles).toBeUndefined();
    await run(crm, priya.token, own.id, 404);
    expect((await crm.call(crm.owner.token, 'get', '/crm/saved-reports?dashboard=true', 200)).map((one: Json) => one.id)).toEqual([shared.id]);

    await crm.call(priya.token, 'post', '/crm/saved-reports', 403, { name: 'Mine', definition: list() });
    await crm.call(priya.token, 'post', '/crm/saved-reports/preview', 403, { definition: list() });
    await crm.call(priya.token, 'patch', `/crm/saved-reports/${shared.id}`, 403, { name: 'Changed', definition: list() });
    await crm.call(priya.token, 'delete', `/crm/saved-reports/${shared.id}`, 403);
    await crm.call(priya.token, 'get', '/crm/saved-reports/recipients', 403);
    await crm.call(priya.token, 'get', `/crm/saved-reports/${shared.id}/export`, 403);

    const other = await company();
    await run(other.crm, other.crm.owner.token, shared.id, 404);
    await other.crm.call(other.crm.owner.token, 'delete', `/crm/saved-reports/${shared.id}`, 404);
    expect(await other.crm.call(other.crm.owner.token, 'get', '/crm/saved-reports', 200)).toEqual([]);

    await crm.call(crm.owner.token, 'delete', `/crm/saved-reports/${shared.id}`, 200);
    await run(crm, priya.token, shared.id, 404);
    expect(await crm.call(priya.token, 'get', '/crm/saved-reports?dashboard=true', 200)).toEqual([]);
  });

  it('is changed by who made it and by who looks after the CRM, by nobody else, and six can be read at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const crm = await crmCompany(app);
    const { companyId } = crm.owner;
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
      crm.prisma.systemSetting.create({ data: { key: rolePermissionsKey(companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] } } }),
    );
    await crm.publish({ features: ON });
    const [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
    await leadFor(crm, priya, 'One');
    const report = await crm.call(priya.token, 'post', '/crm/saved-reports', 201, { name: 'Hers', definition: list(), sharedRoles: ['SALES'] });
    await crm.call(arun.token, 'patch', `/crm/saved-reports/${report.id}`, 403, { name: 'His', definition: list() });
    await crm.call(arun.token, 'delete', `/crm/saved-reports/${report.id}`, 403);
    expect((await crm.call(crm.owner.token, 'patch', `/crm/saved-reports/${report.id}`, 200, { name: 'Looked after', definition: list() })).mayChange).toBe(true);
    await Promise.all(Array.from({ length: 6 }, () => run(crm, crm.owner.token, report.id)));
  });

  it('adds up by group, and refuses a report that is not one of the fixed shapes', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya, arun } = await company();
    await leadFor(crm, priya, 'One', { budget: 1000 });
    await leadFor(crm, priya, 'Two', { budget: 2500.5 });
    await leadFor(crm, arun, 'Three', { budget: 10 });

    const worked = await crm.call(crm.owner.token, 'post', '/crm/saved-reports/preview', 200, { definition: list({ group: 'owner', measure: { how: 'sum', of: 'budget' }, chart: 'bar' }) });
    expect(worked.rows).toEqual([['Priya', 3500.5], ['Arun', 10]]);
    expect(worked.total).toEqual(['All', 3510.5]);

    const filtered = await crm.call(crm.owner.token, 'post', '/crm/saved-reports/preview', 200, { definition: list({ filters: [{ field: 'budget', op: 'at_least', value: '1000' }] }) });
    expect(firsts(filtered)).toEqual(['One', 'Two']);

    for (const definition of [list({ columns: ['password_hash'] }), list({ group: 'name' }), list({ group: 'owner', across: 'owner' }), { ...list(), sql: 'select 1' }, list({ filters: [{ field: 'budget', op: 'at_least', value: 'much' }] })]) {
      await crm.call(crm.owner.token, 'post', '/crm/saved-reports/preview', 400, { definition });
    }
    await crm.call(crm.owner.token, 'post', '/crm/saved-reports', 400, { name: 'Bad', definition: list({ columns: [] }) });
  });

  it('reads calls, tasks, and leads with their deals by the rules of their pages', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya, arun } = await company({ features: { ...ON, deals: true } });
    const [hers, his] = [await leadFor(crm, priya, 'Priya lead', { sourceKey: 'referral' }), await leadFor(crm, arun, 'Arun lead')];
    const deal = (who: Person, leadId: string, value: number) => crm.call(who.token, 'post', `/crm/leads/${leadId}/deals`, 201, { title: `Deal of ${value}`, value });
    const won = await deal(priya, hers.id, 700);
    await crm.call(priya.token, 'post', `/crm/deals/${won.id}/stage`, 200, { stageKey: 'won' });
    await deal(priya, hers.id, 50);
    // A deal of hers on a lead that is his now: she sees the deal, and not the lead it came from.
    const lent = await deal(arun, his.id, 900);
    await crm.call(crm.owner.token, 'post', `/crm/deals/${lent.id}/owner`, 200, { ownerId: priya.id });
    for (const [who, lead] of [[priya, hers], [arun, his]] as const) await crm.call(who.token, 'post', `/crm/leads/${lead.id}/calls`, 200, { outcome: 'INTERESTED', note: `Call by ${who.name}` });
    await crm.call(crm.owner.token, 'post', '/crm/tasks', 201, { title: 'About the lead of Priya', dueAt: '2027-02-01T05:00:00Z', assigneeId: arun.id, leadId: hers.id });

    const saved = async (definition: Json) => (await save(crm, { name: definition.dataset, definition, sharedRoles: ['SALES'] })).id;
    const sources = await saved(list({ dataset: 'leads_deals', columns: [], group: 'source', measure: { how: 'sum', of: 'deal_won' }, period: { field: 'deal_closed', range: 'all' } }));
    expect((await run(crm, crm.owner.token, sources)).rows).toEqual([['Referral', 700], ['Walk-in', 0]]);
    const pairs = await saved(list({ dataset: 'leads_deals', columns: ['name', 'deal_title'] }));
    expect(JSON.stringify((await run(crm, crm.owner.token, pairs)).rows)).toContain('Deal of 900');
    expect((await run(crm, priya.token, pairs)).rows.map((row: string[]) => row[1]).sort()).toEqual(['Deal of 50', 'Deal of 700']);
    // He sees his lead, and not the deal that is hers.
    expect((await run(crm, arun.token, pairs)).rows).toEqual([['Arun lead', null]]);

    const called = await saved(list({ dataset: 'calls', columns: ['by', 'name', 'note'], period: { field: 'called', range: 'today' } }));
    expect((await run(crm, crm.owner.token, called)).lines).toBe(2);
    expect((await run(crm, arun.token, called)).rows).toEqual([['Arun', 'Arun lead', 'Call by Arun']]);
    const work = await saved(list({ dataset: 'tasks', columns: ['title', 'assignee', 'state'], period: { field: 'due', range: 'all' } }));
    const task = await run(crm, arun.token, work);
    expect(task.rows).toHaveLength(1);
    expect(JSON.stringify(task)).not.toContain('Priya lead');
    expect((await run(crm, priya.token, work)).rows).toEqual([]);
    await crm.call(crm.owner.token, 'post', '/crm/saved-reports/preview', 400, { definition: list({ dataset: 'leads_deals', columns: [], group: 'source', measure: { how: 'sum', of: 'budget' } }) });
  });

  it('reads campaigns only for who manages a shop, complaints of the own shops, and neither while it is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, companyId, priya, meera } = await company({ features: { ...ON, care: true, campaigns: true } });
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const campaign = (shopId: string, name: string) => crm.prisma.crmCampaign.create({ data: { companyId, shopId, name, state: 'DONE', people: 2, approvedAt: new Date() } });
      const first = await campaign(crm.shopA, 'Diwali here');
      await campaign(crm.shopB, 'Diwali there');
      await crm.prisma.crmCampaignRecipient.createMany({ data: [{ state: 'SENT', address: '+919811100001', readAt: new Date() }, { state: 'FAILED', address: '+919811100002' }].map((one) => ({ ...one, companyId, campaignId: first.id, shopId: crm.shopA, name: 'Somebody' })) });
      await crm.prisma.crmComplaint.create({ data: { companyId, shopId: crm.shopA, customerId: crm.owner.customerId, text: 'The chair is broken' } });
    });
    // From a chat of somebody who is no customer yet, and whom only the owner knows.
    const stranger = await leadFor(crm, { ...crm.owner.user, name: 'Owner', token: crm.owner.token }, 'Stranger');
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await crm.prisma.crmComplaint.create({ data: { companyId, shopId: crm.shopA, contactId: stranger.contactId, text: 'A private matter' } }));
    const save2 = (dataset: string, columns: string[]) => save(crm, { name: dataset, definition: list({ dataset, columns }), sharedRoles: ['SALES'] });
    const campaigns = await save2('campaigns', ['name', 'sent', 'read', 'failed']);
    const complaints = await save2('complaints', ['text', 'state']);
    expect((await run(crm, crm.owner.token, campaigns.id)).rows.sort()).toEqual([['Diwali here', 1, 1, 1], ['Diwali there', 0, 0, 0]]);
    expect((await run(crm, crm.owner.token, complaints.id)).rows).toHaveLength(2);
    expect((await run(crm, priya.token, complaints.id)).rows).toEqual([['The chair is broken', 'Open']]);
    // A salesperson does not even find the campaigns in her list; the complaints of another shop are not there.
    await run(crm, priya.token, campaigns.id, 403);
    expect((await crm.call(priya.token, 'get', '/crm/saved-reports', 200)).map((one: Json) => one.name)).not.toContain('campaigns');
    const seen = await crm.send(meera.token, 'get', `/crm/saved-reports/${complaints.id}/run`);
    expect(JSON.stringify(seen.body)).not.toContain('broken');
    await crm.publish({ features: { ...ON, care: false, campaigns: false } });
    for (const report of [campaigns, complaints]) expect((await run(crm, crm.owner.token, report.id, 403)).code).toBe('CRM_FEATURE_OFF');
    expect(await crm.call(crm.owner.token, 'get', '/crm/saved-reports', 200)).toEqual([]);
  });

  it('never shows a field its reader may not see: not as a column, a figure, a filter or in a file', async () => {
    if (!E2E_DB_ENABLED) return;
    const margin: CrmSetup['fields'][number] = { key: 'margin', label: 'Margin asked', type: 'text', choices: [], active: true };
    const { crm, priya } = await company({ fields: [margin], hidden: [{ key: 'margin', roles: ['SALES'] }, { key: 'budget', roles: ['SALES'] }] }, true);
    const mine = await leadFor(crm, priya, 'Ravi');
    await crm.call(crm.owner.token, 'patch', `/crm/leads/${mine.id}`, 200, { budget: 987654, answers: { margin: 'SECRETMARGIN' } });

    const columns = await save(crm, { name: 'All of it', definition: list({ columns: ['name', 'budget', 'f_margin'] }), sharedRoles: ['SALES'] });
    const sums = await save(crm, { name: 'Budgets', definition: list({ group: 'owner', measure: { how: 'sum', of: 'budget' } }), sharedRoles: ['SALES'] });
    const narrowed = await save(crm, { name: 'With margin', definition: list({ columns: ['name'], filters: [{ field: 'f_margin', op: 'contains', value: 'SECRET' }] }), sharedRoles: ['SALES'] });

    expect(JSON.stringify(await run(crm, crm.owner.token, columns.id))).toContain('SECRETMARGIN');
    const hers = await run(crm, priya.token, columns.id);
    expect(hers.columns.map((one: Json) => one.key)).toEqual(['name']);
    expect(hers.rows).toEqual([['Ravi']]);
    for (const id of [sums.id, narrowed.id]) expect((await run(crm, priya.token, id, 403)).code).toBe('FIELD_HIDDEN');
    // Neither stands in her list, so no box of it stands on her dashboard.
    const herList = await crm.call(priya.token, 'get', '/crm/saved-reports', 200);
    expect(herList.map((one: Json) => one.id)).toEqual([columns.id]);
    // Nor do the names of what is hidden come with the one she may open.
    expect(JSON.stringify(herList)).not.toMatch(/margin|budget/i);
    const fields = (await crm.call(priya.token, 'get', '/crm/saved-reports/fields?dataset=leads', 200)).map((one: Json) => one.key);
    expect(fields).toContain('name');
    expect(fields).not.toEqual(expect.arrayContaining(['budget']));
    expect(fields).not.toEqual(expect.arrayContaining(['f_margin']));

    const file = await crm.send(priya.token, 'get', `/crm/saved-reports/${columns.id}/export?format=csv`).expect(200);
    expect(file.text).toContain('Ravi');
    expect(file.text).not.toMatch(/SECRETMARGIN|987654|Margin|Budget/);
  });

  it('gives a file as CSV, Excel and PDF, and none while exporting is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, priya } = await company();
    await leadFor(crm, priya, '=HYPERLINK("x")');
    const report = await save(crm, { name: 'Enquiries / 2027', definition: list() });
    const at = (format: string) => `/crm/saved-reports/${report.id}/export?format=${format}`;

    const csv = await crm.send(crm.owner.token, 'get', at('csv')).expect(200);
    // A name that starts like a formula stays words in a spreadsheet.
    expect(csv.text).toContain("'=HYPERLINK");
    const xlsx = await crm.send(crm.owner.token, 'get', at('xlsx')).buffer(true).parse(bytes).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await crm.send(crm.owner.token, 'get', at('pdf')).buffer(true).parse(bytes).expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    await crm.send(crm.owner.token, 'get', at('exe')).expect(400);

    await crm.publish({ features: { ...ON, export: false } });
    await crm.call(crm.owner.token, 'get', at('csv'), 403);
    await crm.call(crm.owner.token, 'patch', `/crm/saved-reports/${report.id}`, 403, { name: 'Enquiries', definition: list(), schedule: { every: 'day', hour: 9, format: 'csv', recipients: [crm.owner.user.id] } });
  });

  it('emails each person their own figures, once, and nothing to who may no longer open it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, companyId, priya, arun } = await company({}, true);
    await leadFor(crm, priya, 'Priya lead');
    await leadFor(crm, arun, 'Arun lead');
    const sent = jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    const mails = () => sent.mock.calls.filter(([company]) => company === companyId).map(([, args]) => ({ to: args.to, text: args.attachments![0]!.content.toString() }));
    const sweep = (hoursOn: number) => app.get(ReportSendsService, { strict: false }).sweep(new Date(Date.now() + hoursOn * 3_600_000));
    const { email: priyaAddress } = await TenantContext.runWithSystemAccess(() => crm.prisma.user.findUniqueOrThrow({ where: { id: priya.id } }));
    const schedule = { every: 'day', hour: 9, format: 'csv', recipients: [crm.owner.user.id, priya.id] };

    await crm.call(crm.owner.token, 'post', '/crm/saved-reports', 400, { name: 'Daily', definition: list(), schedule: { ...schedule, recipients: [randomUUID()] } });
    const report = await save(crm, { name: 'Daily', definition: list(), sharedRoles: ['SALES'], schedule });
    await sweep(0);
    expect(mails()).toEqual([]);

    await sweep(25);
    expect(mails()).toHaveLength(2);
    const [ownerMail, priyaMail] = [mails().find((one) => one.to !== priyaAddress)!, mails().find((one) => one.to === priyaAddress)!];
    expect(ownerMail.text).toContain('Arun lead');
    expect(priyaMail.text).toContain('Priya lead');
    expect(priyaMail.text).not.toContain('Arun lead');
    // The same time again, as after a restart: nothing more.
    await sweep(25);
    expect(mails()).toHaveLength(2);
    const held = async () => (await crm.call(crm.owner.token, 'get', '/crm/saved-reports', 200))[0] as Json;
    expect((await held()).lastSendNote).toBe('Sent to 2 of 2');

    // No longer shared with her role: she gets nothing.
    await crm.call(crm.owner.token, 'patch', `/crm/saved-reports/${report.id}`, 200, { name: 'Daily', definition: list(), sharedRoles: [], schedule });
    await sweep(25);
    expect(mails()).toHaveLength(3);
    expect(mails()[2]!.to).not.toBe(priyaAddress);
    expect((await held()).lastSendNote).toBe('Sent to 1 of 2');

    // Switched off: nothing is sent, and it says why.
    await crm.publish({ features: { ...ON, reportBuilder: false } });
    await sweep(73);
    expect(mails()).toHaveLength(3);
    await crm.publish({ features: ON });
    expect((await held()).lastSendNote).toMatch(/^Not sent/);
    sent.mockRestore();
  });

  it('is stopped when it is too big or too slow, and only so many are worked out at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, companyId, priya } = await company();
    await leadFor(crm, priya, 'One');
    await leadFor(crm, priya, 'Two');
    const report = await save(crm, { name: 'All', definition: list() });
    const before = { ...LIMITS };
    try {
      LIMITS.records = 1;
      expect((await run(crm, crm.owner.token, report.id, 400)).message).toMatch(/too many records/);
      LIMITS.records = before.records;
      LIMITS.atOnce = 0;
      LIMITS.waitMs = 0;
      await run(crm, crm.owner.token, report.id, 429);
      Object.assign(LIMITS, before);
      // A read that is kept waiting stands for a slow one: the database ends it.
      LIMITS.timeoutMs = 300;
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        crm.prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`LOCK TABLE crm_leads IN ACCESS EXCLUSIVE MODE`;
            expect((await run(crm, crm.owner.token, report.id, 400)).message).toMatch(/takes too long/);
          },
          { timeout: 30_000 },
        ),
      );
    } finally {
      Object.assign(LIMITS, before);
    }
    await run(crm, crm.owner.token, report.id);
  });

  it('leaves the counter free: a sale goes through while more reports are stuck than may run at once', async () => {
    if (!E2E_DB_ENABLED) return;
    const { crm, companyId, priya } = await company();
    await leadFor(crm, priya, 'One');
    const report = await save(crm, { name: 'All', definition: list() });
    const { token, shopId, productId, storageLocationId, customerId } = crm.owner;
    const received = await crm.call(token, 'post', '/goods-receipts', 201, { grDate: todayDateString(), shopId, supplierName: 'Supplier', items: [grLineItem({ productId, storageLocationId, quantity: 5, purchaseRate: 30 })] });
    await crm.call(token, 'post', `/goods-receipts/${received.id}/post`, 201);
    const sale = (amount: number) => crm.send(token, 'post', '/pos/sales').send({ shopId, customerId, lines: [{ productId, quantity: 1 }], payments: [{ method: 'CASH', amount }] });
    // The first call says what the payment must be.
    const total = Number(JSON.stringify((await sale(0.01)).body).match(/invoice total \(([\d.]+)\)/)?.[1]);

    let finished = 0;
    const reports: Promise<unknown>[] = [];
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
      crm.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`LOCK TABLE crm_leads IN ACCESS EXCLUSIVE MODE`;
          for (let i = 0; i < LIMITS.atOnce + 4; i += 1) reports.push(run(crm, token, report.id).finally(() => { finished += 1; }));
          // Long enough for the first ones to reach the database and stand there.
          await new Promise((done) => setTimeout(done, 500));
          const sold = await sale(total);
          expect({ status: sold.status, body: sold.body }).toMatchObject({ status: 201 });
          expect(finished).toBe(0);
        },
        { timeout: 30_000 },
      ),
    );
    // Those that had to wait are worked out after all.
    await Promise.all(reports);
  });
});
