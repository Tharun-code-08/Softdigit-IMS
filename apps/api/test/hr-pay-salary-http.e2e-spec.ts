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
import { enterTotals, freeFromTax, PAY_SWITCHES, payReady } from './helpers/pay-ready';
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
  const hire = async (name: string) => {
    const person = await prisma.employee.create({ data: { companyId: owner.companyId, employeeCode: `S-${randomUUID().slice(0, 6)}`, name, shopId: owner.shopId, joiningDate: new Date('2025-01-01') } });
    await freeFromTax(prisma, owner.companyId, person.id);
    return person;
  };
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

  it('the usage of the organisation counts the requests and does not name what was decided', async () => {
    if (!E2E_DB_ENABLED) return;
    await setPay(asha, 18_000);
    await call(hr, 'get', `/employees/${asha.id}/pay`, 200);
    for (const [at, [path, body]] of decisions(asha).entries()) await call(hr, 'post', path, 200, { ...body, version: at });
    const events = () => prisma.tenantUsageEvent.findMany({ where: { companyId: owner.companyId, dimensions: { path: ['endpoint'], string_starts_with: 'EmployeePayController' } }, select: { metric: true, dimensions: true } });
    // The outcome of a request is written after its answer.
    for (let tries = 0; tries < 50 && (await events()).length < 8; tries++) await new Promise((done) => setTimeout(done, 100));
    const written = await events();
    expect(written.map(({ metric }) => metric).sort()).toEqual([...Array(4).fill('requests'), ...Array(4).fill('responses')]);
    for (const { dimensions } of written) expect(dimensions).not.toHaveProperty('method');
    expect(new Set(written.map(({ dimensions }) => (dimensions as Json).endpoint))).toEqual(new Set(['EmployeePayController']));
  });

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
    const shownEsi = { ...shown(esi.open), until: esi.open.until };
    // An older page does not send the last day that it showed.
    expect(await call(hr, 'post', '/covers/accept', 400, { people: [{ employeeId: bala.id, version: 0, pf: null, esi: shown(esi.open) }] })).toMatchObject({ details: { field: 'until' } });
    expect(await call(hr, 'post', '/covers/accept', 200, { people: [{ employeeId: bala.id, version: 0, pf: shown(pf.open), esi: shownEsi }] })).toEqual({ saved: 1, left: [] });
    await enterTotals(prisma, { companyId: owner.companyId, userId: owner.user.id }, month(1));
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
      expect(read[0]).toMatchObject({ version: 0, canChange: false, facts: null, pf: { covers: [{ cover: 'OUT', reason: null }], open: null }, tellsEsi: false, esi: null });
      expect(read[1]).toMatchObject({ open: 0, tellsEsi: false, people: [{ version: 0, mayDecide: false, pf: { now: 'OUT', open: null }, esi: null }] });
      expect(JSON.stringify(read)).not.toMatch(/Health|disability":|limit|2026-12-01/);
      for (const [path, body] of changes) await call(token, 'post', path, 403, body);
    }
    for (const path of [`/employees/${asha.id}/pay`, '/covers']) await call(admin, 'get', path, 403);
    for (const [path, body] of changes) await call(admin, 'post', path, 403, body);
  });

  describe('two people with the same pay, one with a disability', () => {
    /** The first month after the half-year. */
    const ahead = () => monthText(dayAfter(halfYearEnd(monthStart(month(0)))));
    let bala: Json;
    let readers: string[];

    beforeEach(async () => {
      if (!E2E_DB_ENABLED) return;
      bala = await hire('Bala');
      readers = [accountant, await login(RoleName.ADMIN, { seesPay: true })];
      for (const person of [asha, bala]) await setPay(person, 23_000);
      for (const person of [asha, bala]) await call(owner.token, 'post', `/employees/${person.id}/pf`, 200, { ...PF(), month: month(0) });
    });

    const read = (token: string, path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).expect(200);
    /** Everything but who it is about, and the ids and times. */
    const alike = (answer: unknown): unknown =>
      JSON.parse(JSON.stringify(answer, (key, value: unknown) => (['id', 'employeeId', 'employee', 'entityId', 'lineId', 'at', 'createdAt', 'requestId', 'metadata', 'timestamp'].includes(key) ? undefined : value)));
    async function expectTheSame(query = '') {
      const both = async (of: (person: Json) => Promise<unknown>) => { const [first, second] = [await of(asha), await of(bala)]; expect(alike(first)).toEqual(alike(second)); return first as Json; };
      for (const token of readers) {
        expect(await both((person) => call(token, 'get', `/employees/${person.id}/pay${query}`, 200))).toMatchObject({ tellsEsi: false, esi: null, facts: null, version: 0 });
        const { people, open, tellsEsi } = await call(token, 'get', `/covers${query}`, 200);
        expect(people.map(({ employee }: Json) => employee.name)).toEqual(['Asha', 'Bala']);
        expect(alike(people[0])).toEqual(alike(people[1]));
        expect({ open, tellsEsi, esi: people[0].esi }).toEqual({ open: 0, tellsEsi: false, esi: null });
        expect(await call(token, 'get', `/covers${query}${query ? '&' : '?'}show=open`, 200)).toMatchObject({ people: [], open: 0 });
        expect(await call(token, 'get', `/setup${query}`, 200)).toMatchObject({ missing: [], tellsCovers: false });
        // Whatever they send, they are refused in the same words.
        for (const [at, [, body]] of decisions(asha).entries()) await both((person) => call(token, 'post', decisions(person)[at][0], 403, body));
        await both((person) => call(token, 'post', '/covers/accept', 403, accept(person)));
        // The general audit log, by person, and all of it.
        await both(async (person) => (await read(token, `/audit/entity/EMPLOYEE_SALARY/${person.id}`)).body.data);
        const all = JSON.stringify((await read(token, '/audit?limit=100')).body);
        expect(all).toContain('PF_DECIDED');
        expect(all).not.toMatch(/ESI|FACTS|PERSON_PAY|disability/i);
      }
      const history = await both(async (person) => unwrap((await read(readers[1], `/hr-history?kind=pay&take=100&employeeId=${person.id}`)).body));
      expect(JSON.stringify(history)).not.toMatch(/ESI|FACTS|esi/);
    }

    it('look the same to others who see pay, whatever is decided and entered, and for every month', async () => {
      if (!E2E_DB_ENABLED) return;
      await expectTheSame();
      await call(owner.token, 'post', `/employees/${asha.id}/statutory`, 200, { ...FACTS, version: 1 });
      await expectTheSame();
      // First only for a month ahead, and then for this one.
      for (const [of, covers] of [[ahead(), ['IN', 'OUT']], [month(0), ['IN', 'UNTIL_PERIOD_END']]] as const) {
        for (const [person, cover] of [[asha, covers[0]], [bala, covers[1]]] as const) {
          const { version } = await call(owner.token, 'get', `/employees/${person.id}/pay`, 200);
          await call(owner.token, 'post', `/employees/${person.id}/esi`, 200, { month: of, cover, reason: 'Checked', version });
        }
        await expectTheSame();
        await expectTheSame(`?month=${ahead()}`);
      }
      expect((await call(owner.token, 'get', `/covers?month=${ahead()}`, 200)).people.map(({ esi }: Json) => esi.now)).toEqual(['IN', 'OUT']);
      // The same raise for both.
      for (const person of [asha, bala]) await setPay(person, 24_000);
      await expectTheSame();
      await enterTotals(prisma, { companyId: owner.companyId, userId: owner.user.id }, ahead());
      await call(owner.token, 'post', '/start', 200, { firstMonth: ahead(), endOldDeductions: true, deleteDrafts: false, version: 1 });
      await expectTheSame();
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
