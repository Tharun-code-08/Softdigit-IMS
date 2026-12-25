import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import request = require('supertest');
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { generateApiKey } from '../src/modules/api-access/api-key-format';
import { AuthService } from '../src/modules/auth/auth.service';
import { dayAfter } from '../src/modules/payroll/pay-lines';
import { halfYearEnd, monthStart, monthText } from '../src/modules/payroll/pay-months';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { todayDateString, unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { PAY_SWITCHES, payReady } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Such as '2027-01', counted from this month in India. */
const month = (later: number) => {
  const [year, now] = todayDateString().split('-').map(Number);
  return new Date(Date.UTC(year, now - 1 + later, 1)).toISOString().slice(0, 7);
};

/** The pay of a person, PF and ESI over real HTTP, with every guard of the server. The rules: hr-pay-salary.e2e-spec.ts. */
describe('Salary of a person over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let owner: WorkflowContext;
  /** Works for HR beside a role that is kept to one shop. */
  let hr: string;
  let accountant: string;
  let asha: Json;
  let basic: Json;
  const saved = process.env.MFA_REQUIRED_ROLES;
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    flags = app.get(FeatureFlagsService, { strict: false });
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    hr = await login(RoleName.SALES, { isHr: true });
    accountant = await login(RoleName.ACCOUNTANT);
    asha = await hire('Asha');
    ({ basic } = await payReady(prisma, flags, { ...owner, userId: owner.user.id }));
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (app) await app.close();
  });

  async function login(role: RoleName, marks: Json = {}, own?: Json): Promise<string> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name: `The ${role}`, email: `sal-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    if (own) await prisma.employee.update({ where: { id: own.id }, data: { userId: id } });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return accessToken;
  }
  const hire = (name: string) => prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `S-${randomUUID().slice(0, 6)}`, name, shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
  async function call(token: string, method: Method, path: string, status: number, body?: Json) {
    const sent = request(app.getHttpServer())[method](`/api/v1/payroll${path}`).set('Authorization', `Bearer ${token}`);
    const res = await (body ? sent.send(body) : sent);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return status < 400 ? unwrap<any>(res.body) : res.body.error;
  }
  const setPay = (person: Json, amount: number, token = owner.token) => call(token, 'post', `/employees/${person.id}/structure`, 201, { componentId: basic.id, amount, effectiveFrom: '2026-01-01', reason: 'New contract' });
  const PF = () => ({ month: month(1), cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING', reason: null, version: 0 });
  const ESI = () => ({ month: month(1), cover: 'IN', reason: null, version: 0 });
  const FACTS = { disabilityFrom: '2026-12-01', notPaidFrom: null, notPaidReason: null, version: 0 };
  /** Every address that decides about a person. */
  const decisions = (person: Json): [string, Json][] => [[`/employees/${person.id}/pf`, PF()], [`/employees/${person.id}/esi`, ESI()], [`/employees/${person.id}/statutory`, FACTS]];
  const accept = (person: Json) => ({ people: [{ employeeId: person.id, version: 0, pf: { month: month(1), cover: 'PF_AND_PENSION' }, esi: null }] });

  it('HR sets pay with a reason, decides and accepts, and the Owner starts', async () => {
    if (!E2E_DB_ENABLED) return;
    const rent = await call(hr, 'post', '/components', 201, { code: 'HRA', name: 'House rent', kind: 'HOUSE_RENT', calc: 'PERCENT', percentOfId: basic.id });
    expect(rent).toMatchObject({ calc: 'PERCENT', percentOfId: basic.id });
    const bala = await hire('Bala');
    for (const person of [asha, bala]) await setPay(person, 18_000, hr);
    expect(await call(hr, 'post', `/employees/${asha.id}/structure`, 400, { componentId: basic.id, amount: 1, effectiveFrom: '2026-01-01', reason: ' ' })).toMatchObject({ details: { field: 'reason' } });

    const page = await call(hr, 'get', `/employees/${asha.id}/pay?month=${month(1)}`, 200);
    expect(page).toMatchObject({ version: 0, canChange: true, lines: [{ amount: '18000', reason: 'New contract', by: 'The SALES' }], pf: { covers: [], open: { month: month(1), cover: 'PF_AND_PENSION' } } });
    expect(await call(hr, 'post', `/employees/${asha.id}/pf`, 200, PF())).toMatchObject({ version: 1, pf: { covers: [{ month: month(1), cover: 'PF_AND_PENSION' }] } });
    expect(await call(hr, 'post', `/employees/${asha.id}/esi`, 409, ESI())).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: 'The SALES', at: expect.any(String) } });
    await call(hr, 'post', `/employees/${asha.id}/esi`, 200, { ...ESI(), version: 1 });
    expect(await call(hr, 'post', `/employees/${asha.id}/statutory`, 200, { ...FACTS, version: 2 })).toMatchObject({ version: 3, facts: { disabilityFrom: '2026-12-01' } });

    const { people, open } = await call(hr, 'get', `/covers?month=${month(1)}&show=open`, 200);
    expect({ open, people }).toMatchObject({ open: 1, people: [{ employee: { id: bala.id, name: 'Bala' }, version: 0, mayDecide: true, pay: '18000.00', wages: '18000.00' }] });
    const [{ pf, esi }] = people;
    const shown = ({ month: of, cover }: Json) => ({ month: of, cover });
    expect(await call(hr, 'post', '/covers/accept', 200, { people: [{ employeeId: bala.id, version: 0, pf: shown(pf.open), esi: shown(esi.open) }] })).toEqual({ saved: 1, left: [] });
    await call(owner.token, 'post', '/start', 200, { firstMonth: month(1), endOldDeductions: true, deleteDrafts: false, version: 1 });

    const line = await call(hr, 'post', `/employees/${asha.id}/structure`, 201, { componentId: rent.id, amount: 40, unit: 'PERCENT', effectiveFrom: `${month(1)}-01`, reason: 'New contract' });
    expect(await call(hr, 'delete', `/structure/${line.id}?lastDay=${month(2)}-10`, 400)).toMatchObject({ details: { field: 'reason' } });
    expect(await call(hr, 'post', `/structure/${line.id}/end`, 200, { lastDay: `${month(2)}-10`, reason: 'Lives with us now' })).toMatchObject({ endReason: 'REMOVED' });
  });

  it('is read by whoever sees pay, without what is only for the Owner and HR, and changed by nobody else', async () => {
    if (!E2E_DB_ENABLED) return;
    await setPay(asha, 23_000);
    await call(owner.token, 'post', `/employees/${asha.id}/statutory`, 200, { ...FACTS, notPaidFrom: month(6), notPaidReason: 'Health' });
    await call(owner.token, 'post', `/employees/${asha.id}/pf`, 200, { ...PF(), cover: 'OUT', reason: 'Health', version: 1 });
    const { lines: [{ id: lineId }] } = await call(owner.token, 'get', `/employees/${asha.id}/pay`, 200);
    const changes: [string, Json][] = [...decisions(asha), ['/covers/accept', accept(asha)], [`/structure/${lineId}/end`, { lastDay: '2026-12-31', reason: 'x' }]];
    const [admin, sees] = [await login(RoleName.ADMIN), await login(RoleName.ADMIN, { seesPay: true })];
    for (const token of [accountant, sees]) {
      const read = [await call(token, 'get', `/employees/${asha.id}/pay`, 200), await call(token, 'get', '/covers', 200)];
      expect(read[0]).toMatchObject({ version: 0, canChange: false, facts: null, pf: { covers: [{ cover: 'OUT', reason: null }], open: null }, esi: { covers: [], open: null } });
      expect(read[1]).toMatchObject({ open: 0, people: [{ version: 0, mayDecide: false, pf: { now: 'OUT', open: null }, esi: { now: null, until: null, open: null } }] });
      expect(JSON.stringify(read)).not.toMatch(/Health|disability":|limit|2026-12-01/);
      for (const [path, body] of changes) await call(token, 'post', path, 403, body);
    }
    for (const path of [`/employees/${asha.id}/pay`, '/covers']) await call(admin, 'get', path, 403);
    for (const [path, body] of changes) await call(admin, 'post', path, 403, body);
  });

  describe('two people with the same pay who are both in ESI, one with a disability and one until the end of the half-year', () => {
    const thisMonth = () => month(0);
    /** The first month after the half-year. */
    const ahead = () => monthText(dayAfter(halfYearEnd(monthStart(thisMonth()))));
    let bala: Json;
    let readers: string[];

    beforeEach(async () => {
      if (!E2E_DB_ENABLED) return;
      bala = await hire('Bala');
      readers = [accountant, await login(RoleName.ADMIN, { seesPay: true })];
      await setPay(asha, 23_000);
      await setPay(bala, 23_000);
      await call(owner.token, 'post', `/employees/${asha.id}/statutory`, 200, FACTS);
      for (const [person, cover, version] of [[asha, 'IN', 1], [bala, 'UNTIL_PERIOD_END', 0]] as const) {
        await call(owner.token, 'post', `/employees/${person.id}/esi`, 200, { month: thisMonth(), cover, reason: 'Checked', version });
        await call(owner.token, 'post', `/employees/${person.id}/pf`, 200, { ...PF(), month: thisMonth(), version: version + 1 });
      }
    });

    const history = async (token: string, person: Json): Promise<Json[]> =>
      unwrap((await request(app.getHttpServer()).get(`/api/v1/hr-history?kind=pay&take=100&employeeId=${person.id}`).set('Authorization', `Bearer ${token}`).expect(200)).body);
    /** Everything but who it is about, and the ids and times of the lines. */
    const alike = (answer: unknown): unknown => JSON.parse(JSON.stringify(answer, (key, value: unknown) => (['id', 'employeeId', 'employee', 'at'].includes(key) ? undefined : value)));
    async function expectTheSame(query: string) {
      for (const token of readers) {
        const [first, second] = [await call(token, 'get', `/employees/${asha.id}/pay${query}`, 200), await call(token, 'get', `/employees/${bala.id}/pay${query}`, 200)];
        expect(alike(first)).toEqual(alike(second));
        expect(second.esi).toMatchObject({ covers: [{ month: thisMonth(), state: 'CURRENT', cover: 'IN', until: null, reason: null, by: null, at: null }], open: null });
        expect(second.esi.covers).toHaveLength(1);
        const { people, open } = await call(token, 'get', `/covers${query}`, 200);
        expect(people.map(({ employee }: Json) => employee.name)).toEqual(['Asha', 'Bala']);
        expect(alike(people[0])).toEqual(alike(people[1]));
        expect({ open, esi: people[1].esi }).toEqual({ open: 0, esi: { now: 'IN', until: null, open: null } });
        expect(await call(token, 'get', `/covers${query}${query ? '&' : '?'}show=open`, 200)).toMatchObject({ people: [], open: 0 });
        expect((await call(token, 'get', `/setup${query}`, 200)).missing).toEqual([]);
      }
      const [, sees] = readers;
      expect(alike(await history(sees, asha))).toEqual(alike(await history(sees, bala)));
    }

    it('look the same to others who see pay, also for a later month, until that day has come', async () => {
      if (!E2E_DB_ENABLED) return;
      await expectTheSame('');
      await expectTheSame(`?month=${ahead()}`);
      // The Owner sees both as they are.
      expect((await call(owner.token, 'get', `/covers?month=${ahead()}`, 200)).people.map(({ esi }: Json) => esi.now)).toEqual(['IN', 'OUT']);
      await call(owner.token, 'post', `/employees/${bala.id}/esi`, 200, { month: ahead(), cover: 'OUT', reason: 'Checked', version: 2 });
      await expectTheSame(`?month=${ahead()}`);
    });

    it('and after a start with a first month to come', async () => {
      if (!E2E_DB_ENABLED) return;
      await call(owner.token, 'post', '/start', 200, { firstMonth: ahead(), endOldDeductions: true, deleteDrafts: false, version: 1 });
      await expectTheSame('');
      await expectTheSame(`?month=${ahead()}`);
    });
  });

  it('leaves the own record and a hidden person to the Owner', async () => {
    if (!E2E_DB_ENABLED) return;
    const [meena, boss] = [await hire('Meena'), await hire('Director')];
    const own = await login(RoleName.SALES, { isHr: true }, meena);
    for (const person of [meena, boss]) await setPay(person, 18_000);
    await prisma.employee.update({ where: { id: boss.id }, data: { payHiddenAt: new Date() } });
    expect(await call(own, 'get', `/employees/${meena.id}/pay`, 200)).toMatchObject({ canChange: false });
    for (const [path, body] of decisions(meena)) expect(await call(own, 'post', path, 403, body)).toMatchObject({ code: 'OWN_RECORD' });
    for (const token of [own, accountant]) expect(await call(token, 'get', `/employees/${boss.id}/pay`, 403)).toMatchObject({ code: 'PAY_HIDDEN' });
    for (const [path, body] of decisions(boss)) expect(await call(own, 'post', path, 403, body)).toMatchObject({ code: 'PAY_HIDDEN' });
    expect((await call(own, 'get', '/covers', 200)).people.map(({ employee }: Json) => employee.name)).toEqual(['Asha', 'Meena']);
    expect(await call(own, 'post', '/covers/accept', 200, { people: [meena, boss].flatMap((person) => accept(person).people) })).toMatchObject({ saved: 0, left: [{ employeeId: meena.id }, { employeeId: boss.id }] });
    for (const person of [meena, boss]) await call(owner.token, 'post', `/employees/${person.id}/pf`, 200, PF());
  });

  it('is closed to API keys, whatever is written on them, to other companies, and while the new payroll is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    await setPay(asha, 18_000);
    const reads = [`/employees/${asha.id}/pay`, '/covers'];
    const { key, prefix, hash } = generateApiKey();
    const actor = { companyId: owner.companyId, actorId: owner.user.id };
    await app.get(ConfigDraftService, { strict: false }).create({ ...actor, moduleKey: 'api-access', enabled: true });
    await app.get(ConfigPublishService, { strict: false }).publish({ ...actor, expectedBaseVersion: 0 });
    await prisma.apiKey.create({ data: { companyId: owner.companyId, name: 'Pay', prefix, keyHash: hash, permissions: ['payroll:read', 'payroll:manage'], createdById: owner.user.id } });
    for (const path of reads) await call(key, 'get', path, 403);
    for (const [path, body] of [...decisions(asha), ['/covers/accept', accept(asha)] as const]) await call(key, 'post', path, 403, body);

    const mine = owner;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    for (const feature of PAY_SWITCHES) await flags.setEnabled(owner.companyId, feature, true);
    await call(owner.token, 'get', reads[0], 404);
    for (const [path, body] of decisions(asha)) await call(owner.token, 'post', path, 404, body);
    expect(await call(owner.token, 'get', '/covers', 200)).toMatchObject({ people: [], open: 0 });

    await flags.setEnabled(mine.companyId, 'hr-payroll', false);
    for (const path of reads) expect(await call(mine.token, 'get', path, 403)).toMatchObject({ code: 'PAYROLL_OFF' });
    for (const [path, body] of decisions(asha)) expect(await call(mine.token, 'post', path, 403, body)).toMatchObject({ code: 'PAYROLL_OFF' });
    // The page of before comes back, and takes pay without a reason again.
    expect(await call(mine.token, 'get', `/employees/${asha.id}/structure`, 200)).toMatchObject([{ unit: 'AMOUNT', amount: '18000' }]);
    await call(mine.token, 'post', `/employees/${asha.id}/structure`, 201, { componentId: basic.id, amount: 19_000 });
  });
});
