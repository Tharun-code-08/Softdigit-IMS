import { randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import request = require('supertest');
import type { WorkflowFeature } from '../src/common/workflow-engine/ops/feature-flags.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { DayPlace } from '../src/modules/attendance/today';
import { AuthService } from '../src/modules/auth/auth.service';
import type { HomeDto, HomeTodayDto } from '../src/modules/hr-home/home.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';
import { payReady, startedFrom } from './helpers/pay-ready';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';

type Json = Record<string, any>;
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Login = { id: string; token: string };
const DAY_MS = 24 * 3600_000;
/** Days from today in India, where the company is. */
const day = (n = 0) => new Date(Date.now() + 5.5 * 3600_000 + n * DAY_MS).toISOString().slice(0, 10);
const ACCOUNT = { bankAccountName: 'As on the passbook', bankAccountNumber: '500011112222', bankIfsc: 'HDFC0000123' };
const names = (list: { people: { name: string }[] }) => list.people.map(({ name }) => name);

/** The first page of HR over HTTP on a real database. What is worked out without one: home-facts.spec.ts and today.spec.ts. */
describe('Home of HR (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: WorkflowContext;
  let queries: ReturnType<typeof countQueries>;
  let nextMobile = 9_100_000_000;
  const env = { MFA_REQUIRED_ROLES: '', SECRET_VAULT_KEYS: `hr1:${Buffer.alloc(32, 1).toString('base64')}`, SECRET_VAULT_ACTIVE_KEY: 'hr1' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  jest.setTimeout(180_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(process.env, env);
    queries = countQueries();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    owner = await seedWorkflowMasterData(app);
    await openHr(prisma, owner.user.id);
    await flag('hr-people', true);
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const flag = (name: WorkflowFeature, on: boolean) => app.get(FeatureFlagsService, { strict: false }).setEnabled(owner.companyId, name, on);
  const send = (method: Method, path: string, body?: Json, token = owner.token) => {
    const sent = request(app.getHttpServer())[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
    return body ? sent.send(body) : sent;
  };
  async function call<T = Json>(method: Method, path: string, status: number, body?: Json, token?: string): Promise<T> {
    const res = await send(method, path, body, token);
    expect({ path, status: res.status, body: res.body }).toMatchObject({ path, status });
    return unwrap<T>(res.body) as T;
  }
  const code = async (sent: request.Test) => { const { status, body } = await sent; return [status, body.error?.code].join(' '); };
  const home = (token?: string) => call<HomeDto>('get', '/hr-home', 200, undefined, token);
  const today = (query = '', token?: string) => call<HomeTodayDto>('get', `/hr-home/today${query}`, 200, undefined, token);

  async function login(role: RoleName, marks: Json = {}, name = `The ${role}`): Promise<Login> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name, email: `home-${randomUUID().slice(0, 8)}@e2e.local`, passwordHash: 'x', roleId, shopId: owner.shopId } });
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: marks });
    const { accessToken } = await app.get(AuthService, { strict: false }).issueSessionForUser(id);
    await openHr(prisma, id);
    return { id, token: accessToken as string };
  }
  /** The HR role is on, and this login has it. */
  async function hrLogin(role: RoleName = RoleName.SALES, name = 'Meera Nair') {
    await flag('hr-office', true);
    return login(role, { isHr: true }, name);
  }
  /** Somebody who has long been on file, written without a line in the history. */
  const known = (name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => prisma.employee.create({
    data: { companyId: owner.companyId, employeeCode: `H-${randomUUID().slice(0, 8)}`, name, phone: String(nextMobile++), joiningDate: new Date('2025-01-01'), shopId: owner.shopId, ...more },
  });
  const hire = (name: string, more: Json = {}) => call('post', '/employees', 201, { name, employeeCode: `H-${randomUUID().slice(0, 6)}`, phone: String(nextMobile++), joiningDate: '2025-01-01', ...more });
  const component = (part: string) => call('post', '/payroll/components', 201, { code: part, name: part });
  const pay = (person: Json, part: Json, amount: number, token?: string) => call('post', `/payroll/employees/${person.id}/structure`, 201, { componentId: part.id, amount, effectiveFrom: '2025-01-01' }, token);
  const openRun = async (periodMonth: number) => `/payroll/runs/${(await call('post', '/payroll/runs', 201, { periodYear: 2026, periodMonth })).id}`;
  async function sendForReview(run: string) {
    const { notCalculated } = await call('post', `${run}/generate`, 201);
    await call('post', `${run}/review`, 201, { confirmedEmployeeIds: notCalculated.map(({ employeeId }: Json) => employeeId) });
  }
  async function approve(run: string) {
    const { netTotal, reviewedAt } = await call('get', run, 200);
    await call('post', `${run}/approve`, 201, { expectedNetTotal: netTotal, reviewedAt });
  }

  it('is closed until the company has it, and is there for the people who may change staff', async () => {
    if (!E2E_DB_ENABLED) return;
    const [accountant, admin, sales] = [await login(RoleName.ACCOUNTANT), await login(RoleName.ADMIN), await login(RoleName.SALES)];
    await flag('hr-people', false);
    for (const token of [owner.token, accountant.token]) expect(await code(send('get', '/hr-home', undefined, token))).toBe('403 NOT_SWITCHED_ON');
    expect(await code(send('get', '/hr-home/today'))).toBe('403 NOT_SWITCHED_ON');

    await flag('hr-people', true);
    const { headers } = await send('get', '/hr-home').expect(200);
    expect(headers['cache-control']).toBe('no-store');
    expect(await code(send('get', '/hr-home', undefined, accountant.token))).toBe('403 PEOPLE_READ_ONLY');
    await send('get', '/hr-home', undefined, sales.token).expect(403);
    await request(app.getHttpServer()).get('/api/v1/hr-home').expect(401);
    // An Admin changes staff until the company has an HR role.
    expect(await home(admin.token)).toMatchObject({ owner: null, notReady: null, documents: null });
    const hr = await hrLogin(RoleName.STAFF);
    expect(await code(send('get', '/hr-home', undefined, admin.token))).toBe('403 PEOPLE_READ_ONLY');
    expect(await home(hr.token)).toMatchObject({ owner: null, notReady: { withoutPay: { count: 0 } }, documents: { over: 0, soon: 0 } });

    await send('get', '/hr-home/today').expect(403);
    await flag('hr-attendance', true);
    await send('get', '/hr-home/today', undefined, accountant.token).expect(403);
    expect((await send('get', '/hr-home/today').expect(200)).headers['cache-control']).toBe('no-store');
    expect(await code(send('get', '/hr-home/today?shopId=nowhere'))).toMatch(/^400/);
  });

  it('shows a new company nothing it cannot know, and each block once its part is switched on', async () => {
    if (!E2E_DB_ENABLED) return;
    const first = await home();
    expect(first).toMatchObject({
      date: day(), attendance: false, setup: { missing: expect.any(Number) }, people: { working: 0, onNotice: 0, joined: 0, leaving: 0 },
      phoneApp: null, notice: null, documents: { over: 0, soon: 0 }, notReady: { withoutAccount: { count: 0, people: [] }, withoutPay: { count: 0, people: [] } },
      owner: { needsYou: [], run: null, late: [], since: { month: null, day: day(-30) }, look: { endedParts: { count: 0, parts: [] }, sameNumber: { count: 0, numbers: [] } }, hrChanged: { count: 0, lines: [] }, leaverLogins: null },
    });
    for (const name of ['hr-app-logins', 'hr-notice', 'hr-attendance'] as const) await flag(name, true);
    // No version of the notice is in force, so nobody knows who has read it.
    expect(await home()).toMatchObject({ attendance: true, phoneApp: { joined: 0, invited: 0, expired: 0, notInvited: 0, blocked: 0, phonesWaiting: null }, notice: null });
  });

  it('counts the people who work here today, their phones, documents and answers to the notice', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-app-logins', true);
    await flag('hr-notice', true);
    const { companyId } = owner;
    const [asha, bala, chitra, deepa] = [
      await known('Asha', { joiningDate: new Date(day(-29)), bankAccountNumber: '500011112222' }), await known('Bala', { status: 'ON_NOTICE', exitDate: new Date(day(30)), upiId: 'bala@upi' }),
      await known('Chitra', { exitDate: new Date(day()) }), await known('Deepa'),
    ];
    // They do not work here today, so they are in no number.
    const [coming, gone] = [await known('Esha', { joiningDate: new Date(day(1)) }), await known('Farid', { status: 'EXITED', isActive: false, exitDate: new Date(day(-1)) })];

    const invitation = (person: Json, more: Partial<Prisma.StaffLoginUncheckedCreateInput>) => ({ companyId, employeeId: person.id, phoneE164: `+91${person.phone}`, expiresAt: new Date(Date.now() + DAY_MS), ...more });
    const staff = await login(RoleName.STAFF);
    await prisma.employee.update({ where: { id: asha.id }, data: { userId: staff.id } });
    await prisma.staffLogin.createMany({ data: [invitation(asha, { userId: staff.id, joinedAt: new Date() }), invitation(bala, {}), invitation(chitra, { expiresAt: new Date(Date.now() - 1000) }), invitation(coming, {})] });
    const phone = (deviceId: string, more: Partial<Prisma.StaffPhoneUncheckedCreateInput> = {}) => ({ companyId, employeeId: asha.id, userId: staff.id, deviceId, state: 'WAITING' as const, firstSeenAt: new Date(), lastSeenAt: new Date(), ...more });
    await prisma.staffPhone.createMany({ data: [phone('one'), phone('two', { forgottenAt: new Date() }), phone('three', { state: 'APPROVED' }), phone('four', { employeeId: gone.id })] });

    const paper = (person: Json, ends: number | null, more: Partial<Prisma.HrDocumentUncheckedCreateInput> = {}) => ({ companyId, employeeId: person.id, key: randomUUID(), kind: 'CONTRACT' as const, type: 'PDF' as const, sizeBytes: 1, aadhaarCovered: false, addedAt: new Date(), endsOn: ends === null ? null : new Date(day(ends)), ...more });
    await prisma.hrDocument.createMany({ data: [paper(asha, -1), paper(asha, 0), paper(bala, 30), paper(bala, 31), paper(bala, null), paper(chitra, -5, { deletedAt: new Date() }), paper(gone, -5), paper(coming, 5)] });

    const { id: noticeId } = await prisma.hrNotice.create({ data: { companyId, version: 1, bankVersion: 1, text: 'What we keep', bankText: 'Your account', contactName: 'Meera', contactReach: 'At the office', validFrom: new Date(day(-3)), publishedAt: new Date(Date.now() - 3 * DAY_MS), edit: 1, editedAt: new Date() } });
    const reply = (person: Json, said: 'READ' | 'NOT_AGREED' | 'BANK_NO') => ({ companyId, employeeId: person.id, noticeId, reply: said, way: 'PAPER' as const, day: new Date(day(-2)), answeredAt: new Date() });
    await prisma.hrNoticeAnswer.createMany({ data: [reply(asha, 'READ'), reply(asha, 'BANK_NO'), reply(bala, 'NOT_AGREED'), reply(chitra, 'NOT_AGREED')] });
    const way = (person: Json, from: number, how: 'PHONE' | 'HR_MARKS') => prisma.hrPersonCheckInRule.create({ data: { companyId, employeeId: person.id, validFrom: new Date(day(from)), way: how, outside: false, reason: 'x' } });
    await way(chitra, -1, 'HR_MARKS');

    const named = ({ id, name }: Json) => ({ id, name });
    expect(await home()).toMatchObject({
      people: { working: 4, onNotice: 1, joined: 1, leaving: 2 },
      phoneApp: { joined: 1, invited: 1, expired: 1, notInvited: 1, blocked: 0, phonesWaiting: 1 },
      documents: { over: 1, soon: 2, people: { count: 2, people: [named(asha), named(bala)] } },
      // Deepa and Esha have not answered. Chitra does not agree either, but HR marks their days since yesterday.
      notice: { unread: 2, notAgreed: { count: 1, people: [named(bala)] }, accountAfterNo: { count: 1, people: [named(asha)] } },
      notReady: { withoutAccount: { count: 2, people: [named(chitra), named(deepa)] }, withoutPay: { count: 4 } },
    });
    // Entered for tomorrow is enough: HR has seen it.
    await way(bala, 1, 'HR_MARKS');
    await prisma.companyMembership.update({ where: { userId_companyId: { userId: staff.id, companyId } }, data: { status: 'SUSPENDED' } });
    expect(await home()).toMatchObject({ notice: { notAgreed: { count: 0, people: [] } }, phoneApp: { joined: 0, blocked: 1, phonesWaiting: 1 } });
    // With attendance both stand in the list of what waits, and nowhere else.
    await flag('hr-attendance', true);
    expect(await home()).toMatchObject({ notice: { unread: 2, notAgreed: null, accountAfterNo: { count: 1 } }, phoneApp: { blocked: 1, phonesWaiting: null } });
  });

  it('knows who has no pay today by the check of the payroll run', async () => {
    if (!E2E_DB_ENABLED) return;
    const basic = await component('BASIC');
    const [asha, , chitra, deepa] = [await known('Asha'), await known('Bala'), await known('Chitra'), await known('Deepa')];
    await pay(asha, basic, 18_000);
    const line = (person: Json, from: string, to: string | null) => prisma.employeeSalaryStructureLine.create({ data: { companyId: owner.companyId, employeeId: person.id, componentId: basic.id, amount: 100, payType: 'MONTHLY', typedOn: new Date('2026-01-01'), effectiveFrom: new Date(from), effectiveTo: to ? new Date(to) : null } });
    await line(chitra, '2025-01-01', day(-1));
    await line(deepa, day(1), null);
    // Paid per hour: Esha without an amount, Farid with one.
    await known('Esha', { payType: 'HOURLY' });
    const farid = await known('Farid', { payType: 'HOURLY' });
    await prisma.employeeSalaryStructureLine.create({ data: { companyId: owner.companyId, employeeId: farid.id, componentId: basic.id, amount: 100, payType: 'HOURLY', typedOn: new Date('2026-01-01'), effectiveFrom: new Date('2026-01-01') } });
    expect(names((await home()).notReady!.withoutPay)).toEqual(['Bala', 'Chitra', 'Deepa', 'Esha']);
  });

  it('with the new payroll it names who has no pay by the rules of that one, a hidden person only to the Owner, and no run of it as late before its pay is due', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrLogin();
    const { companyId } = owner;
    const flags = app.get(FeatureFlagsService, { strict: false });
    const { basic } = await payReady(prisma, flags, { companyId, shopId: owner.shopId, userId: owner.user.id }, { registered: false });
    const month = day().slice(0, 7);
    await startedFrom(prisma, companyId, month);
    const [asha, chitra, boss, partner] = [await known('Asha'), await known('Chitra'), await known('Boss'), await known('Partner')];
    const bala = await known('Bala');
    const line = { companyId, payType: 'MONTHLY', typedOn: new Date('2026-01-01'), effectiveFrom: new Date('2026-01-01') } as const;
    await prisma.employeeSalaryStructureLine.create({ data: { ...line, employeeId: asha.id, componentId: basic.id, amount: 18_000 } });
    // A percentage whose other part she does not have is no pay.
    const rent = await prisma.salaryComponent.create({ data: { companyId, code: 'RENT', name: 'House rent', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: basic.id } });
    await prisma.employeeSalaryStructureLine.create({ data: { ...line, employeeId: chitra.id, componentId: rent.id, unit: 'PERCENT', amount: 40 } });
    // Bala has the row that every decision about PF makes, and no mark in it.
    const decided = { companyId, version: 1, changedById: owner.user.id, changedAt: new Date() };
    await prisma.hrPersonStatutory.create({ data: { ...decided, employeeId: bala.id } });
    await prisma.hrPersonStatutory.create({ data: { ...decided, employeeId: partner.id, notPaidFrom: new Date(`${month}-01`), notPaidReason: 'Partner' } });
    await call('put', `/employees/${boss.id}/pay-hidden`, 200, { hidden: true });

    const forOwner = await home();
    expect([names(forOwner.notReady!.withoutPay), names(forOwner.notReady!.withoutAccount)]).toEqual([['Bala', 'Boss', 'Chitra'], ['Asha', 'Bala', 'Boss', 'Chitra']]);
    const forHr = await home(hr.token);
    expect(forHr.notReady).toMatchObject({ withoutPay: { count: 2 }, withoutAccount: { count: 3 } });
    expect(JSON.stringify(forHr)).not.toMatch(/Boss/);

    const approved = { companyId, status: 'APPROVED', approvedAt: new Date(), employeeCount: 1, netTotal: 1 } as const;
    await prisma.payrollRun.createMany({ data: [{ ...approved, periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), method: 'FULL' }, { ...approved, periodYear: 2026, periodMonth: 9 }] });
    expect((await home()).owner).toMatchObject({ needsYou: [], late: [{ month: '2026-09' }], run: { month, status: 'APPROVED' } });
  });

  describe('what is still open about pay', () => {
    const month = day().slice(0, 7);
    const firstOf = (one: string) => new Date(`${one}-01`);
    const [year, no] = [Number(month.slice(0, 4)), Number(month.slice(5))];
    async function newPayroll() {
      await payReady(prisma, app.get(FeatureFlagsService, { strict: false }), { companyId: owner.companyId, shopId: owner.shopId, userId: owner.user.id }, { registered: false });
      await startedFrom(prisma, owner.companyId, month);
    }
    const advanceOf = (employeeId: string) => ({
      companyId: owner.companyId, employeeId, kind: 'ADVANCE' as const, amount: 4_000, givenOn: firstOf(month), monthlyCut: 4_000, firstCut: firstOf(month), reason: 'Fees', key: randomUUID(), madeById: owner.user.id, madeAt: new Date(),
    });
    const paidRun = (more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) =>
      prisma.payrollRun.create({ data: { companyId: owner.companyId, periodYear: year, periodMonth: no, method: 'FULL', status: 'PAID', reviewedAt: new Date(), ...more } });
    /** With a line, as a payslip that was calculated. */
    async function payslips(runId: string, employeeIds: string[]) {
      const made = employeeIds.map((employeeId) => ({ id: randomUUID(), runId, companyId: owner.companyId, employeeId, forYear: year, forMonth: no }));
      await prisma.payslip.createMany({ data: made });
      await prisma.payslipLine.createMany({ data: made.map(({ id: payslipId }) => ({ payslipId, name: 'Basic pay', type: 'EARNING' as const, amount: 100 })) });
      return made;
    }

    it('is what somebody owes and no run takes any more, and what is hidden or of an own run only for the Owner', async () => {
      if (!E2E_DB_ENABLED) return;
      const [hr, accountant] = [await hrLogin(), await login(RoleName.ACCOUNTANT)];
      await newPayroll();
      // The month of the last day, which is the one before on the first of a month.
      const [lastDay, ofLast] = [new Date(day(-1)), day(-1).slice(0, 7)];
      await startedFrom(prisma, owner.companyId, ofLast);
      const gone = { exitDate: lastDay, status: 'EXITED' as const };
      const [asha, bala, chitra, devi, boss] = [await known('Asha', gone), await known('Bala'), await known('Chitra'), await known('Devi', gone), await known('Boss', { ...gone, payHiddenAt: new Date() })];
      const [elan, farah] = [await known('Elan', gone), await known('Farah')];
      const period = { periodYear: Number(ofLast.slice(0, 4)), periodMonth: Number(ofLast.slice(5)) };
      /** A last pay that is over, with the pay of the month. */
      const lastPaid = async (employeeId: string, ownerOnly = false) => {
        const { id: runId } = await paidRun({ ...period, type: 'LEAVER', lastDay, ownerOnly });
        await prisma.hrRunPerson.create({ data: { companyId: owner.companyId, runId, employeeId } });
        await prisma.payslip.create({ data: { runId, companyId: owner.companyId, employeeId, forYear: period.periodYear, forMonth: period.periodMonth, holdsMonth: firstOf(ofLast) } });
        return runId;
      };
      // The last pay of Asha is still to come, and the next run takes a cut from Bala. Chitra and Farah are not paid through payroll any more.
      for (const { id: employeeId } of [chitra, farah]) await prisma.hrPersonStatutory.create({ data: { companyId: owner.companyId, employeeId, notPaidFrom: firstOf(ofLast), notPaidReason: 'Partner', version: 1, changedById: owner.user.id, changedAt: new Date() } });
      await prisma.hrOwed.createMany({ data: [asha, bala, chitra, boss, elan].map(({ id }) => advanceOf(id)) });
      const ofHr = await lastPaid(elan.id);
      await lastPaid(boss.id, true);
      await lastPaid(devi.id);
      const { id: own } = await paidRun({ ownerOnly: true });
      const overpaid = (employeeId: string, runId: string) => prisma.hrOwed.create({ data: { companyId: owner.companyId, employeeId, kind: 'OVERPAID', month: firstOf(ofLast), runId, amount: 600, parts: [], madeAt: new Date() } });
      await overpaid(devi.id, own);
      await overpaid(farah.id, ofHr);
      await overpaid(bala.id, ofHr);
      const seen = async (token?: string) => { const { count, debts } = (await home(token)).openDebts!; return [count, debts.map(({ employee, kind, left, lastDay: last }) => [employee.name, kind, left, last])]; };
      const [ofBoss, ofChitra, ofDevi, ofElan, ofFarah] = [['Boss', 'ADVANCE', '4000.00', day(-1)], ['Chitra', 'ADVANCE', '4000.00', null], ['Devi', 'OVERPAID', '600.00', day(-1)], ['Elan', 'ADVANCE', '4000.00', day(-1)], ['Farah', 'OVERPAID', '600.00', null]];
      const forOthers = [3, [ofChitra, ofElan, ofFarah]];
      expect([await seen(hr.token), await seen(accountant.token)]).toEqual([forOthers, forOthers]);
      expect(await seen()).toEqual([5, [ofBoss, ofChitra, ofDevi, ofElan, ofFarah]]);
      expect((await home(hr.token)).lastPays).toMatchObject([{ name: 'Asha', payOpen: true }]);
      // The page Advances says the same of each of them.
      const onPage = await call<{ employee: { name: string }; noRun: boolean }[]>('get', '/payroll/advances', 200, undefined, hr.token);
      expect(onPage.map(({ employee, noRun }) => [employee.name, noRun])).toEqual([['Asha', false], ['Bala', false], ['Bala', false], ['Chitra', true], ['Elan', true], ['Farah', true]]);
      await prisma.hrOwedPayment.create({ data: { companyId: owner.companyId, owedId: (await prisma.hrOwed.findFirstOrThrow({ where: { employeeId: elan.id } })).id, how: 'CASH', amount: 4_000, paidOn: new Date(day()), key: randomUUID(), enteredById: owner.user.id, enteredAt: new Date() } });
      expect(await seen(hr.token)).toEqual([2, [ofChitra, ofFarah]]);
    });

    it('is who waits for a payslip of a paid run, and nothing of an own run or of hidden pay for others', async () => {
      if (!E2E_DB_ENABLED) return;
      const hr = await hrLogin();
      await newPayroll();
      const [asha, bala, boss] = [await known('Asha'), await known('Bala'), await known('Boss', { payHiddenAt: new Date() })];
      const [{ id: ofAll }, { id: own }, { id: approved }] = [await paidRun(), await paidRun({ ownerOnly: true }), await paidRun({ type: 'EXTRA', status: 'APPROVED' })];
      const [, forBala] = await payslips(ofAll, [asha.id, bala.id, boss.id]);
      await payslips(own, [boss.id]);
      await payslips(approved, [asha.id]);
      const version = { companyId: owner.companyId, employeeId: bala.id, runId: ofAll, payslipId: forBala.id, month: firstOf(month), ownerOnly: false, printed: {}, releasedById: owner.user.id, releasedAt: new Date() };
      const given = await prisma.payslipVersion.create({ data: { ...version, version: 1 } });
      const seen = async (token?: string) => (await home(token)).payslipsLeft!.map(({ id, month: of, type, left }) => [id, of, type, left.count, names(left)]);
      expect(await seen(hr.token)).toEqual([[ofAll, month, 'MONTHLY', 1, ['Asha']]]);
      expect(await seen()).toEqual([[ofAll, month, 'MONTHLY', 2, ['Asha', 'Boss']], [own, month, 'MONTHLY', 1, ['Boss']]]);
      // Taken back, it is to be given out again.
      await prisma.payslipVersion.update({ where: { id: given.id }, data: { takenBackAt: new Date(), takenBackById: owner.user.id } });
      expect(await seen(hr.token)).toEqual([[ofAll, month, 'MONTHLY', 2, ['Asha', 'Bala']]]);
      // A run in which everybody is hidden is not there for others.
      await prisma.employee.updateMany({ where: { id: { in: [asha.id, bala.id] } }, data: { payHiddenAt: new Date() } });
      expect(await seen(hr.token)).toEqual([]);
    });

    it('is not told to somebody without the right to see pay, nor before the new payroll', async () => {
      if (!E2E_DB_ENABLED) return;
      expect(await home()).toMatchObject({ lastPays: null, openDebts: null, payslipsLeft: null });
      await newPayroll();
      expect(await home()).toMatchObject({ openDebts: { count: 0, debts: [] }, payslipsLeft: [] });
      // The new payroll needs the HR role, and with that an Admin changes no staff and sees no pay: Home is not there for them.
      expect(await code(send('get', '/hr-home', undefined, (await login(RoleName.ADMIN)).token))).toBe('403 PEOPLE_READ_ONLY');
    });

    it('needs no queries of its own for each of 200 people', async () => {
      if (!E2E_DB_ENABLED) return;
      await newPayroll();
      const { id: runId } = await paidRun();
      const crowd = async (count: number) => {
        const people = Array.from({ length: count }, (_, n) => ({ id: randomUUID(), companyId: owner.companyId, employeeCode: `D-${randomUUID().slice(0, 8)}`, name: `Crowd ${n}`, exitDate: new Date(day(-1)), status: 'EXITED' as const }));
        await prisma.employee.createMany({ data: people });
        // No run has any pay of theirs.
        await prisma.hrPersonStatutory.createMany({ data: people.map(({ id: employeeId }) => ({ companyId: owner.companyId, employeeId, notPaidFrom: new Date('2025-01-01'), notPaidReason: 'Partner', version: 1, changedById: owner.user.id, changedAt: new Date() })) });
        await prisma.hrOwed.createMany({ data: people.map(({ id }) => advanceOf(id)) });
        await payslips(runId, people.map(({ id }) => id));
      };
      const fewest = async () => Math.min(await queries.of(() => home()), await queries.of(() => home()), await queries.of(() => home()));
      await crowd(3);
      const few = await fewest();
      await crowd(197);
      // As in the test of today: one or two more or fewer say nothing.
      expect((await fewest()) - few).toBeLessThanOrEqual(2);
      const { openDebts, payslipsLeft } = await home();
      expect([openDebts!.count, openDebts!.debts.length, payslipsLeft![0].left.count, payslipsLeft![0].left.people.length]).toEqual([200, 20, 200, 20]);
    });
  });

  it('has nobody whose pay is hidden in a number or a name, but for the Owner', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const name of ['hr-app-logins', 'hr-notice'] as const) await flag(name, true);
    const hr = await hrLogin();
    await known('Worker');
    const boss = await known('Director', { exitDate: new Date(day(3)) });
    await prisma.hrDocument.create({ data: { companyId: owner.companyId, employeeId: boss.id, key: randomUUID(), kind: 'CONTRACT', type: 'PDF', sizeBytes: 1, aadhaarCovered: false, addedAt: new Date(), endsOn: new Date(day(1)) } });
    const { id: noticeId } = await prisma.hrNotice.create({ data: { companyId: owner.companyId, version: 1, bankVersion: 1, text: 'x', bankText: 'x', contactName: 'x', contactReach: 'x', validFrom: new Date(day(-3)), publishedAt: new Date(Date.now() - 3 * DAY_MS), edit: 1, editedAt: new Date() } });
    await prisma.hrNoticeAnswer.create({ data: { companyId: owner.companyId, employeeId: boss.id, noticeId, reply: 'NOT_AGREED', way: 'APP', language: 'EN', key: randomUUID(), day: new Date(day(-1)), answeredAt: new Date() } });
    const everybody = { people: { working: 2, leaving: 1 }, phoneApp: { notInvited: 2 }, documents: { soon: 1 }, notice: { unread: 1, notAgreed: { count: 1 } }, notReady: { withoutAccount: { count: 2 }, withoutPay: { count: 2 } } };
    expect(await home(hr.token)).toMatchObject(everybody);

    await call('put', `/employees/${boss.id}/pay-hidden`, 200, { hidden: true });
    expect(await home()).toMatchObject(everybody);
    const seen = await home(hr.token);
    expect(seen).toMatchObject({ people: { working: 1, leaving: 0 }, phoneApp: { notInvited: 1 }, documents: { soon: 0 }, notice: { unread: 1, notAgreed: { count: 0 } }, notReady: { withoutAccount: { count: 1 }, withoutPay: { count: 1 } } });
    expect(JSON.stringify(seen)).not.toMatch(/Director/);
  });

  it('tells the Owner about the payroll runs: what waits, what is late and how the newest differs', async () => {
    if (!E2E_DB_ENABLED) return;
    const basic = await component('BASIC');
    await pay(await known('Asha'), basic, 18_000);
    const october = await openRun(10);
    expect((await home()).owner).toMatchObject({ needsYou: [], late: [], run: { month: '2026-10', status: 'DRAFT', people: null, net: null, before: null } });
    await sendForReview(october);
    const waiting = (await home()).owner!;
    expect(waiting).toMatchObject({ needsYou: [{ month: '2026-10', since: (await call('get', october, 200)).reviewedAt }], late: [], run: { status: 'REVIEW', people: 1, net: '18000.00', before: null }, since: { month: null } });

    await approve(october);
    const { approvedAt } = await call('get', october, 200);
    expect((await home()).owner).toMatchObject({ needsYou: [], late: [{ month: '2026-10', since: approvedAt }], since: { at: approvedAt, day: day(), month: '2026-10' } });
    await call('post', `${october}/pay`, 201, { expectedNetTotal: '18000.00', paymentReference: 'UTR-1', paymentDate: day() });
    await pay(await known('Bala'), basic, 12_000.5);
    await sendForReview(await openRun(11));
    expect((await home()).owner).toMatchObject({ needsYou: [{ month: '2026-11' }], late: [], since: { at: approvedAt, month: '2026-10' }, run: { month: '2026-11', people: 2, net: '30000.50', before: { month: '2026-10', people: 1, net: '12000.50' } } });
  });

  it('lists for the Owner what changed since the last approval, by name and without a number', async () => {
    if (!E2E_DB_ENABLED) return;
    const hr = await hrLogin();
    const [basic, hra] = [await component('BASIC'), await component('HRA')];
    const [asha, bala] = [await hire('Asha'), await hire('Bala', ACCOUNT)];
    await pay(asha, basic, 18_000);
    await call('patch', `/employees/${bala.id}`, 200, { status: 'EXITED', exitDate: '2026-10-31' });
    // Without an approval it is the last 30 days.
    expect((await home()).owner!.look).toMatchObject({ added: { count: 2 }, left: { count: 1 }, pay: { count: 1 }, bank: { count: 0 } });
    const october = await openRun(10);
    await sendForReview(october);
    await approve(october);
    const nothing = { count: 0, people: [] };
    expect((await home()).owner!.look).toEqual({ added: nothing, left: nothing, bank: nothing, pay: nothing, endedParts: { count: 0, parts: [] }, sameNumber: { count: 0, numbers: [] } });

    const [chitra, deepa, esha, farid] = [await hire('Chitra', { ...ACCOUNT, phone: `+91 ${asha.phone}` }), await known('Deepa'), await known('Esha'), await known('Farid', { status: 'EXITED' })];
    // Somebody who left long ago and is only now entered is new here, and has not left since.
    const gopal = await hire('Gopal', { status: 'EXITED', joiningDate: '2023-06-01', exitDate: '2024-03-31' });
    // An account from a day on, as the new payroll keeps it.
    await prisma.hrHistory.create({ data: { companyId: owner.companyId, actorId: hr.id, employeeId: bala.id, action: 'BANK_ACCOUNT_SET', changes: [{ field: 'bankAccountNumber', from: '••••2222', to: '••••4444' }, { field: 'from', from: null, to: day(9) }] } });
    await call('patch', `/employees/${asha.id}`, 200, ACCOUNT, hr.token);
    await call('patch', `/employees/${deepa.id}`, 200, { upiId: 'deepa@upi' });
    await call('patch', `/employees/${asha.id}`, 200, { bankIfsc: 'HDFC0000124' }, hr.token);
    await pay(deepa, basic, 73_911, hr.token);
    await call('patch', `/employees/${esha.id}`, 200, { basicSalary: 21_000 }, hr.token);
    await call('patch', `/employees/${esha.id}`, 200, { status: 'EXITED', exitDate: day(-1) }, hr.token);
    // Their record goes into the archive long after they left, and the job of somebody else changes.
    await call('patch', `/employees/${farid.id}`, 200, { isActive: false });
    await call('patch', `/employees/${bala.id}`, 200, { status: 'ACTIVE', exitDate: null });
    await call('patch', `/employees/${bala.id}`, 200, { designation: 'Driver' });
    // Ended, brought back and ended again is one component.
    for (const change of [{ isActive: false, lastDay: day(1) }, { isActive: true }, { isActive: false, lastDay: day() }]) await call('patch', `/payroll/components/${hra.id}`, 200, change);

    const named = ({ id, name }: Json) => ({ id, name });
    const seen = (await home()).owner!;
    expect(seen.look).toEqual({
      added: { count: 2, people: [named(gopal), named(chitra)] }, left: { count: 1, people: [named(esha)] },
      bank: { count: 3, people: [named(asha), named(deepa), named(bala)] }, pay: { count: 2, people: [named(esha), named(deepa)] },
      endedParts: { count: 1, parts: [{ part: 'HRA', lastDay: day() }] }, sameNumber: { count: 1, numbers: [{ count: 2, people: [named(asha), named(chitra)] }] },
    });
    // Neither an account, nor an amount, nor a mobile number, in any form.
    expect(JSON.stringify(seen, (key, value) => (/^(id|at|run)$/.test(key) ? undefined : value))).not.toMatch(/\d{5}|2222|upi|HDFC|73.?911|21.?000/);
    expect((await home(hr.token)).owner).toBeNull();
  });

  it('shows the Owner what HR changed in the setup, and never what an Owner did', async () => {
    if (!E2E_DB_ENABLED) return;
    await flag('hr-attendance', true);
    const [hr, second] = [await hrLogin(), await login(RoleName.OWNER)];
    const shift = (name: string, token: string) => call('post', '/shifts', 201, { name, starts: '09:00', ends: '18:00', restFrom: null, restTo: null, graceMinutes: 0 }, token);
    await shift('Morning', hr.token);
    for (const token of [owner.token, second.token]) await shift(`Of the Owner ${token === owner.token ? 1 : 2}`, token);
    await call('post', '/hr-settings/NEW_PHONE', 201, { value: 'ACCEPT', from: day(), reason: 'Everybody gets a new phone' }, hr.token);
    await call('post', '/hr-holidays', 201, { date: day(3), name: 'Founders day', kind: 'FESTIVAL', allShops: true, shopIds: [] }, hr.token);
    const expected = { count: 3, lines: [['HOLIDAY_ADDED', 'Founders day'], ['SETTING_SET', 'NEW_PHONE'], ['SHIFT_ADDED', 'Morning']].map(([action, thing]) => ({ id: expect.any(String), action, thing, by: 'Meera Nair', at: expect.any(String) })) };
    expect((await home()).owner!.hrChanged).toEqual(expected);
    // Also after either login has ended.
    for (const status of ['SUSPENDED', 'REMOVED'] as const) {
      for (const { id } of [hr, second]) await prisma.companyMembership.update({ where: { userId_companyId: { userId: id, companyId: owner.companyId } }, data: { status } });
      expect((await home()).owner!.hrChanged).toEqual(expected);
    }
    await prisma.companyMembership.delete({ where: { userId_companyId: { userId: hr.id, companyId: owner.companyId } } });
    expect((await home()).owner!.hrChanged).toEqual(expected);
  });

  it('says to the Owner when somebody has left and their paid login still opens', async () => {
    if (!E2E_DB_ENABLED) return;
    const [hr, paid] = [await hrLogin(), await login(RoleName.SALES)];
    const ravi = await known('Ravi', { status: 'EXITED', isActive: false, exitDate: new Date('2026-01-31'), userId: paid.id });
    expect((await home()).owner!.leaverLogins).toEqual({ text: 'Ravi has left, and their paid login is still open. The Owner or an Admin closes it on the Users page.', to: `/hr/employees/${ravi.id}` });
    expect(JSON.stringify(await home(hr.token))).not.toMatch(/Ravi/);
    await prisma.user.update({ where: { id: paid.id }, data: { isActive: false } });
    expect((await home()).owner!.leaverLogins).toBeNull();
  });

  describe('today', () => {
    /** Attendance at the main shop since yesterday, and a shift that has begun at whatever time this runs. */
    async function working() {
      await flag('hr-attendance', true);
      await call('put', `/hr-shops/${owner.shopId}`, 200, { latitude: null, longitude: null, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: day(-1) });
      const { id } = await call('post', '/shifts', 201, { name: 'Whole day', starts: '00:00', ends: '23:59', restFrom: null, restTo: null, graceMinutes: 0 });
      return id as string;
    }
    const usual = (people: Json[], shiftId: string, weeklyOffs: number[] = []) => call('post', '/roster/usual', 201, { employeeIds: people.map(({ id }) => id), shiftId, weeklyOffs, from: day() });
    const rows = (query = '', token?: string) => call<{ employeeId: string; shop: { id: string } | null; place: DayPlace | null; day: Json }[]>('get', `/attendance?date=${day()}${query}`, 200, undefined, token);
    const NUMBER = { IN: 'in', NOT_IN: 'notIn', STARTS_LATER: 'startsLater', OFF: 'off', NO_SHIFT: 'noShift', HR_MARKS: 'hrMarks' } as const;

    it('has everybody in one number, and says what the attendance page shows', async () => {
      if (!E2E_DB_ENABLED) return;
      const shiftId = await working();
      const { companyId } = owner;
      const other = await prisma.shop.create({ data: { companyId, shopNumber: `HO-${randomUUID().slice(0, 8)}`, shopName: 'A new shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ho-${randomUUID().slice(0, 8)}@e2e.local` } });
      const [asha, bala, chitra, deepa] = [await known('Asha'), await known('Bala'), await known('Chitra'), await known('Deepa')];
      await known('Esha', { shopId: null });
      await known('Farid', { shopId: other.id });
      await known('Gone', { status: 'EXITED', isActive: false });
      await prisma.hrHomeShop.createMany({ data: [asha, bala, chitra, deepa].map(({ id }) => ({ companyId, employeeId: id, shopId: owner.shopId })) });
      // Off tomorrow: from 20:00 on, a check-in would count for the shift that begins at midnight.
      await usual([asha, bala], shiftId, [new Date(day(1)).getUTCDay()]);
      await usual([chitra], shiftId, [new Date(day()).getUTCDay()]);
      const justNow = new Date(Date.now() - 1000);
      await prisma.hrPunch.create({ data: { companyId, employeeId: asha.id, key: randomUUID(), kind: 'IN', secondsAgo: 0, timeSure: true, phoneTime: justNow.toISOString(), deviceId: 'one', time: justNow, receivedAt: justNow, refused: false, marks: [], place: 'AT_SHOP', shopId: owner.shopId, distance: 0, photo: 'NONE' } });

      // The shift begins at midnight, and its first minute is not late.
      const late = justNow.getTime() >= Date.parse(`${day()}T00:01:00+05:30`) ? 1 : 0;
      const [all, shown] = [await today(), await rows()];
      expect(shown).toHaveLength(6);
      const countOf = (list: typeof shown, place: DayPlace) => list.filter((row) => row.place === place).length;
      for (const [place, number] of Object.entries(NUMBER)) expect([place, all.counts[number]]).toEqual([place, countOf(shown, place as DayPlace)]);
      expect(all).toMatchObject({ date: day(), counts: { in: 1, late, onLeave: null, notIn: 1, off: 1, noShift: 2 }, notStarted: 1 });
      expect(all.shops.map(({ shop, in: isIn, notIn, off, noShift }) => [shop?.id ?? null, isIn, notIn, off, noShift])).toEqual([[owner.shopId, 1, 1, 1, 1], [null, 0, 0, 0, 1]]);

      expect((await today(`?shopId=${owner.shopId}`)).counts).toMatchObject({ in: 1, notIn: 1, off: 1, noShift: 1 });
      expect(await today('?shopId=none')).toMatchObject({ counts: { in: 0, noShift: 1 }, notStarted: 0, shops: [{ shop: null }] });
      expect(await today(`?shopId=${other.id}`)).toMatchObject({ counts: { in: 0, noShift: 0 }, notStarted: 1, shops: [] });
    });

    it('is quick for 200 people, and needs no queries of its own for each of them', async () => {
      if (!E2E_DB_ENABLED) return;
      for (const name of ['hr-app-logins', 'hr-notice'] as const) await flag(name, true);
      const shiftId = await working();
      const { companyId } = owner;
      const crowd = async (count: number) => {
        const people = Array.from({ length: count }, (_, n) => ({ id: randomUUID(), companyId, employeeCode: `C-${randomUUID().slice(0, 8)}`, name: `Crowd ${String(n).padStart(3, '0')}`, shopId: owner.shopId, phone: '9876500001' }));
        await prisma.employee.createMany({ data: people });
        await prisma.hrHomeShop.createMany({ data: people.map(({ id }) => ({ companyId, employeeId: id, shopId: owner.shopId })) });
        await prisma.hrUsualShift.createMany({ data: people.map(({ id }) => ({ companyId, employeeId: id, shiftId, weeklyOffs: [], validFrom: new Date(day(-1)) })) });
        await prisma.hrHistory.createMany({ data: people.flatMap(({ id }) => ['EMPLOYEE_ADDED', 'PAY_SET'].map((action) => ({ companyId, actorId: owner.user.id, employeeId: id, action, changes: [] }))) });
      };
      // Some answers are remembered for a few seconds. When one runs out in between, only one of the three asks for it again.
      const fewest = async (ask: () => Promise<unknown>) => Math.min(await queries.of(ask), await queries.of(ask), await queries.of(ask));
      const both = async () => [await fewest(() => home()), await fewest(() => today())];
      await crowd(2);
      const few = await both();
      expect(few.every((count) => count > 5)).toBe(true);
      await crowd(198);
      // Answers that are remembered for a while have to be asked for again, on a slow machine several at once, so a few more or fewer say nothing. A query for each person would be 198 more.
      const more = (await both()).map((count, n) => count - few[n]);
      expect(Math.max(...more)).toBeLessThanOrEqual(12);
      const many = await home();
      expect(many).toMatchObject({ people: { working: 200 }, owner: { look: { added: { count: 200 }, pay: { count: 200 }, sameNumber: { count: 1, numbers: [{ count: 200 }] } } } });
      expect([many.owner!.look.added, many.owner!.look.pay, many.owner!.look.sameNumber.numbers[0], many.notReady!.withoutPay].map(({ people }) => people.length)).toEqual([20, 20, 20, 20]);
      const started = performance.now();
      expect((await today()).counts.notIn).toBe(200);
      expect(performance.now() - started).toBeLessThan(1000);
    });

    it('has nothing of another company, also when asked for its shop', async () => {
      if (!E2E_DB_ENABLED) return;
      await working();
      await known('Asha');
      const theirs = owner;
      owner = await seedWorkflowMasterData(app);
      await openHr(prisma, owner.user.id);
      await flag('hr-people', true);
      await flag('hr-attendance', true);
      expect(await home()).toMatchObject({ people: { working: 0 }, owner: { look: { added: { count: 0 } } } });
      expect(await today()).toMatchObject({ notStarted: 0, shops: [] });
      expect(await today(`?shopId=${theirs.shopId}`)).toMatchObject({ counts: { in: 0, notIn: 0, noShift: 0 }, notStarted: 0, shops: [] });
    });
  });
});
