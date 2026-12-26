import { randomUUID } from 'crypto';
import type { HttpException, Logger } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveListsService } from '../src/modules/hr-leave/leave-lists.service';
import type { RecordLeaveDto } from '../src/modules/hr-leave/leave-requests.dto';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { LeaveCreditsService } from '../src/modules/hr-leave/leave-credits.service';
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { HrHolidaysService } from '../src/modules/hr-setup/hr-holidays.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Leave that HR records, step by step: what it takes, how it changes, and everything that counts it again. What happens at the same moment, and beside the rest of HR: hr-leave-requests.e2e-spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Leave that is recorded (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  /** A Monday. Sundays are off. */
  const TODAY = '2027-01-04';
  let prisma: PrismaService;
  let leave: LeaveRequestsService;
  let lists: LeaveListsService;
  let credits: LeaveCreditsService;
  let types: LeaveTypesService;
  let balances: LeaveBalancesService;
  let roster: RosterService;
  let shifts: ShiftsService;
  let holidays: HrHolidaysService;
  let jobs: HrJobService;
  let employees: EmployeesService;
  let attendance: AttendanceService;
  let history: HrHistoryService;
  let settings: HrSettingsService;
  let ownerRole: string;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { companyId: string; owner: RequestUser; hr: RequestUser; shop: string; shift: string; type: Record<string, string> };
  type Ask = Partial<Omit<RecordLeaveDto, 'typeId'>> & { type?: string };

  async function company(): Promise<Company> {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `LR${tag}${n}`, companyName: `Leave ${tag} ${n}`, ...plan } });
    companies.push(companyId);
    const shop = await openShop(companyId, 'Main shop');
    const login = async (name: string) => (await prisma.user.create({ data: { name, email: `lr-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: ownerRole, shopId: shop } })).id;
    const signedIn = (id: string, more: Partial<RequestUser>) => ({ id, email: 'x@e2e.local', shopId: null, companyId, tenantShopIds: [shop], permissions: ['employee:read', 'employee:write'], ...more }) as RequestUser;
    const of: Company = { companyId, shop, shift: '', type: {}, owner: signedIn(await login('The Owner'), { role: RoleName.OWNER }), hr: signedIn(await login('Meena of HR'), { role: RoleName.ADMIN, isHr: true }) };
    await as(of, () => prisma.hrCompanyRule.create({ data: { companyId, key: 'LEAVE_FROM', value: '2027-01-01', validFrom: parseDay('2026-01-01'), reason: 'Leave starts here', setById: of.owner.id } }));
    of.shift = (await as(of, () => shifts.add(of.owner, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: null, restTo: null, graceMinutes: 0 } as never))).id;
    of.type = Object.fromEntries((await as(of, () => types.list(of.owner))).map(({ shortName, id }) => [shortName, id]));
    return of;
  }
  const openShop = async (companyId: string, shopName: string) => {
    const n = ++seq;
    return (await prisma.shop.create({ data: { companyId, shopNumber: `LR-${tag}-${n}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `lr-${tag.toLowerCase()}-s${n}@e2e.local` } })).id;
  };
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: { companyId: string }, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10:00 in India. Only the clock: the database driver needs its timers. */
  const on = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T04:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Status with the code and the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: Record<string, unknown> };
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });

  /** Somebody who has worked here for years with Sundays off, but for what is given. */
  const hire = async ({ companyId, shop, shift }: Company, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
    const { id } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name, shopId: shop, joiningDate: parseDay('2020-01-01'), ...more } });
    await prisma.hrHomeShop.create({ data: { companyId, employeeId: id, shopId: shop } });
    await prisma.hrUsualShift.create({ data: { companyId, employeeId: id, shiftId: shift, weeklyOffs: [0], validFrom: parseDay('2020-01-01') } });
    return id;
  };
  const ask = (of: Company, people: string | string[], { type = 'Casual', from = '2027-01-11', to = from, ...more }: Ask = {}) =>
    ({ key: randomUUID(), employeeIds: [people].flat(), typeId: of.type[type], from, to, part: 'WHOLE' as const, reason: 'Family wedding', preview: false, ...more });
  const record = (of: Company, people: string | string[], more: Ask = {}, user = of.hr) => as(of, () => leave.record(user, ask(of, people, more)));
  /** Records it for one person, and answers its id. */
  const give = async (of: Company, person: string, more: Ask = {}) => {
    const { results: [{ requestId, code }] } = await record(of, person, more);
    if (!requestId) throw new Error(`Not recorded: ${code}`);
    return requestId;
  };
  const codes = async (work: ReturnType<typeof record>) => (await work).results.map(({ code }) => code ?? 'done');
  const one = (of: Company, id: string, user = of.owner) => as(of, () => lists.one(user, id));
  const change = async (of: Company, id: string, more: object, user = of.hr) => {
    const { from, to, part, version } = await one(of, id);
    return as(of, () => leave.change(user, id, { from, to, part, version, reason: 'Other days', preview: false, ...more }));
  };
  const takeOut = async (of: Company, id: string, dates: string[], user = of.hr) => {
    const { version } = await one(of, id);
    return as(of, () => leave.takeOut(user, id, { version, dates, reason: 'Came to work' }));
  };
  const cancel = async (of: Company, id: string, user = of.hr) => {
    const { version } = await one(of, id);
    return as(of, () => leave.cancel(user, id, { version, reason: 'The trip is off' }));
  };
  const left = async (of: Company, id: string) => Object.fromEntries((await as(of, () => balances.ofPerson(of.owner, id))).balances.map((balance) => [balance.shortName, balance.left]));
  /** The halves of a leave: "2027-01-11 FIRST paid". */
  const halves = async (requestId: string) =>
    (await prisma.hrLeaveDay.findMany({ where: { requestId }, orderBy: [{ date: 'asc' }, { half: 'asc' }] })).map(({ date, half, paid }) => `${formatDay(date)} ${half} ${paid ? 'paid' : 'unpaid'}`);
  const days = async (of: Company, id: string) => {
    const { days, unpaidDays, version, steps } = await one(of, id);
    return { days, unpaidDays, version, last: steps.at(-1)!.kind };
  };
  /** What leave took and gave back: "TAKEN 2027-01-11 -1". */
  const taken = async (requestId: string) =>
    (await prisma.hrLeaveLine.findMany({ where: { requestId }, orderBy: [{ day: 'asc' }, { kind: 'asc' }] })).map(({ kind, day, days }) => `${kind} ${formatDay(day)} ${days}`);
  const historyOf = async (of: Company, employeeId: string) =>
    (await as(of, () => history.list(of.owner, { kind: 'leave', employeeId }))).data.reverse().map(({ action, changes, reason }) => [action, ...changes.map(({ field, from, to }) => `${field}: ${from} > ${to}`), reason]);
  const changeDays = (of: Company, id: string, day: string, kind: 'OFF' | 'USUAL', to = day) => as(of, () => roster.changeDays(of.owner, { employeeIds: [id], from: day, to, change: kind }));
  const PONGAL = { date: '2027-01-14', name: 'Pongal', kind: 'FESTIVAL' as const, allShops: true, shopIds: [] as string[] };
  /** Where the ledger does not fit the paid halves, in the companies of this run. */
  const check = async () => {
    const told = jest.spyOn((credits as unknown as { logger: Logger }).logger, 'error').mockImplementation();
    await TenantContext.runWithSystemAccess(async () => await credits.check());
    const found = told.mock.calls.map(([text]) => String(text)).filter((text) => companies.some((id) => text.includes(id)));
    told.mockRestore();
    return found;
  };
  /** A type that can go into the archive, with 12 days a year. */
  const addStudy = async (of: Company) => {
    const rules = { credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false, validFrom: TODAY };
    of.type.Study = (await as(of, () => types.add(of.owner, { ...rules, kind: 'OTHER', name: 'Study leave', shortName: 'Study', key: randomUUID() } as never))).id;
    return () => as(of, () => types.update(of.owner, of.type.Study, { archived: true, version: 1 } as never));
  };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    ownerRole = (await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } })).id;
    const audit = new AuditService(prisma);
    const office = new HrOffice({ isEnabled: async () => true } as never);
    leave = new LeaveRequestsService(prisma, audit);
    lists = new LeaveListsService(prisma);
    credits = new LeaveCreditsService(prisma);
    types = new LeaveTypesService(prisma, audit);
    balances = new LeaveBalancesService(prisma, audit);
    roster = new RosterService(prisma, audit, office);
    shifts = new ShiftsService(prisma, audit);
    holidays = new HrHolidaysService(prisma, audit);
    jobs = new HrJobService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    attendance = new AttendanceService(prisma, audit, office);
    history = new HrHistoryService(prisma, office);
    settings = new HrSettingsService(prisma, audit, office);
  });
  beforeEach(() => { on(TODAY); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('recording', () => {
    it('takes the working days, not the Sunday, and stands in the list, the ledger and the history', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      // Saturday to Monday.
      const preview = await record(of, asha, { from: '2027-01-09', to: '2027-01-11', preview: true });
      expect(preview).toMatchObject({ done: 1, results: [{ employeeId: asha, name: 'Asha', ok: true, requestId: null, count: { days: 2, unpaidDays: 0, notCounted: [{ date: '2027-01-10', why: 'OFF' }] } }] });
      expect(await prisma.hrRequest.count({ where: { companyId: of.companyId } })).toBe(0);

      const saved = await record(of, asha, { from: '2027-01-09', to: '2027-01-11' });
      expect(saved).toEqual({ done: 1, results: [{ ...preview.results[0], requestId: expect.any(String) }] });
      const id = saved.results[0].requestId!;
      expect(await halves(id)).toEqual(['2027-01-09 FIRST paid', '2027-01-09 SECOND paid', '2027-01-11 FIRST paid', '2027-01-11 SECOND paid']);
      expect(await taken(id)).toEqual(['TAKEN 2027-01-09 -1', 'TAKEN 2027-01-11 -1']);
      expect(await left(of, asha)).toMatchObject({ Casual: 10, Sick: 12 });
      const { data } = await as(of, () => lists.list(of.owner, {}));
      expect(data).toEqual([expect.objectContaining({ id, employeeId: asha, days: 2, unpaidDays: 0, status: 'APPROVED', by: 'Meena of HR', reason: 'Family wedding', shop: { id: of.shop, name: 'Main shop' } })]);
      expect(await one(of, id)).toMatchObject({ version: 1, canChange: true, firstOpenDay: '2027-01-01', left: 10, steps: [{ kind: 'RECORDED', by: 'Meena of HR', before: null }], notCounted: [{ date: '2027-01-10' }] });
      expect(await historyOf(of, asha)).toEqual([['LEAVE_RECORDED', 'leaveType: null > Casual leave', 'firstDay: null > 2027-01-09', 'lastDay: null > 2027-01-11', 'leaveDays: null > 2', 'Family wedding']]);
      const audited = JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: of.companyId, entityType: 'HR_LEAVE_REQUEST' } }));
      expect(audited).toContain(id);
      for (const secret of [asha, 'Casual', '2027-01-09', 'wedding']) expect(audited).not.toContain(secret);
    });

    it('is saved once for each key, and the same key with something else is refused', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala')];
      const key = randomUUID();
      const first = await record(of, asha, { key });
      expect(await record(of, asha, { key })).toEqual(first);
      expect(await codes(record(of, asha, { key, to: '2027-01-12' }))).toEqual(['KEY_USED']);
      expect(await codes(record(of, [asha, bala], { key }))).toEqual(['done', 'done']);
      expect(await prisma.hrRequest.count({ where: { companyId: of.companyId } })).toBe(2);
      const both = randomUUID();
      const [pressed, twice] = await Promise.all([1, 2].map(() => record(of, asha, { key: both, from: '2027-01-18' })));
      expect(twice).toEqual(pressed);
      expect(await left(of, asha)).toMatchObject({ Casual: 10 });
    });

    it('goes on for the others when somebody cannot have it, and says why', async () => {
      const of = await company();
      const [asha, bala, chitra] = [await hire(of, 'Asha'), await hire(of, 'Bala', { joiningDate: parseDay('2027-01-13') }), await hire(of, 'Chitra')];
      const known = await give(of, chitra, { from: '2027-01-12' });
      const stranger = randomUUID();
      const { done, results } = await record(of, [asha, bala, chitra, stranger], { from: '2027-01-11', to: '2027-01-13' });
      expect(done).toBe(1);
      expect(results.map(({ name, ok, code }) => [name, ok, code])).toEqual([['Asha', true, null], ['Bala', false, 'NOT_WORKING_THEN'], ['Chitra', false, 'OVERLAPS'], ['', false, 'NOT_FOUND']]);
      expect(results[2].details).toEqual({ requestId: known, date: '2027-01-12' });
      expect(await codes(record(of, asha, { from: '2027-01-17' }))).toEqual(['NOTHING_TO_COUNT']);
    });

    it('holds half a day, and two halves of two kinds on one day', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const morning = await give(of, asha, { part: 'FIRST' });
      expect(await codes(record(of, asha, { part: 'FIRST', type: 'Sick' }))).toEqual(['OVERLAPS']);
      await give(of, asha, { part: 'SECOND', type: 'Sick' });
      expect(await taken(morning)).toEqual(['TAKEN 2027-01-11 -0.5']);
      expect(await left(of, asha)).toMatchObject({ Casual: 11.5, Sick: 11.5 });
      expect(await refusal(record(of, asha, { part: 'FIRST', from: '2027-01-12', to: '2027-01-13' }))).toBe('400 part');
    });

    it('is possible from the first open day to one year ahead, and only of a type on offer', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      expect(await refusal(record(of, asha, { from: '2026-12-31' }))).toBe('400 from');
      expect(await refusal(record(of, asha, { to: '2028-01-05', from: '2027-12-01' }))).toBe('400 to');
      expect(await refusal(record(of, asha, { from: '2027-01-11', to: '2027-07-20' }))).toMatch(/^400 /);
      expect(await codes(record(of, asha, { from: '2027-01-01' }))).toEqual(['done']);
      const archive = await addStudy(of);
      await archive();
      expect(await refusal(record(of, asha, { type: 'Study' }))).toBe('409 TYPE_NOT_OFFERED typeId');
    });

    it('is unpaid for the days that are missing, or refused, as the company has set it', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      // 14 working days: 12 are left.
      const long = { from: '2027-01-11', to: '2027-01-26' };
      const { results: [{ count }] } = await record(of, asha, { ...long, preview: true });
      expect(count).toMatchObject({ days: 14, unpaidDays: 2 });
      await as(of, () => settings.set(of.owner, 'NOT_ENOUGH_LEAVE', { value: 'REFUSE', from: TODAY, reason: 'Our rule' }));
      const { results: [refused] } = await record(of, asha, long);
      expect(refused).toMatchObject({ code: 'NOT_ENOUGH_LEAVE', problem: 'Only 12 of these 14 days can be paid. Choose fewer days, or leave without pay.' });
      expect(await codes(record(of, asha, { ...long, type: 'Unpaid' }))).toEqual(['done']);
      expect(await left(of, asha)).toMatchObject({ Casual: 12, Unpaid: null });
    });

    it('two people at the same moment cannot take the same day, or the same last day of leave', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const same = await Promise.all([record(of, asha), record(of, asha, {}, of.owner)]);
      expect(same.flatMap(({ results }) => results.map(({ code }) => code ?? 'done')).sort()).toEqual(['OVERLAPS', 'done']);
      await Promise.all([record(of, asha, { from: '2027-02-01', to: '2027-02-10' }), record(of, asha, { from: '2027-03-01', to: '2027-03-10' })]);
      const paid = await prisma.hrLeaveDay.count({ where: { employeeId: asha, paid: true } });
      expect(paid / 2).toBe(12);
      expect(await left(of, asha)).toMatchObject({ Casual: 0 });
    });
  });

  describe('the own leave', () => {
    it('is from tomorrow on, but for the Owner', async () => {
      const of = await company();
      const meena = await hire(of, 'Meena of HR', { userId: of.hr.id });
      expect(await codes(record(of, meena, { from: TODAY }))).toEqual(['OWN_RECORD']);
      expect(await codes(record(of, meena, { from: TODAY, preview: true }))).toEqual(['OWN_RECORD']);
      const id = await give(of, meena, { from: '2027-01-05', to: '2027-01-06' });
      on('2027-01-05');
      expect(await refusal(cancel(of, id))).toBe('403 OWN_RECORD');
      expect(await refusal(takeOut(of, id, ['2027-01-05']))).toBe('403 OWN_RECORD');
      expect(await one(of, id, of.hr)).toMatchObject({ canChange: true });
      expect(await refusal(change(of, id, { to: '2027-01-07' }))).toBe('done');
      expect(await refusal(cancel(of, id, of.owner))).toBe('done');
      const owner = await hire(of, 'The Owner', { userId: of.owner.id });
      expect(await codes(record(of, owner, { from: '2027-01-05' }, of.owner))).toEqual(['done']);
    });
  });

  describe('changing', () => {
    it('moves a leave, gives the days back on their own days, and says what was before', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { from: '2027-01-11', to: '2027-01-12' });
      expect(await change(of, id, { from: '2027-01-12', to: '2027-01-14', preview: true })).toMatchObject({ days: 3 });
      expect(await days(of, id)).toMatchObject({ days: 2, version: 1 });
      await change(of, id, { from: '2027-01-12', to: '2027-01-14' });
      expect(await taken(id)).toEqual(['TAKEN 2027-01-11 -1', 'RETURNED 2027-01-11 1', 'TAKEN 2027-01-12 -1', 'TAKEN 2027-01-13 -1', 'TAKEN 2027-01-14 -1']);
      expect(await left(of, asha)).toMatchObject({ Casual: 9 });
      expect(await one(of, id)).toMatchObject({ from: '2027-01-12', to: '2027-01-14', days: 3, version: 2, steps: [{ kind: 'RECORDED' }, { kind: 'CHANGED', comment: 'Other days', before: { from: '2027-01-11', to: '2027-01-12', part: 'WHOLE', days: 2, unpaidDays: 0 } }] });
      expect((await historyOf(of, asha)).at(-1)).toEqual(['LEAVE_CHANGED', 'leaveType: null > Casual leave', 'firstDay: 2027-01-11 > 2027-01-12', 'lastDay: 2027-01-12 > 2027-01-14', 'leaveDays: 2 > 3', 'Other days']);
    });

    it('changes nothing with the same dates, and is refused with an old version', async () => {
      const of = await company();
      const id = await give(of, await hire(of, 'Asha'));
      await change(of, id, {});
      expect(await days(of, id)).toMatchObject({ version: 1, last: 'RECORDED' });
      await change(of, id, { to: '2027-01-12' });
      expect(await refusal(change(of, id, { to: '2027-01-13', version: 1 }))).toBe('409 CHANGED_MEANWHILE');
      expect(await refusal(as(of, () => leave.cancel(of.hr, randomUUID(), { version: 1, reason: 'x' })))).toBe('404 NOT_FOUND');
    });

    it('takes days out, keeps them out, and is cancelled with the last one', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { from: '2027-01-11', to: '2027-01-13' });
      expect(await refusal(takeOut(of, id, ['2027-01-15']))).toBe('400 dates');
      await takeOut(of, id, ['2027-01-12']);
      await change(of, id, { to: '2027-01-15' });
      expect(await one(of, id)).toMatchObject({ days: 4, takenOut: ['2027-01-12'] });
      // On the day in between another leave is possible.
      expect(await codes(record(of, asha, { from: '2027-01-12', type: 'Sick' }))).toEqual(['done']);
      await takeOut(of, id, ['2027-01-11', '2027-01-13', '2027-01-14', '2027-01-15']);
      expect(await one(of, id)).toMatchObject({ status: 'CANCELLED', days: 0, canChange: false, steps: [{}, {}, {}, { kind: 'CANCELLED_BY' }] });
      expect(await left(of, asha)).toMatchObject({ Casual: 12, Sick: 11 });
    });

    it('cancels once, and the days are free again', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-13' });
      await cancel(of, id);
      expect(await halves(id)).toEqual([]);
      expect(await left(of, asha)).toMatchObject({ Casual: 12 });
      expect(await refusal(cancel(of, id))).toBe('409 ALREADY_CANCELLED');
      expect(await refusal(change(of, id, { to: '2027-01-14' }))).toBe('409 ALREADY_CANCELLED');
      expect((await historyOf(of, asha)).at(-1)).toEqual(['LEAVE_CANCELLED', 'leaveType: null > Casual leave', 'firstDay: null > 2027-01-11', 'lastDay: null > 2027-01-13', 'leaveDays: 3 > 0', 'The trip is off']);
      expect(await codes(record(of, asha))).toEqual(['done']);
    });

    it('leaves the days of months that are closed as they are', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { from: '2027-01-28', to: '2027-02-03' });
      // From 1 February on.
      on('2027-03-02');
      expect(await refusal(cancel(of, id))).toBe('409 HAS_CLOSED_DAYS');
      expect(await refusal(change(of, id, { from: '2027-01-29' }))).toBe('400 from');
      expect(await refusal(takeOut(of, id, ['2027-01-28']))).toBe('400 dates');
      // Only days that are open go.
      expect(await refusal(change(of, id, { to: '2027-01-30' }))).toBe('done');
      expect(await refusal(change(of, id, { to: '2027-02-01' }))).toBe('done');
      expect(await one(of, id)).toMatchObject({ days: 4, to: '2027-02-01' });
    });

    it('an archived type can be shortened, not made longer, and stays while leave of it is planned', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const archive = await addStudy(of);
      const id = await give(of, asha, { type: 'Study', from: '2027-01-05', to: '2027-01-06' });
      expect(await refusal(archive())).toBe('409 TYPE_IN_USE archived');
      on('2027-01-07');
      expect(await refusal(archive())).toBe('done');
      expect(await refusal(change(of, id, { to: '2027-01-08' }))).toBe('409 TYPE_NOT_OFFERED typeId');
      expect(await refusal(change(of, id, { to: '2027-01-05' }))).toBe('done');
    });
  });

  describe('counts again', () => {
    it('when a day becomes a day off, and when it is a working day again', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-13' });
      await changeDays(of, asha, '2027-01-12', 'OFF');
      expect(await one(of, id)).toMatchObject({ days: 2, version: 2, steps: [{ kind: 'RECORDED' }, { kind: 'RECOUNTED', by: null, before: { days: 3 } }] });
      expect(await left(of, asha)).toMatchObject({ Casual: 10 });
      expect((await historyOf(of, asha)).at(-1)).toEqual(['LEAVE_COUNTED_AGAIN', 'leaveType: null > Casual leave', 'firstDay: null > 2027-01-11', 'lastDay: null > 2027-01-13', 'leaveDays: 3 > 2', 'Counted again by the system']);
      await changeDays(of, asha, '2027-01-12', 'USUAL');
      expect(await days(of, id)).toMatchObject({ days: 3, version: 3 });
      expect(await taken(id)).toEqual(['TAKEN 2027-01-11 -1', 'TAKEN 2027-01-12 -1', 'TAKEN 2027-01-12 -1', 'RETURNED 2027-01-12 1', 'TAKEN 2027-01-13 -1']);
      // A day beside the leave changes nothing.
      await changeDays(of, asha, '2027-01-14', 'OFF');
      expect(await days(of, id)).toMatchObject({ version: 3 });
    });

    it('when the usual shift gets another day off, and when that is taken back', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-16' });
      await as(of, () => roster.giveUsual(of.owner, { employeeIds: [asha], shiftId: of.shift, weeklyOffs: [0, 6], from: '2027-01-11' }));
      expect(await days(of, id)).toMatchObject({ days: 5 });
      const { id: line } = await prisma.hrUsualShift.findFirstOrThrow({ where: { employeeId: asha, validFrom: parseDay('2027-01-11') } });
      await as(of, () => roster.takeBack(of.owner, line));
      expect(await days(of, id)).toMatchObject({ days: 6 });
    });

    it('when a holiday is added, moved, or taken away, only for its shops', async () => {
      const of = await company();
      const second = await openShop(of.companyId, 'Second shop');
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala')];
      const [hers, his] = [await give(of, asha, { to: '2027-01-15' }), await give(of, bala, { to: '2027-01-15' })];
      const { id } = await as(of, () => holidays.add(of.owner, PONGAL));
      expect([await days(of, hers), await days(of, his)]).toMatchObject([{ days: 4 }, { days: 4 }]);
      expect((await one(of, hers)).notCounted).toEqual([{ date: '2027-01-14', why: 'HOLIDAY', name: 'Pongal' }]);
      await as(of, () => holidays.update(of.owner, id, { ...PONGAL, allShops: false, shopIds: [second] }));
      expect([await days(of, hers), await days(of, his)]).toMatchObject([{ days: 5 }, { days: 5 }]);
      await as(of, () => holidays.update(of.owner, id, { ...PONGAL, date: '2027-01-15' }));
      expect(await days(of, hers)).toMatchObject({ days: 4 });
      await as(of, () => holidays.remove(of.owner, id));
      expect(await days(of, hers)).toMatchObject({ days: 5 });
      expect(await left(of, asha)).toMatchObject({ Casual: 7 });
    });

    it('when somebody leaves in between, and when they stay after all', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-15' });
      await as(of, () => jobs.setLastDay(of.owner, asha, { day: '2027-01-12', kind: 'RESIGNED' }));
      expect(await days(of, id)).toMatchObject({ days: 2 });
      await as(of, () => jobs.takeBackLastDay(of.owner, asha, { reason: 'Stays' }));
      expect(await days(of, id)).toMatchObject({ days: 5 });
      expect(await left(of, asha)).toMatchObject({ Casual: 7 });
    });

    it('when the old form changes the joining day, the last day or the shop', async () => {
      const of = await company();
      const second = await openShop(of.companyId, 'Second shop');
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-15' });
      const save = (dto: object) => as(of, () => employees.update(of.owner, asha, dto as never));
      await save({ joiningDate: '2027-01-13' });
      expect(await days(of, id)).toMatchObject({ days: 3 });
      await save({ joiningDate: '2020-01-01', exitDate: '2027-01-14' });
      expect(await days(of, id)).toMatchObject({ days: 4 });
      await save({ exitDate: null });
      await as(of, () => holidays.add(of.owner, { ...PONGAL, date: '2027-01-12', allShops: false, shopIds: [second] }));
      expect(await days(of, id)).toMatchObject({ days: 5 });
      await save({ shopId: second });
      expect(await days(of, id)).toMatchObject({ days: 4 });
    });

    it('and pays what was unpaid, the earliest first, once there are more days', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { from: '2027-01-11', to: '2027-01-26' });
      expect(await days(of, id)).toMatchObject({ days: 14, unpaidDays: 2 });
      await as(of, () => balances.addDays(of.owner, asha, { key: randomUUID(), typeId: of.type.Casual, days: 1, day: TODAY, reason: 'Agreed' } as never));
      expect(await days(of, id)).toMatchObject({ unpaidDays: 1, version: 2, last: 'RECOUNTED' });
      expect((await halves(id)).slice(-4)).toEqual(['2027-01-25 FIRST paid', '2027-01-25 SECOND paid', '2027-01-26 FIRST unpaid', '2027-01-26 SECOND unpaid']);
      // A day that comes back pays the next one too.
      await takeOut(of, id, ['2027-01-11']);
      expect(await days(of, id)).toMatchObject({ days: 13, unpaidDays: 0 });
      expect(await left(of, asha)).toMatchObject({ Casual: 0 });
    });

    it('nothing that leave rests on goes when a joining day is typed later', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: null });
      const id = await give(of, asha, { from: '2028-01-03' });
      expect(await halves(id)).toEqual(['2028-01-03 FIRST paid', '2028-01-03 SECOND paid']);
      const given = await prisma.hrLeaveLine.findMany({ where: { employeeId: asha, kind: 'CREDIT', typeId: of.type.Casual }, orderBy: { day: 'asc' } });
      expect(given.map(({ day }) => formatDay(day))).toEqual(['2027-01-01', '2028-01-01']);
    });

    it('after a start, for what an older server has changed, and the check finds no difference', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const id = await give(of, asha, { to: '2027-01-15' });
      await prisma.hrHoliday.create({ data: { companyId: of.companyId, date: parseDay('2027-01-14'), name: 'Pongal', kind: 'FESTIVAL', allShops: true } });
      expect(await days(of, id)).toMatchObject({ days: 5 });
      await TenantContext.runWithSystemAccess(async () => await credits.countAgain());
      expect(await days(of, id)).toMatchObject({ days: 4, version: 2 });
      await TenantContext.runWithSystemAccess(async () => await credits.countAgain());
      expect(await days(of, id)).toMatchObject({ days: 4, version: 2 });
      // In everything that was done here until now.
      expect(await check()).toEqual([]);
      await prisma.hrLeaveDay.deleteMany({ where: { requestId: id, date: parseDay('2027-01-11') } });
      expect(await check()).toEqual([expect.stringContaining(`${asha}, type ${of.type.Casual}, 2027-01-11`)]);
    });
  });

  describe('the result of a day', () => {
    it('shows the leave on it, paid or not, and nothing on a day off', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      await prisma.hrShopRules.create({ data: { companyId: of.companyId, shopId: of.shop, attendanceFrom: parseDay('2027-01-01') } });
      const id = await give(of, asha, { from: '2027-01-02', to: '2027-01-04' });
      await give(of, asha, { from: '2027-01-05', part: 'FIRST', type: 'Unpaid' });
      on('2027-01-08');
      const { data: [row] } = await as(of, () => attendance.ofMonth(of.owner, { month: '2027-01' }));
      const day = (n: number) => { const { first, second, leave: on } = row.days[n - 1]; return [first, second, on?.first?.type.shortName ?? null, on?.second?.type.shortName ?? null]; };
      expect([2, 3, 4, 5, 6].map(day)).toEqual([['LEAVE', 'LEAVE', 'Casual', 'Casual'], ['OFF', 'OFF', null, null], ['LEAVE', 'LEAVE', 'Casual', 'Casual'], ['UNPAID_LEAVE', 'ABSENT', 'Unpaid', null], ['ABSENT', 'ABSENT', null, null]]);
      await cancel(of, id, of.owner);
      const { data: [later] } = await as(of, () => attendance.ofMonth(of.owner, { month: '2027-01' }));
      expect(later.days[3]).toMatchObject({ first: 'ABSENT', second: 'ABSENT', leave: null });
    });
  });

  describe('the lists', () => {
    it('are filtered, and go on page by page', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala_1')];
      const [first, second, third] = [await give(of, asha), await give(of, bala, { type: 'Sick' }), await give(of, asha, { from: '2027-02-01' })];
      await cancel(of, second);
      const ids = async (query: object) => (await as(of, () => lists.list(of.owner, query))).data.map(({ id }) => id);
      expect(await ids({})).toEqual([third, second, first]);
      expect(await ids({ status: 'APPROVED' })).toEqual([third, first]);
      expect(await ids({ typeId: of.type.Sick })).toEqual([second]);
      expect(await ids({ from: '2027-01-12' })).toEqual([third]);
      expect(await ids({ to: '2027-01-11' })).toEqual([second, first]);
      expect(await ids({ search: 'a_1' })).toEqual([second]);
      expect(await ids({ search: '%' })).toEqual([]);
      expect(await ids({ shopId: 'none' })).toEqual([]);
      const { data, meta } = await as(of, () => lists.list(of.owner, { take: 2 }));
      expect(data.map(({ id }) => id)).toEqual([third, second]);
      expect(await ids({ take: 2, cursor: meta.nextCursor! })).toEqual([first]);
      expect((await one(of, third)).past.map(({ id }) => id)).toEqual([first]);
    });

    it('say who else of the shop is away, never on which leave', async () => {
      const of = await company();
      const [asha, bala, chitra] = [await hire(of, 'Asha'), await hire(of, 'Bala'), await hire(of, 'Chitra')];
      const id = await give(of, asha, { to: '2027-01-12' });
      await give(of, bala, { type: 'Sick', from: '2027-01-12', part: 'FIRST' });
      await changeDays(of, chitra, '2027-01-12', 'OFF');
      expect((await one(of, id)).away).toEqual([{ employeeId: bala, name: 'Bala', dates: ['2027-01-12'] }]);
      const away = await as(of, () => lists.away(of.owner, { date: '2027-01-12' }));
      expect(away.people.map(({ name, why, part }) => [name, why, part])).toEqual([['Asha', 'LEAVE', 'WHOLE'], ['Bala', 'LEAVE', 'FIRST'], ['Chitra', 'OFF', 'WHOLE']]);
      expect(JSON.stringify(away)).not.toMatch(/Sick|Casual/);
    });

    it('show a month with leave, holidays, days off and days before somebody came', async () => {
      const of = await company();
      const [asha] = [await hire(of, 'Asha'), await hire(of, 'Bala', { joiningDate: parseDay('2027-01-05') })];
      await give(of, asha, { part: 'SECOND' });
      await as(of, () => holidays.add(of.owner, PONGAL));
      const { data: month, meta } = await as(of, () => lists.calendar(of.owner, { month: '2027-01' }));
      expect([month, meta.nextCursor]).toMatchObject([{ month: '2027-01', today: TODAY }, null]);
      const SUNDAYS = ['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31'];
      expect(month.people).toMatchObject([
        { name: 'Asha', off: SUNDAYS, notHere: [], holidays: [{ date: '2027-01-14', name: 'Pongal' }], leave: [{ date: '2027-01-11', half: 'SECOND', paid: true, type: { shortName: 'Casual' } }] },
        { name: 'Bala', off: SUNDAYS.slice(1), notHere: ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'], leave: [] },
      ]);
    });

    it('show nothing of another company', async () => {
      const [of, other] = [await company(), await company()];
      const id = await give(of, await hire(of, 'Asha'));
      expect((await as(other, () => lists.list(other.owner, {}))).data).toEqual([]);
      expect(await refusal(one(other, id))).toBe('404 NOT_FOUND');
      expect(await refusal(as(other, () => leave.cancel(other.owner, id, { version: 1, reason: 'x' })))).toBe('404 NOT_FOUND');
    });
  });
});
