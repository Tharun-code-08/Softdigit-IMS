import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { rolePermissionsKey } from '../src/common/auth/role-permissions';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { setModule } from './helpers/module-config';

const on = { ...STARTER_SETUP.features, deals: true };
const none = { wonValue: null, dealsWon: null, newLeads: null, calls: null, callsADay: null };

/** CRM round 2, step 3 (#1173): targets of a month, and who stands where. Nobody reads the line of somebody whose leads they may not see. */
describe('CRM targets (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  jest.setTimeout(240_000);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const month = today.slice(0, 7);
  const monthAfter = (by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: on });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    const deal = async (who: Person, value: number, more: Json = {}, shopId = crm.shopA) => crm.call(who.token, 'post', `/crm/leads/${(await crm.lead(who.token, { shopId })).id}/deals`, 201, { value, ...more });
    const win = async (who: Person, id: string) => crm.call(who.token, 'post', `/crm/deals/${id}/stage`, 200, { stageKey: 'won' });
    await win(priya, (await deal(priya, 7000)).id);
    // Expected this month at 10 %, at 10 % without a date, and next month.
    await deal(priya, 1000, { expectedOn: today });
    await deal(priya, 5000);
    await deal(priya, 9000, { expectedOn: `${monthAfter(1)}-15` });
    await win(arun, (await deal(arun, 2000)).id);
    await win(meera, (await deal(meera, 4000, {}, crm.shopB)).id);
    const lead = await crm.lead(priya.token);
    for (const outcome of ['NO_ANSWER', 'INTERESTED']) await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/calls`, 200, { outcome });
  });
  afterAll(async () => { if (app) await app.close(); });

  const set = (token: string, people: Json[], status = 200, more: Json = {}) => crm.call(token, 'put', '/crm/targets', status, { shopId: crm.shopA, month, people, ...more });
  const of = (token: string, query = `shopId=${crm.shopA}&month=${month}`, status = 200) => crm.call(token, 'get', `/crm/targets?${query}`, status);
  const standing = (token: string, query = '') => crm.call(token, 'get', `/crm/performance${query}`, 200);
  const line = (answer: Json, who: Person) => answer.people.find((one: Json) => one.id === who.id);

  it('are set for the people of a shop on one screen, and offered again the next month', async () => {
    if (!E2E_DB_ENABLED) return;
    const saved = await set(crm.owner.token, [{ userId: priya.id, wonValue: 10000, dealsWon: 2, calls: 100, callsADay: 30 }, { userId: arun.id, wonValue: 5000, calls: 0 }]);
    expect(saved.people.find((one: Json) => one.id === priya.id)).toEqual({ id: priya.id, name: 'Priya', target: { wonValue: 10000, dealsWon: 2, newLeads: null, calls: 100, callsADay: 30 }, before: null });
    // Zero is no target, and Meera does not work here.
    expect(saved.people.find((one: Json) => one.id === arun.id).target).toEqual({ ...none, wonValue: 5000 });
    expect(saved.people.map((one: Json) => one.name)).not.toContain('Meera');
    await set(crm.owner.token, [{ userId: meera.id, wonValue: 1 }], 400);
    await set(crm.owner.token, [{ userId: priya.id, wonValue: -1 }], 400);
    await set(crm.owner.token, [{ userId: priya.id }, { userId: priya.id }], 400);
    await set(crm.owner.token, [], 400, { month: '2026-13' });
    await set(crm.owner.token, [{ userId: meera.id, wonValue: 4000 }], 200, { shopId: crm.shopB });
    const next = await of(crm.owner.token, `shopId=${crm.shopA}&month=${monthAfter(1)}`);
    expect(next.people.find((one: Json) => one.id === priya.id)).toMatchObject({ target: null, before: { wonValue: 10000 } });
    // Whoever is not named keeps theirs; a line without a figure is gone.
    await set(crm.owner.token, [{ userId: arun.id }]);
    const left = await of(crm.owner.token);
    expect(left.people.find((one: Json) => one.id === arun.id).target).toBeNull();
    expect(left.people.find((one: Json) => one.id === priya.id).target.wonValue).toBe(10000);
    await set(crm.owner.token, [{ userId: arun.id, wonValue: 5000 }]);
  });

  it('stand beside what was won, called and may still come', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = await standing(crm.owner.token);
    expect(line(all, priya)).toMatchObject({ wonValue: { now: 7000, target: 10000 }, dealsWon: { now: 1, target: 2 }, newLeads: { now: 5, target: null }, calls: { now: 2, target: 100 }, callsToday: { now: 2, target: 30 }, forecast: 7100 });
    expect(all.total).toMatchObject({ wonValue: { now: 13000, target: 19000 } });
    expect(all).toMatchObject({ month, running: true, undated: 1 });
    expect(all.people.map((one: Json) => one.name)).toEqual(['Priya', 'Meera', 'Arun']);
    expect((await crm.call(priya.token, 'get', '/crm/my-day', 200)).calls).toEqual({ made: 2, goal: 30 });
    expect((await crm.call(arun.token, 'get', '/crm/my-day', 200)).calls).toMatchObject({ goal: null });
    // A month that is over has no open deals to come, and the report says the same as the dashboard.
    expect(await standing(crm.owner.token, `?month=${monthAfter(-1)}`)).toMatchObject({ running: false, people: [], undated: 0 });
    const report = await crm.call(crm.owner.token, 'get', '/crm/reports/forecast', 200);
    expect(report.rows.find((one: Json) => one.key === priya.id).values).toEqual({ won: 7000, weighted: 100, forecast: 7100, target: 10000, reached: 70 });
    await crm.call(crm.owner.token, 'get', `/crm/reports/forecast/records?row=${priya.id}&column=target`, 404);
  });

  it('show a salesperson only their own line, until the shop sees everything', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const who of [priya, arun, meera]) {
      const own = await standing(who.token);
      expect(own.people.map((one: Json) => one.name)).toEqual([who.name]);
      expect(own).toMatchObject({ teams: [], total: { wonValue: own.people[0].wonValue } });
      const report = await crm.call(who.token, 'get', '/crm/reports/forecast', 200);
      expect(report.rows.map((one: Json) => one.label)).toEqual([who.name]);
      await of(who.token, undefined, 403);
      await set(who.token, [{ userId: who.id, wonValue: 1 }], 403);
    }
    await crm.publish({ features: on, shopSeesAll: true });
    expect((await standing(arun.token)).people.map((one: Json) => one.name)).toEqual(['Priya', 'Arun']);
    await set(arun.token, [{ userId: arun.id, wonValue: 1 }], 403);
    await crm.publish({ features: on, shopSeesAll: false });
  });

  it('add up for a team, for whoever leads it', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId } = crm.owner;
    const north = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      const top = await crm.prisma.salesPerson.create({ data: { companyId, name: 'Everybody', isGroup: true } });
      const folder = await crm.prisma.salesPerson.create({ data: { companyId, name: 'North', isGroup: true, parentId: top.id, userId: priya.id } });
      await crm.prisma.salesPerson.create({ data: { companyId, name: 'Arun', parentId: folder.id, userId: arun.id } });
      await crm.prisma.salesPerson.create({ data: { companyId, name: 'Meera', parentId: top.id, userId: meera.id } });
      return folder;
    });
    // Priya leads the team, and learns nothing of the larger one it stands in.
    const leader = await standing(priya.token);
    expect(leader.people.map((one: Json) => one.name)).toEqual(['Priya', 'Arun']);
    expect(leader.teams).toEqual([expect.objectContaining({ id: north.id, name: 'North', people: 2, wonValue: { now: 9000, target: 15000 } })]);
    expect((await standing(arun.token)).teams).toEqual([]);
    expect((await standing(crm.owner.token)).teams.map((one: Json) => [one.name, one.wonValue.now])).toEqual([['Everybody', 13000], ['North', 9000]]);
  });

  it('are set by a manager for their own shop only, and never by another company', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await crmCompany(app);
    await TenantContext.run({ companyId: other.owner.companyId, inRLSTx: false, systemAccess: false }, () => other.prisma.systemSetting.create({ data: { key: rolePermissionsKey(other.owner.companyId), value: { SALES: ['crm_lead:read', 'crm_lead:write', 'crm_lead:manage'] } } }));
    const manager = await other.person('Mohan');
    const theirs = (shopId: string, status: number) => other.call(manager.token, 'put', '/crm/targets', status, { shopId, month, people: [{ userId: manager.id, calls: 10 }] });
    await theirs(other.shopA, 200);
    await theirs(other.shopB, 403);
    await theirs(crm.shopA, 403);
    await other.call(other.owner.token, 'get', `/crm/targets?shopId=${crm.shopA}&month=${month}`, 403);
    expect(JSON.stringify(await other.call(other.owner.token, 'get', '/crm/performance', 200))).not.toMatch(/Priya|7000/);
  });

  it('stand on a dashboard that each person arranges for themselves', async () => {
    if (!E2E_DB_ENABLED) return;
    const mine = (token: string, boxes?: unknown, status = 200) => crm.call(token, boxes === undefined ? 'get' : 'put', '/crm/my-dashboard', status, boxes === undefined ? undefined : { boxes });
    expect(await mine(priya.token)).toEqual({ boxes: null });
    await mine(priya.token, ['team', 'statuses', 'forecast', 'saved:00000000-0000-4000-8000-000000000001']);
    await mine(priya.token, ['team', 'followups']);
    expect(await mine(priya.token)).toEqual({ boxes: ['team', 'followups'] });
    // Nobody else's changes with it.
    for (const who of [arun.token, crm.owner.token]) expect(await mine(who)).toEqual({ boxes: null });
    for (const odd of [['nothing'], ['team', 'team'], 'team', ['saved:x']]) await mine(priya.token, odd, 400);
    expect(await mine(priya.token, [])).toEqual({ boxes: [] });
    await mine(priya.token, null);
    expect(await mine(priya.token)).toEqual({ boxes: null });
  });

  it('come back from a backup with the dashboards, for who is a member there', async () => {
    if (!E2E_DB_ENABLED) return;
    const { companyId, token, user } = crm.owner;
    const definition = { dataset: 'leads', columns: ['name'], filters: [], period: { field: 'added', range: 'all' }, group: null, across: null, measure: { how: 'count', of: null }, chart: 'none' };
    const report = await crm.call(token, 'post', '/crm/saved-reports', 201, { name: 'Mine', definition });
    await crm.call(token, 'put', '/crm/my-dashboard', 200, { boxes: ['team', `saved:${report.id}`, `saved:${randomUUID()}`] });
    await set(token, [{ userId: user.id, wonValue: 1234.5, callsADay: 3 }]);
    // Of the approvers of a rule those who are there stay; with nobody left the rule goes.
    await setModule(app, crm.owner, 'approvals', true);
    const rule = (...approverIds: string[]) => ({ by: 'amount' as const, from: 1000, stages: [], approverIds });
    await crm.publish({ features: on, dealRules: [rule(priya.id, user.id), rule(priya.id)] });
    const backups = app.get(TenantBackupService, { strict: false });
    const as = <T>(of: string, work: () => Promise<T>) => TenantContext.run({ companyId: of, inRLSTx: false, systemAccess: false }, async () => await work());
    const payload = backups.parseBackupBuffer(backups.serializeBackup(await as(companyId, () => backups.exportCompany(companyId))));
    expect(payload.crmTargets).toHaveLength(4);
    const tag = randomUUID().slice(0, 8);
    const copy = await TenantContext.runWithSystemAccess(async () => {
      const made = await crm.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } });
      const { roleId } = await crm.prisma.companyMembership.findFirstOrThrow({ where: { companyId, userId: user.id } });
      await crm.prisma.companyMembership.create({ data: { companyId: made.id, userId: user.id, roleId, status: 'ACTIVE' } });
      return made.id;
    });
    await as(copy, () => backups.applyTenantReplace(copy, { ...payload, shops: payload.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, user.id));
    const targets = await as(copy, () => crm.prisma.crmTarget.findMany({ where: { companyId: copy }, include: { shop: true } }));
    expect(targets).toMatchObject([{ userId: user.id, callsADay: 3, shop: { companyId: copy } }]);
    expect(targets[0]!.wonValue?.toString()).toBe('1234.5');
    const [again] = await as(copy, () => crm.prisma.crmReport.findMany({ where: { companyId: copy } }));
    expect(await as(copy, () => crm.prisma.crmDashboard.findMany({ where: { companyId: copy } }))).toMatchObject([{ userId: user.id, boxes: ['team', `saved:${again!.id}`] }]);
    const setup = await as(copy, () => crm.prisma.crmSetupVersion.findFirstOrThrow({ where: { companyId: copy, state: 'PUBLISHED' }, orderBy: { version: 'desc' } }));
    expect(setup.document).toMatchObject({ dealRules: [rule(user.id)] });
    await crm.publish({ features: on, dealRules: [] });
    await crm.call(token, 'put', '/crm/my-dashboard', 200, { boxes: null });
    await set(token, [{ userId: user.id }]);
  });

  it('are closed with the dashboard', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: { ...on, dashboard: false } });
    for (const path of ['/crm/my-dashboard', '/crm/performance', `/crm/targets?shopId=${crm.shopA}&month=${month}`]) expect((await crm.call(crm.owner.token, 'get', path, 403)).code).toBe('CRM_FEATURE_OFF');
    await crm.publish({ features: on });
  });
});
