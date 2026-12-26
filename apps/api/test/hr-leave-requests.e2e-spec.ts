import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveListsService } from '../src/modules/hr-leave/leave-lists.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { recountLeave } from '../src/modules/hr-leave/leave-recount';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { HrHolidaysService } from '../src/modules/hr-setup/hr-holidays.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Leave that HR records, on a real database: what is stored, and that every change of a day counts it again. How it is counted: the specs in modules/hr-leave. */
(process.env.DATABASE_URL ? describe : describe.skip)('Recording leave (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let requests: LeaveRequestsService;
  let lists: LeaveListsService;
  let types: LeaveTypesService;
  let balances: LeaveBalancesService;
  let opening: LeaveOpeningService;
  let roster: RosterService;
  let holidays: HrHolidaysService;
  let jobs: HrJobService;
  let employees: EmployeesService;
  let attendance: AttendanceService;
  let changes: AttendanceChangesService;
  let history: HrHistoryService;
  let ownerRole: string;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; owner: RequestUser; hr: RequestUser; shop: string; shift: string };

  /** With a shift from 10 to 19, and attendance and leave from December 2026 on. */
  async function company(): Promise<Company> {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `LR${tag}${n}`, companyName: `Leave ${tag} ${n}`, ...plan } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `LR-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `lr-${tag.toLowerCase()}-${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { shopId: shop, companyId, attendanceFrom: parseDay('2026-01-01') } as never });
    const login = async (name: string) => (await prisma.user.create({ data: { name, email: `lr-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: ownerRole, shopId: shop } })).id;
    const signedIn = (id: string, more: Partial<RequestUser>) => ({ id, email: 'x@e2e.local', shopId: null, companyId, tenantShopIds: [shop], permissions: ['employee:read', 'employee:write'], ...more }) as RequestUser;
    const { id: shift } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const of = { companyId, shop, shift, owner: signedIn(await login('The Owner'), { role: RoleName.OWNER }), hr: signedIn(await login('Meena of HR'), { role: RoleName.ADMIN, isHr: true }) };
    await setting(of, 'LEAVE_FROM', '2026-11-01');
    return of;
  }
  const setting = (of: Company, key: string, value: Prisma.InputJsonValue) => as(of, () => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: parseDay('2026-01-01'), reason: 'Test', setById: of.owner.id } }));
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: { companyId: string }, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10:00 in India. Only the clock: the database driver needs its timers. */
  const on = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T04:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  type Refused = { code?: string; message: string; details?: Record<string, unknown> };
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as Refused;
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });

  /** Somebody with the shift on every day but Sunday, and so many days of casual leave left in 2026. */
  async function hire(of: Company, name: string, left = 4.5, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}): Promise<string> {
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name, shopId: of.shop, joiningDate: parseDay('2020-01-01'), ...more } });
    await as(of, () => roster.giveUsual(of.owner, { employeeIds: [id], shiftId: of.shift, weeklyOffs: [0], from: '2026-12-01', reason: 'Start' } as never));
    const casual = await typeOf(of, 'CASUAL');
    await as(of, () => opening.set(of.owner, id, { days: [{ typeId: casual, days: left, was: null }] } as never));
    return id;
  }
  const typeOf = async (of: Company, kind: string) => (await as(of, () => types.list(of.owner))).find((type) => type.kind === kind && !type.archived)!.id;
  type Asked = { kind?: string; from: string; to?: string; part?: string; preview?: boolean; key?: string; reason?: string; user?: RequestUser };
  const record = async (of: Company, employeeIds: string[], { kind = 'CASUAL', from, to = from, part = 'WHOLE', user = of.owner, ...more }: Asked) => {
    const typeId = await typeOf(of, kind);
    return as(of, () => requests.record(user, { key: randomUUID(), typeId, employeeIds, from, to, part, reason: 'Family', ...more } as never));
  };
  const recorded = async (of: Company, id: string, asked: Asked) => {
    const { results: [line] } = await record(of, [id], asked);
    expect(line.problem).toBeNull();
    return line.requestId!;
  };
  const one = (of: Company, id: string, user = of.owner) => as(of, () => lists.one(user, id));
  /** "24 24 26 26 …": the days of the halves that are paid, and behind "unpaid" the others. */
  const days = async (of: Company, id: string) => {
    const { halves } = await one(of, id);
    const said = (paid: boolean) => halves.filter((half) => half.paid === paid).map(({ date, half }) => `${date.slice(5)}${half === 'FIRST' ? 'a' : 'b'}`).join(' ');
    return { paid: said(true), unpaid: said(false) };
  };
  const left = async (of: Company, id: string) => (await as(of, () => balances.ofPerson(of.owner, id))).balances.find(({ kind }) => kind === 'CASUAL')!.left;
  const dayOf = async (of: Company, id: string, date: string) => (await as(of, () => attendance.ofPerson(of.owner, id, date))).day;
  const historyOf = async (of: Company) => (await as(of, () => history.list(of.owner, { kind: 'leave' }))).data.reverse().filter(({ action }) => /RECORDED|CHANGED|CANCELLED|AGAIN/.test(action)).map(({ action, changes }) => [action, ...changes.map(({ field, from, to }) => `${field}: ${from} > ${to}`)]);
  const holiday = (of: Company, date: string, reason?: string) => as(of, () => holidays.add(of.owner, { date, name: 'Festival', kind: 'FESTIVAL', allShops: true, shopIds: [], reason } as never));
  /** Every line of leave fits the paid halves, and nothing is below zero. */
  async function assertLedger(of: Company, id: string) {
    const [lines, halves] = await Promise.all([prisma.hrLeaveLine.findMany({ where: { employeeId: id, kind: { in: ['TAKEN', 'RETURNED'] } } }), prisma.hrLeaveDay.findMany({ where: { employeeId: id, paid: true, type: { kind: { notIn: ['UNPAID', 'MATERNITY'] } } } })]);
    const sum = new Map<string, number>();
    for (const { day, days: number } of lines) sum.set(formatDay(day), (sum.get(formatDay(day)) ?? 0) + Number(number));
    for (const { date } of halves) sum.set(formatDay(date), (sum.get(formatDay(date)) ?? 0) + 0.5);
    expect([...sum].filter(([, number]) => number !== 0)).toEqual([]);
    expect(await left(of, id)).toBeGreaterThanOrEqual(0);
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    ownerRole = (await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } })).id;
    const audit = new AuditService(prisma);
    const office = new HrOffice({ isEnabled: async (_: string, feature: string) => feature !== 'hr-office' } as never);
    requests = new LeaveRequestsService(prisma, audit);
    lists = new LeaveListsService(prisma);
    types = new LeaveTypesService(prisma, audit);
    balances = new LeaveBalancesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, balances);
    roster = new RosterService(prisma, audit, office);
    holidays = new HrHolidaysService(prisma, audit);
    jobs = new HrJobService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    attendance = new AttendanceService(prisma, audit, office);
    changes = new AttendanceChangesService(prisma, audit, office);
    history = new HrHistoryService(prisma, office);
  });
  beforeEach(() => { on('2026-12-24'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('recording', () => {
    it('pays from the balance until nothing is left, and shows it in the day, the ledger and the history', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      await holiday(of, '2026-12-25');
      const asked = { from: '2026-12-24', to: '2026-12-31' };
      const preview = await record(of, [asha], { ...asked, preview: true });
      const count = { days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, nextYear: null, notCounted: [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Festival' }, { date: '2026-12-27', why: 'OFF', name: null }] };
      expect(preview).toEqual({ done: 1, results: [{ employeeId: asha, name: 'Asha', ok: true, code: null, problem: null, details: null, requestId: null, count, decides: null }] });
      expect(await prisma.hrRequest.count({ where: { employeeId: asha } })).toBe(0);

      const { results: [line] } = await record(of, [asha], asked);
      expect(line.count).toEqual(count);
      expect(await days(of, line.requestId!)).toEqual({ paid: '12-24a 12-24b 12-26a 12-26b 12-28a 12-28b 12-29a 12-29b 12-30a', unpaid: '12-30b 12-31a 12-31b' });
      expect(await left(of, asha)).toBe(0);
      await assertLedger(of, asha);
      expect(await dayOf(of, asha, '2026-12-24')).toMatchObject({ state: 'DONE', first: 'LEAVE', second: 'LEAVE', waitingForHr: false });
      expect(await dayOf(of, asha, '2026-12-30')).toMatchObject({ state: 'COMING', leave: { first: { paid: true }, second: { paid: false } } });
      expect(await dayOf(of, asha, '2026-12-25')).toMatchObject({ kind: 'HOLIDAY', leave: null });
      expect(await historyOf(of)).toEqual([['LEAVE_RECORDED', 'leaveType: null > Casual leave', 'firstDay: null > 2026-12-24', 'lastDay: null > 2026-12-31', 'leaveDays: null > 6', 'unpaidDays: null > 1.5']]);
      expect(await one(of, line.requestId!)).toMatchObject({ days: 6, unpaidDays: 1.5, left: 0, version: 1, canChange: true, status: 'APPROVED', by: 'The Owner', steps: [{ kind: 'RECORDED', by: 'The Owner', comment: 'Family', before: null }] });
    });

    it('answers for each person, and one who cannot get it does not stop the others', async () => {
      const of = await company();
      const [asha, bala, chitra] = [await hire(of, 'Asha'), await hire(of, 'Bala'), await hire(of, 'Chitra', 4, { exitDate: parseDay('2026-12-28') })];
      await recorded(of, bala, { from: '2026-12-29' });
      const { done, results } = await record(of, [chitra, asha, bala, randomUUID()], { from: '2026-12-28', to: '2026-12-30' });
      expect(done).toBe(1);
      expect(results.map(({ ok, code, problem, details }) => [ok, code, problem, details?.date])).toEqual([
        [false, 'NOT_WORKING_THEN', 'They do not work here on 29 December 2026.', undefined], [true, null, null, undefined],
        [false, 'OVERLAPS', 'They have leave on 29 December 2026 already.', '2026-12-29'], [false, 'NOT_FOUND', 'This person was not found. Load the page again.', undefined],
      ]);
    });

    it('the same key once, also when it is pressed twice at the same moment', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const asked = { from: '2026-12-28', key: randomUUID() };
      const [first, second] = await Promise.all([record(of, [asha], asked), record(of, [asha], asked)]);
      expect(second.results).toEqual(first.results);
      expect(await prisma.hrRequest.count({ where: { employeeId: asha } })).toBe(1);
      expect((await record(of, [asha], { ...asked, to: '2026-12-29' })).results[0].code).toBe('KEY_USED');
    });

    it('two leaves that overlap at the same moment: one of them wins', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const both = await Promise.all([record(of, [asha], { from: '2026-12-28', to: '2026-12-29' }), record(of, [asha], { from: '2026-12-29', to: '2026-12-30' })]);
      expect(both.map(({ results: [{ code }] }) => code).sort()).toEqual(['OVERLAPS', null]);
      await assertLedger(of, asha);
    });

    it('half a day, and nothing where all days are free', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28', part: 'SECOND' });
      expect(await days(of, id)).toEqual({ paid: '12-28b', unpaid: '' });
      expect(await left(of, asha)).toBe(4);
      expect((await record(of, [asha], { from: '2026-12-27' })).results[0].code).toBe('NOTHING_TO_COUNT');
      expect(await refusal(record(of, [asha], { from: '2026-12-28', to: '2026-12-29', part: 'FIRST' }))).toBe('400 part');
    });

    it('refuses days that are closed or too far, and more than 190 of them', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      expect(await refusal(record(of, [asha], { from: '2026-10-31' }))).toBe('400 from');
      expect(await refusal(record(of, [asha], { from: '2027-12-20', to: '2027-12-25' }))).toBe('400 to');
      expect(await refusal(record(of, [asha], { from: '2027-01-04', to: '2027-07-13' }))).toBe('400 to');
      expect(await refusal(record(of, [asha], { from: '2027-01-05', to: '2027-01-04' }))).toBe('400 to');
    });

    it('refuses what the balance does not cover, when the company wants that, but never leave without pay', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', 1);
      await setting(of, 'NOT_ENOUGH_LEAVE', 'REFUSE');
      const { results: [line] } = await record(of, [asha], { from: '2026-12-28', to: '2026-12-29' });
      expect([line.code, line.problem]).toEqual(['NOT_ENOUGH_LEAVE', 'Only 1 of these 2 days can be paid. Choose fewer days, or leave without pay.']);
      expect(await days(of, await recorded(of, asha, { kind: 'UNPAID', from: '2026-12-28', to: '2026-12-29' }))).toEqual({ paid: '', unpaid: '12-28a 12-28b 12-29a 12-29b' });
    });

    it('HR plans their own leave from tomorrow on', async () => {
      const of = await company();
      const meena = await hire(of, 'Meena', 4.5, { userId: of.hr.id });
      expect((await record(of, [meena], { from: '2026-12-24', user: of.hr })).results[0].code).toBe('OWN_RECORD');
      const id = (await record(of, [meena], { from: '2026-12-26', user: of.hr })).results[0].requestId!;
      expect((await one(of, id, of.hr)).canChange).toBe(true);
      on('2026-12-26');
      expect((await one(of, id, of.hr)).canChange).toBe(false);
      expect(await refusal(as(of, () => requests.cancel(of.hr, id, { version: 1, reason: 'Came' })))).toBe('403 OWN_RECORD');
      expect(await refusal(as(of, () => requests.cancel(of.owner, id, { version: 1, reason: 'Came' })))).toBe('done');
    });
  });

  describe('changing', () => {
    it('new dates, single days out, and cancelling give back what was paid', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-31' });
      expect(await left(of, asha)).toBe(0.5);
      const change = (more: object) => as(of, () => requests.change(of.owner, id, { version: 1, from: '2026-12-29', to: '2026-12-31', part: 'WHOLE', reason: 'Starts later', ...more } as never));
      expect(await change({ preview: true })).toMatchObject({ days: 3, unpaidDays: 0, balance: { now: 4.5, after: 1.5 } });
      expect(await left(of, asha)).toBe(0.5);
      await change({});
      expect(await days(of, id)).toEqual({ paid: '12-29a 12-29b 12-30a 12-30b 12-31a 12-31b', unpaid: '' });
      expect(await refusal(change({}))).toBe('409 CHANGED_MEANWHILE');

      const out = (version: number, dates: string[]) => as(of, () => requests.takeOut(of.owner, id, { version, dates, reason: 'They came' }));
      expect(await refusal(out(2, ['2026-12-28']))).toBe('400 dates');
      await out(2, ['2026-12-30']);
      expect([await days(of, id), await left(of, asha)]).toEqual([{ paid: '12-29a 12-29b 12-31a 12-31b', unpaid: '' }, 2.5]);
      expect((await one(of, id)).takenOut).toEqual(['2026-12-30']);

      await as(of, () => requests.cancel(of.owner, id, { version: 3, reason: 'Not needed' }));
      expect([await left(of, asha), (await one(of, id)).status]).toEqual([4.5, 'CANCELLED']);
      expect(await refusal(as(of, () => requests.cancel(of.owner, id, { version: 4, reason: 'Again' })))).toBe('409 ALREADY_CANCELLED');
      await assertLedger(of, asha);
      expect((await one(of, id)).steps.map(({ kind, before }) => [kind, before?.from ?? null, before?.days ?? null])).toEqual([['RECORDED', null, null], ['CHANGED', '2026-12-28', 4], ['CHANGED', '2026-12-29', 3], ['CANCELLED_BY', '2026-12-29', 2]]);
    });

    it('the last day taken out cancels the leave', async () => {
      const of = await company();
      const id = await recorded(of, await hire(of, 'Asha'), { from: '2026-12-28' });
      await as(of, () => requests.takeOut(of.owner, id, { version: 1, dates: ['2026-12-28'], reason: 'They came' }));
      expect((await one(of, id)).status).toBe('CANCELLED');
    });

    it('leave from closed days can still be made shorter, and not cancelled', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', 30);
      on('2026-11-30');
      const id = await recorded(of, asha, { from: '2026-11-30', to: '2027-01-15' });
      on('2027-01-05');
      expect(await refusal(as(of, () => requests.cancel(of.owner, id, { version: 1, reason: 'Back' })))).toBe('409 HAS_CLOSED_DAYS');
      await as(of, () => requests.change(of.owner, id, { version: 1, from: '2026-11-30', to: '2027-01-04', part: 'WHOLE', reason: 'Back' } as never));
      expect((await one(of, id)).halves.at(-1)).toMatchObject({ date: '2027-01-04' });
      await assertLedger(of, asha);
    });
  });

  describe('counting again', () => {
    it('a holiday gives the day back and pays an unpaid one, and once it goes the day is taken again', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', 1);
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-29' });
      expect(await days(of, id)).toEqual({ paid: '12-28a 12-28b', unpaid: '12-29a 12-29b' });
      const { id: added } = await holiday(of, '2026-12-28');
      expect(await days(of, id)).toEqual({ paid: '12-29a 12-29b', unpaid: '' });
      expect(await one(of, id)).toMatchObject({ version: 2, steps: [{ kind: 'RECORDED' }, { kind: 'RECOUNTED', by: null, before: { days: 2, unpaidDays: 1 } }] });
      expect((await historyOf(of)).at(-1)).toEqual(['LEAVE_COUNTED_AGAIN', 'leaveType: null > Casual leave', 'firstDay: null > 2026-12-28', 'lastDay: null > 2026-12-29', 'leaveDays: 2 > 1', 'unpaidDays: 1 > 0']);
      await as(of, () => holidays.remove(of.owner, added));
      // Paid stays paid: the day that comes back has nothing left.
      expect(await days(of, id)).toEqual({ paid: '12-29a 12-29b', unpaid: '12-28a 12-28b' });
      await assertLedger(of, asha);
    });

    it('never touches days that can no longer change, or the leave of somebody whose last day nobody knows', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-29' });
      const old = await recorded(of, asha, { from: '2026-12-03' });
      const status = (data: Prisma.EmployeeUncheckedUpdateInput) => prisma.employee.update({ where: { id: asha }, data });
      const again = () => prisma.$transaction((tx) => recountLeave(tx, { companyId: of.companyId, employeeIds: [asha], days: 'ALL', by: of.owner.id }));
      await status({ status: 'EXITED' });
      await as(of, again);
      expect([await days(of, id), await days(of, old)]).toEqual([{ paid: '12-28a 12-28b 12-29a 12-29b', unpaid: '' }, { paid: '12-03a 12-03b', unpaid: '' }]);
      // Back on the same record in February: December is closed, and those days were taken.
      on('2027-02-10');
      await status({ status: 'ACTIVE', joiningDate: parseDay('2027-02-01') });
      await as(of, again);
      expect(await days(of, old)).toEqual({ paid: '12-03a 12-03b', unpaid: '' });
      await assertLedger(of, asha);
    });

    it('keeps the days that leave ahead rests on, when the rules or the joining day would give fewer', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha', 0), await hire(of, 'Bala', 0)];
      const typeId = await typeOf(of, 'CASUAL');
      const ruled = (daysAYear: number, credit = 'YEARLY') => as(of, () => types.setRules(of.owner, typeId, { credit, days: daysAYear, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false, validFrom: '2027-01-01' } as never));
      await ruled(20);
      const id = await recorded(of, asha, { from: '2027-01-04', to: '2027-01-20' });
      // By the month January would not have them, and the year must not come twice.
      expect(await refusal(ruled(20, 'MONTHLY'))).toBe('409 LEAVE_RESTS_ON_IT');
      await ruled(12);
      expect((await days(of, id)).unpaid).toBe('');
      const linesOf = async (employeeId: string) => (await prisma.hrLeaveLine.findMany({ where: { employeeId, typeId, kind: 'CREDIT' } })).map(({ key, days: number }) => [key, Number(number)]);
      // 15 days are taken: hers are written down with the 20 of before, and nobody else's are.
      expect([await linesOf(asha), await linesOf(bala)]).toEqual([[['YEAR:2027', 20]], []]);
      on('2027-01-25');
      expect([await left(of, asha), await left(of, bala)]).toEqual([5, 12]);
    });

    it('keeps them too when another joining day would give them later', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', 0, { joiningDate: parseDay('2026-01-01') });
      const earned = await typeOf(of, 'EARNED');
      const id = await recorded(of, asha, { kind: 'EARNED', from: '2027-01-04', to: '2027-01-08' });
      expect((await days(of, id)).unpaid).toBe('');
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2026-03-01', reason: 'Typed wrong' } as never));
      expect(await prisma.hrLeaveLine.findMany({ where: { employeeId: asha, typeId: earned, kind: 'CREDIT' }, select: { key: true, days: true } })).toMatchObject([{ key: 'YEAR:2027' }]);
    });

    it('HR pays for nothing in their own past by a change of their own', async () => {
      const of = await company();
      const meena = await hire(of, 'Meena', 1, { userId: of.hr.id });
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.ADMIN } });
      await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, userId: of.hr.id }, data: { roleId, isHr: true } });
      const ahead = await recorded(of, meena, { from: '2026-12-30' });
      const past = await recorded(of, meena, { from: '2026-12-10' });
      await as(of, () => requests.cancel(of.hr, ahead, { reason: 'Not needed' } as never));
      const still = { paid: '', unpaid: '12-10a 12-10b' };
      expect(await days(of, past)).toEqual(still);
      // Nor by new leave of their own, and the server does not do it for them later.
      expect((await record(of, [meena], { from: '2026-12-30', kind: 'UNPAID', user: of.hr })).done).toBe(1);
      expect(await days(of, past)).toEqual(still);
      await prisma.$transaction((tx) => recountLeave(tx, { companyId: of.companyId, employeeIds: [meena], days: 'ALL', by: async () => of.owner.id }));
      expect(await days(of, past)).toEqual(still);
      // The Owner does, by whatever they change about it.
      await prisma.$transaction((tx) => recountLeave(tx, { companyId: of.companyId, employeeIds: [meena], days: 'ALL', by: of.owner.id }));
      expect(await days(of, past)).toEqual({ paid: '12-10a 12-10b', unpaid: '' });
    });

    it('a day off in the roster, and another usual shift', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-30' });
      const change = (more: object) => as(of, () => roster.changeDays(of.owner, { employeeIds: [asha], from: '2026-12-29', to: '2026-12-29', ...more } as never));
      await change({ change: 'OFF' });
      expect((await days(of, id)).paid).toBe('12-28a 12-28b 12-30a 12-30b');
      await change({ change: 'USUAL' });
      expect((await days(of, id)).paid).toBe('12-28a 12-28b 12-29a 12-29b 12-30a 12-30b');
      await as(of, () => roster.giveUsual(of.owner, { employeeIds: [asha], shiftId: of.shift, weeklyOffs: [3], from: '2026-12-28' } as never));
      expect((await days(of, id)).paid).toBe('12-28a 12-28b 12-29a 12-29b');
      await assertLedger(of, asha);
    });

    it('a last day, and the last day taken back', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-30' });
      const version = async () => (await prisma.employee.findUniqueOrThrow({ where: { id: asha } })).jobVersion;
      await as(of, async () => jobs.setLastDay(of.owner, asha, { day: '2026-12-28', kind: 'RESIGNED', reason: 'Moves away', version: await version() } as never));
      expect((await days(of, id)).paid).toBe('12-28a 12-28b');
      await as(of, async () => jobs.takeBackLastDay(of.owner, asha, { reason: 'Stays', version: await version() } as never));
      expect((await days(of, id)).paid).toBe('12-28a 12-28b 12-29a 12-29b 12-30a 12-30b');
      await assertLedger(of, asha);
    });

    it('days given by hand pay for unpaid halves', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', 0);
      const id = await recorded(of, asha, { from: '2026-12-28' });
      const typeId = await typeOf(of, 'CASUAL');
      await as(of, () => balances.addDays(of.owner, asha, { key: randomUUID(), typeId, days: 0.5, day: '2026-12-24', reason: 'Agreed' } as never));
      expect(await days(of, id)).toEqual({ paid: '12-28a', unpaid: '12-28b' });
    });

    it('is right whoever comes first: leave and a holiday, a shift, a last day at the same moment', async () => {
      const of = await company();
      const people = await Promise.all(['Asha', 'Bala', 'Chitra'].map((name) => hire(of, name)));
      await Promise.all([
        record(of, people, { from: '2026-12-28', to: '2026-12-30' }), holiday(of, '2026-12-28'),
        as(of, () => roster.changeDays(of.owner, { employeeIds: people, from: '2026-12-29', to: '2026-12-29', change: 'OFF' } as never)),
      ]);
      for (const id of people) {
        const halves = await prisma.hrLeaveDay.findMany({ where: { employeeId: id }, orderBy: [{ date: 'asc' }, { half: 'asc' }] });
        expect(halves.map(({ date }) => formatDay(date))).toEqual(['2026-12-30', '2026-12-30']);
        await assertLedger(of, id);
      }
    });
  });

  describe('beside the rest of HR', () => {
    it('who came on a day of leave: HR keeps the day or takes the leave back, and a result is only for the other half', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      on('2026-12-23');
      const id = await recorded(of, asha, { from: '2026-12-22', part: 'SECOND' });
      const correct = (change: object) => as(of, () => changes.correct(of.owner, { days: [{ employeeId: asha, date: '2026-12-22' }], change, reason: 'Seen', preview: false } as never));
      expect((await correct({ kind: 'RESULT', first: 'PRESENT', second: 'PRESENT' })).results[0].problem).toBe('This is leave. Take the leave back first.');
      expect((await correct({ kind: 'RESULT', first: 'PRESENT' })).results[0].problem).toBeNull();
      expect(await dayOf(of, asha, '2026-12-22')).toMatchObject({ first: 'PRESENT', second: 'LEAVE', waitingForHr: false });
      await correct({ kind: 'TIMES', checkIn: '10:00', checkOut: '19:00' });
      expect(await dayOf(of, asha, '2026-12-22')).toMatchObject({ first: 'PRESENT', second: 'LEAVE', waitingForHr: true, cameOnLeave: true });
      const { seen } = await as(of, () => attendance.ofPerson(of.owner, asha, '2026-12-22'));
      await as(of, () => changes.keepDay(of.owner, { employeeId: asha, date: '2026-12-22' }, { reason: 'Agreed', seen }));
      expect(await dayOf(of, asha, '2026-12-22')).toMatchObject({ waitingForHr: false, kept: { reason: 'Agreed' } });
      await as(of, () => requests.takeOut(of.owner, id, { version: 1, dates: ['2026-12-22'], reason: 'They came' }));
      expect(await dayOf(of, asha, '2026-12-22')).toMatchObject({ leave: null, cameOnLeave: false, waitingForHr: true });
    });

    it('a type with leave ahead stays out of the archive, and the settings of leave close', async () => {
      const of = await company();
      const { id: marriage, version } = await as(of, () => types.add(of.owner, { key: randomUUID(), kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', credit: 'NONE', days: 0, afterMonths: 0, joining: 'ALL', carryOver: null, halfDays: true, forWhom: [], onlyHr: false, validFrom: '2026-12-01' } as never));
      const asha = await hire(of, 'Asha');
      await as(of, () => requests.record(of.owner, { key: randomUUID(), typeId: marriage, employeeIds: [asha], from: '2026-12-28', to: '2026-12-28', part: 'WHOLE', reason: 'Wedding' } as never));
      expect(await refusal(as(of, () => types.update(of.owner, marriage, { archived: true, version } as never)))).toBe('409 TYPE_IN_USE archived');
      on('2026-12-29');
      expect(await refusal(as(of, () => types.update(of.owner, marriage, { archived: true, version } as never)))).toBe('done');
    });

    it('the calendar, the list and who is away, without the type', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala')];
      await holiday(of, '2026-12-25');
      const id = await recorded(of, asha, { from: '2026-12-28', to: '2026-12-29' });
      await recorded(of, bala, { from: '2026-12-28', part: 'FIRST' });
      const { data } = await as(of, () => lists.calendar(of.owner, { month: '2026-12' }));
      expect(data.people.map(({ name, off, holidays: free, leave }) => [name, off, free, leave.length])).toEqual([['Asha', ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'], [{ date: '2026-12-25', name: 'Festival' }], 4], ['Bala', ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'], [{ date: '2026-12-25', name: 'Festival' }], 1]]);
      const away = async (date: string) => (await as(of, () => lists.away(of.owner, { date }))).people.map(({ name, why, part }) => [name, why, part]);
      expect(await away('2026-12-28')).toEqual([['Asha', 'LEAVE', 'WHOLE'], ['Bala', 'LEAVE', 'FIRST']]);
      expect(await away('2026-12-25')).toEqual([['Asha', 'HOLIDAY', 'WHOLE'], ['Bala', 'HOLIDAY', 'WHOLE']]);
      expect(await away('2026-12-27')).toEqual([['Asha', 'OFF', 'WHOLE'], ['Bala', 'OFF', 'WHOLE']]);
      expect(JSON.stringify(await as(of, () => lists.away(of.owner, { date: '2026-12-28' })))).not.toContain('Casual');
      expect((await one(of, id)).away).toEqual([{ employeeId: bala, name: 'Bala', dates: ['2026-12-28'] }]);
      const page = (query: object) => as(of, () => lists.list(of.owner, query));
      const first = await page({ take: 1 });
      expect([first.data.map(({ name }) => name), first.meta.hasMore]).toEqual([['Bala'], true]);
      expect((await page({ take: 1, cursor: first.meta.nextCursor })).data.map(({ name }) => name)).toEqual(['Asha']);
      expect((await page({ search: 'ash' })).data.map(({ name, days: number }) => [name, number])).toEqual([['Asha', 2]]);
      expect((await page({ from: '2026-12-29' })).data).toHaveLength(1);
      expect((await page({ status: 'CANCELLED' })).data).toEqual([]);
    });

    it('another company sees and changes nothing', async () => {
      const [of, other] = [await company(), await company()];
      const asha = await hire(of, 'Asha');
      const id = await recorded(of, asha, { from: '2026-12-28' });
      expect(await refusal(one(other, id))).toBe('404 NOT_FOUND');
      expect(await refusal(as(other, () => requests.cancel(other.owner, id, { version: 1, reason: 'x' })))).toBe('404 NOT_FOUND');
      expect((await record(other, [asha], { from: '2026-12-29' })).results[0].code).toBe('NOT_FOUND');
      expect((await as(other, () => lists.list(other.owner, {}))).data).toEqual([]);
    });

    it('steps are only added', async () => {
      const of = await company();
      const id = await recorded(of, await hire(of, 'Asha'), { from: '2026-12-28' });
      await expect(as(of, () => prisma.hrRequestStep.updateMany({ where: { requestId: id }, data: { comment: 'other' } }))).rejects.toThrow();
    });

    it('people without leave notice nothing: a form that is saved stays as it was', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      expect(await refusal(as(of, () => employees.update(of.owner, asha, { name: 'Asha Rao' } as never)))).toBe('done');
    });
  });
});
