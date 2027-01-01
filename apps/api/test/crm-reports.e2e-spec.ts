import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { resolveRequestUser } from '../src/common/auth/membership-resolver';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ToolRegistry } from '../src/modules/agent-platform/ai/tools/tool-registry';
import { CrmReportsController } from '../src/modules/crm/reports/crm-reports.controller';
import { REPORT_KEYS } from '../src/modules/crm/reports/report-keys';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const on = { ...STARTER_SETUP.features, deals: true, serviceDesk: true };

/** CRM step 4C (#1094): every figure opens the records behind it, and nobody is shown what they may not see. */
describe('CRM reports (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  jest.setTimeout(300_000);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const inDays = (days: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: on });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];

    const lead = (more: Json = {}) => crm.lead(priya.token, { name: 'Secret Person', organisation: 'Secret Traders', need: 'Secret order', ...more });
    const deal = (leadId: string, body: Json) => crm.call(priya.token, 'post', `/crm/leads/${leadId}/deals`, 201, body);
    const move = (id: string, body: Json) => crm.call(priya.token, 'post', `/crm/deals/${id}/stage`, 200, body);
    const [first, second] = [await lead(), await lead({ sourceKey: 'referral' })];
    await crm.call(priya.token, 'post', `/crm/leads/${first.id}/calls`, 200, { outcome: 'INTERESTED' });
    await crm.call(priya.token, 'post', `/crm/leads/${second.id}/follow-ups`, 200, { dueAt: new Date(Date.now() + 60_000).toISOString(), note: 'Secret call back' });
    // And one that was due two days ago.
    await TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => crm.prisma.crmLead.update({ where: { id: first.id }, data: { nextFollowUpAt: new Date(Date.now() - 2 * 86_400_000) } }));
    await deal(first.id, { value: 99111, expectedOn: inDays(40) });
    const quoted = await deal(first.id, { value: 5000 });
    await move(quoted.id, { stageKey: 'quoted' });
    await move((await deal(second.id, { value: 7000 })).id, { stageKey: 'won' });
    await move((await deal(second.id, { value: 3000 })).id, { stageKey: 'lost', lostReason: 'price' });
    await crm.lead(arun.token, { name: 'Arun Buyer' });
  });
  afterAll(async () => { if (app) await app.close(); });

  const report = (as: string, key: string, status = 200, query = '') => crm.call(as, 'get', `/crm/reports/${key}${query}`, status);
  const records = (as: string, key: string, row: string, column: string, status = 200) => crm.call(as, 'get', `/crm/reports/${key}/records?row=${encodeURIComponent(row)}&column=${column}`, status);
  const values = (found: Json) => Object.fromEntries(found.rows.map((one: Json) => [one.key, one.values]));

  it('knows every route', () => {
    const proto = CrmReportsController.prototype as unknown as Record<string, object>;
    const routes = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, proto[name])).map((name) => `${Reflect.getMetadata(METHOD_METADATA, proto[name]) === RequestMethod.GET ? 'GET' : '?'} ${Reflect.getMetadata(PATH_METADATA, proto[name])}`);
    expect(routes.sort()).toEqual(['GET calendar', 'GET reports', 'GET reports/:key', 'GET reports/:key/export', 'GET reports/:key/records']);
  });

  it('opens every figure to as many records as it counts, for the owner and for a salesperson', async () => {
    if (!E2E_DB_ENABLED) return;
    let opened = 0;
    for (const who of [crm.owner.token, priya.token, arun.token]) {
      for (const key of REPORT_KEYS) {
        const found = await report(who, key);
        for (const row of found.rows) {
          for (const column of found.columns.filter((one: Json) => one.opens)) {
            // A share opens the records of the column behind it.
            const of = column.behind ?? column.key;
            const list = await records(who, key, row.key, of);
            const figure = row.values[of];
            const money = found.columns.find((one: Json) => one.key === of).money;
            if (!money && !row.money) expect({ key, row: row.key, column: of, total: list.total }).toEqual({ key, row: row.key, column: of, total: figure });
            else if (column.key !== 'weighted') expect(list.items.reduce((sum: number, one: Json) => sum + Number(one.value ?? 0), 0)).toBe(figure);
            opened += list.total;
          }
        }
      }
    }
    expect(opened).toBeGreaterThan(20);
    // The counts on the deal board are the counts of the list each column opens.
    for (const who of [crm.owner.token, priya.token, arun.token]) {
      const board = await crm.call(who, 'get', '/crm/deals/board', 200);
      for (const stage of board.stages) {
        const list = await crm.call(who, 'get', `/crm/deals?pipeline=${board.pipeline.key}&stage=${stage.key}`, 200);
        expect({ stage: stage.key, total: list.total }).toEqual({ stage: stage.key, total: stage.count });
      }
    }
  });

  it('counts what was done', async () => {
    if (!E2E_DB_ENABLED) return;
    const own = priya.token;
    expect(values(await report(own, 'month'))).toMatchObject({ added: { now: 2, before: 0 }, won: { now: 1, before: 0 }, worth: { now: 7000, before: 0 } });
    expect(values(await report(own, 'funnel'))).toMatchObject({ 'sales:new': { reached: 4 }, 'sales:quoted': { reached: 1 }, 'sales:won': { reached: 1 }, 'sales:lost': { reached: 1 } });
    expect(values(await report(own, 'won_lost'))).toEqual({ won: { count: 1, value: 7000 }, lost: { count: 1, value: 3000 } });
    expect(values(await report(own, 'lost_reasons'))).toEqual({ price: { count: 1, value: 3000 } });
    // New is 10 % and Quoted 40 % in the starting setup.
    expect(values(await report(own, 'money'))).toMatchObject({ 'sales:new': { count: 1, value: 99111, weighted: 9911.1 }, 'sales:quoted': { count: 1, value: 5000, weighted: 2000 } });
    const expected = await report(own, 'expected');
    expect(expected.rows.reduce((sum: number, one: Json) => sum + one.values.count, 0)).toBe(2);
    expect(values(expected).none).toMatchObject({ count: 1, value: 5000 });
    expect(values(await report(own, 'sources'))).toMatchObject({ walk_in: { added: 1, converted: 0, rate: 0 }, referral: { added: 1 } });
    expect(values(await report(own, 'salesperson'))[priya.id]).toMatchObject({ added: 2, contacted: 1, won: 1, wonValue: 7000 });
    const answers = await report(own, 'first_answer');
    expect(values(answers)).toEqual({ answered: { leads: 1 }, waiting: { leads: 1 } });
    expect(answers.note).toMatch(/^Average time to the first talk/);
    expect(answers.noteOpens).toEqual({ row: 'answered', column: 'leads' });
    expect((await report(own, 'sources')).columns.at(-1)).toMatchObject({ key: 'rate', opens: true, behind: 'converted' });
    // Priya has one call back planned for today and one that is overdue.
    expect(values(await report(own, 'followups'))[priya.id]).toMatchObject({ today: 1, late: 1 });
    expect(values(await report(own, 'lead_age')).week.leads).toBe(2);
    expect((await report(own, 'won_lost', 200, `?from=${inDays(-60)}&to=${inDays(-30)}`)).rows.map((one: Json) => one.values.count)).toEqual([0, 0]);
    await report(own, 'won_lost', 400, `?from=${today}&to=${inDays(-1)}`);
    await report(own, 'nothing', 404);
  });

  it('shows nobody what they may not see, on the page, behind a figure or in a file', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await crmCompany(app);
    await other.publish({ features: on });
    for (const who of [arun.token, meera.token, other.owner.token]) {
      for (const key of REPORT_KEYS) {
        const found = await report(who, key);
        expect(JSON.stringify(found)).not.toMatch(/Secret|99111|Priya/);
        for (const row of found.rows) for (const column of found.columns.filter((one: Json) => one.opens)) expect(JSON.stringify(await records(who, key, row.key, column.behind ?? column.key))).not.toMatch(/Secret|99111/);
      }
    }
    // Only a report's own columns list anything.
    for (const column of ['constructor', 'toString', '__proto__']) await records(arun.token, 'won_lost', 'won', column, 404);
    // A row that is Priya's, asked for by name, holds nothing for Arun.
    await records(arun.token, 'salesperson', priya.id, 'added', 404);
    // Exporting is a right of its own, and its file holds the same figures.
    await crm.call(arun.token, 'get', '/crm/reports/won_lost/export', 403);
    const file = await crm.send(crm.owner.token, 'get', '/crm/reports/won_lost/export');
    expect(file.status).toBe(200);
    expect(file.text).toContain('Won,1,7000');
    expect((await crm.send(other.owner.token, 'get', '/crm/reports/won_lost/export')).text).toContain('Won,0,0');
  });

  it('keeps the past as it was when a stage is renamed or switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const before = await report(priya.token, 'funnel');
    const pipeline = STARTER_SETUP.pipelines[0]!;
    await crm.publish({ features: on, pipelines: [{ ...pipeline, stages: pipeline.stages.map((one) => (one.key === 'quoted' ? { ...one, name: 'Price given', chance: 55, active: false } : one)) }] });
    try {
      expect((await report(priya.token, 'funnel')).rows).toEqual(before.rows);
      // A stage deals may use cannot be taken out of the setup, only switched off.
      await expect(crm.publish({ features: on, pipelines: [{ ...pipeline, stages: pipeline.stages.filter((one) => one.key !== 'quoted') }] })).rejects.toThrow('Switch these off');
    } finally {
      await crm.publish({ features: on, pipelines: STARTER_SETUP.pipelines });
    }
  });

  it('shows managers and salespeople only the reports the setup names', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: on, staffReports: ['funnel'] });
    try {
      expect((await crm.call(priya.token, 'get', '/crm/reports', 200)).map((one: Json) => one.key)).toEqual(['funnel']);
      expect((await crm.call(crm.owner.token, 'get', '/crm/reports', 200)).map((one: Json) => one.key)).toEqual([...REPORT_KEYS]);
      expect((await report(priya.token, 'won_lost', 403)).code).toBe('REPORT_NOT_SHARED');
      await records(priya.token, 'won_lost', 'won', 'count', 403);
      await report(crm.owner.token, 'won_lost');
    } finally {
      await crm.publish({ features: on, staffReports: [...REPORT_KEYS] });
    }
  });

  it('lets the owner choose the boxes of the dashboard, each once', async () => {
    if (!E2E_DB_ENABLED) return;
    const change = async (dashboardBoxes: string[], status = 200) => crm.call(crm.owner.token, 'patch', '/crm/setup', status, { version: (await crm.call(crm.owner.token, 'get', '/crm/setup', 200)).version, changes: { dashboardBoxes } });
    await change(['money', 'month']);
    expect((await crm.call(priya.token, 'get', '/crm/setup', 200)).document.dashboardBoxes).toEqual(['money', 'month']);
    await change(['money', 'money'], 400);
    await crm.call(priya.token, 'patch', '/crm/setup', 403, { version: 1, changes: { dashboardBoxes: [] } });
  });

  it('keeps the assistant to what the person may see', async () => {
    if (!E2E_DB_ENABLED) return;
    const asked = async (who: Person) => (await resolveRequestUser(crm.prisma, await crm.prisma.user.findUniqueOrThrow({ where: { id: who.id }, include: { role: true } }), crm.owner.companyId))!;
    const run = async (who: Person, name: string, input: Json = {}): Promise<Json> =>
      TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await (app.get(ToolRegistry, { strict: false }).get(name)!.handler({ user: await asked(who) }, input) as Promise<Json>));

    expect(await run(priya, 'find_deals')).toMatchObject({ total: 2 });
    expect(await run(priya, 'sales_report', { report: 'won_lost' })).toMatchObject({ report: 'Won and lost', rows: [{ name: 'Won', values: [1, 7000] }, { name: 'Lost', values: [1, 3000] }] });
    expect(JSON.stringify(await run(arun, 'find_deals', { include_closed: true }))).not.toMatch(/Secret|99111/);
    for (const key of REPORT_KEYS) expect(JSON.stringify(await run(arun, 'sales_report', { report: key }))).not.toMatch(/Secret|99111|Priya/);
    await crm.publish({ features: on, staffReports: ['funnel'] });
    try {
      await expect(run(priya, 'sales_report', { report: 'won_lost' })).rejects.toThrow('not shown to you');
    } finally {
      await crm.publish({ features: on, staffReports: [...REPORT_KEYS] });
    }
  });

  it('puts follow-ups and expected deals on a calendar', async () => {
    if (!E2E_DB_ENABLED) return;
    const calendar = (as: string, month: string) => crm.call(as, 'get', `/crm/calendar?month=${month}`, 200);
    const now = await calendar(priya.token, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 60_000)).slice(0, 7));
    expect(now.followUps).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Secret Person', note: 'Secret call back', done: false, owner: 'Priya' })]));
    expect((await calendar(priya.token, inDays(40).slice(0, 7))).deals).toEqual([expect.objectContaining({ value: '99111', day: inDays(40) })]);
    expect(JSON.stringify(await calendar(arun.token, now.month))).not.toMatch(/Secret/);
    expect(JSON.stringify(await calendar(arun.token, inDays(40).slice(0, 7)))).not.toMatch(/99111/);
  });
});
