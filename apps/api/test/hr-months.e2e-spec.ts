import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { openClock } from '../src/modules/attendance/extra-days';
import { foundOn } from '../src/modules/attendance/extra-time';
import { loadExtra } from '../src/modules/attendance/extra.loader';
import { closedMonth, closedSentence } from '../src/modules/hr-setup/month-lock';
import { ApprovalsService, type Approval, type ApprovalsPage } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { HrMonthsService } from '../src/modules/hr-months/hr-months.service';
import { LockedDaysService } from '../src/modules/hr-months/locked-days.service';
import { payDays } from '../src/modules/hr-months/pay-days';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { PermissionsService } from '../src/modules/hr-permission/permissions.service';
import { HrHolidaysService } from '../src/modules/hr-setup/hr-holidays.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Closing a month on a real database. What blocks it and what is kept: blockers.spec.ts and pay-day.spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Month close (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let queries: ReturnType<typeof countQueries>;
  let prisma: PrismaService;
  let months: HrMonthsService;
  let days: LockedDaysService;
  let roster: RosterService;
  let holidays: HrHolidaysService;
  let changes: AttendanceChangesService;
  let attendance: AttendanceService;
  let approvals: ApprovalsService;
  let leave: LeaveRequestsService;
  let permissions: PermissionsService;
  let types: LeaveTypesService;
  let opening: LeaveOpeningService;
  let roles: Record<string, string>;
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { companyId: string; shop: string; shift: string; owner: RequestUser };
  type Person = { of: Company; id: string; name: string; userId: string };
  const RIGHTS = ['employee:read', 'employee:write'];

  async function login(name: string, companyId: string, role: RoleName): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `mc-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  const setting = (of: Company, key: string, value: Prisma.InputJsonValue) => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: parseDay('2026-01-01'), reason: 'Test', setById: of.owner.id } });
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `MC${tag}${n}`, companyName: `Months ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `MC-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `mc-${tag.toLowerCase()}-s${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { shopId: shop, companyId, attendanceFrom: parseDay('2026-12-01') } as never });
    const { id: shift } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const owner = { id: await login('The Owner', companyId, RoleName.OWNER), email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: RIGHTS } as RequestUser;
    const of = { companyId, shop, shift, owner };
    await setting(of, 'LEAVE_FROM', '2026-11-01');
    await setting(of, 'CLOSE_FROM', '2026-12-01');
    return of;
  }
  /** Inside the company, as over HTTP. The clock goes on a little, for the order of the steps. */
  const as = <T>(of: Company, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10 to 19 with a rest from 14 to 15 on every day but Sunday, and 4.5 days of casual leave. Without a phone every day is settled by itself. */
  async function hire(of: Company, name: string, { way = 'NOT_NEEDED', ...more }: { way?: 'NOT_NEEDED' | 'PHONE'; joiningDate?: Date } = {}): Promise<Person> {
    const userId = await login(name, of.companyId, RoleName.STAFF);
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name, shopId: of.shop, userId, joiningDate: parseDay('2020-01-01'), ...more } });
    if (way !== 'PHONE') await prisma.hrPersonCheckInRule.create({ data: { companyId: of.companyId, employeeId: id, validFrom: parseDay('2026-11-01'), way, outside: false, reason: 'Office' } });
    await as(of, () => roster.giveUsual(of.owner, { employeeIds: [id], shiftId: of.shift, weeklyOffs: [0], from: '2026-12-01', reason: 'Start' } as never));
    // Somebody new had no days before.
    if (!more.joiningDate) await as(of, async () => opening.set(of.owner, id, { days: [{ typeId: await casual(of), days: 4.5, was: null }] } as never));
    return { of, id, name, userId };
  }
  const casual = async (of: Company) => (await as(of, () => types.list(of.owner))).find(({ kind }) => kind === 'CASUAL')!.id;
  const lock = (of: Company, month = '2026-12', key = randomUUID()) => as(of, () => months.lock(of.owner, month, { key }));
  const list = async (of: Company) => (await as(of, () => months.list(of.owner))).map(({ month, status, whyNotLock, whyNotReopen }) => [month, status, whyNotLock?.code ?? null, whyNotReopen?.code ?? null]);
  /** Check-ins of a day. They reach the server now and without a photo, or at once and with one when they are `prompt`. */
  async function came({ of, id }: Person, day: string, from: string, to: string, { prompt = false, refused = false } = {}) {
    for (const [kind, clock] of [['IN', from], ['OUT', to]] as const) {
      const time = `${day}T${clock}:00+05:30`;
      await prisma.hrPunch.create({ data: { companyId: of.companyId, employeeId: id, key: randomUUID(), kind, time: new Date(time), phoneTime: time, receivedAt: prompt ? new Date(time) : new Date(), secondsAgo: 0, timeSure: true, refused, marks: [], place: 'AT_SHOP', shopId: of.shop, photo: prompt ? 'HERE' : 'NONE', deviceId: 'd' } });
    }
  }
  const at = (instant: string) => jest.setSystemTime(new Date(`${instant}:00+05:30`));
  const run = (of: Company, status: 'DRAFT' | 'REVIEW' | 'PAID', ownerOnly = false) =>
    prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, status, ...(ownerOnly && { ownerOnly, method: 'FULL' as const }) } });
  /** In a run of the new payroll the payslip holds the month, as from the review on. */
  const payIn = async ({ of, id }: Person, runId: string) => {
    const { method } = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { method: true } });
    return prisma.payslip.create({ data: { runId, companyId: of.companyId, employeeId: id, forYear: 2026, forMonth: 12, ...(method === 'FULL' && { holdsMonth: new Date('2026-12-01') }) } });
  };
  /** A payment in cash from a run. */
  const payOut = ({ of, id }: Person, runId: string) =>
    prisma.hrPayment.create({ data: { companyId: of.companyId, runId, employeeId: id, amount: 1, state: 'PAID', how: 'CASH', paidOn: parseDay('2027-01-05'), changedById: of.owner.id, changedAt: new Date(), createdAt: new Date() } });
  /** Somebody who works for HR. */
  const hrOf = async (of: Company): Promise<RequestUser> => ({ ...of.owner, id: await login('Meena', of.companyId, RoleName.STAFF), email: 'meena@e2e.local', role: RoleName.STAFF, isHr: true });
  const answerTo = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: unknown };
    return { status: error.getStatus(), code, message, details };
  });
  const ONLY_THE_OWNER = { status: 409, code: 'OWNER_DECIDES', message: 'Only the Owner can open this month again now.', details: undefined };
  const OWN_RUN = 'Your own run for December 2026 is in review or approved. Send it back first.';
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return `${error.getStatus()} ${code ?? details?.field}`;
  });

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (_: string, feature: string) => feature !== 'hr-notice' } as unknown as FeatureFlagsService;
    const hrOffice = new HrOffice(flags);
    types = new LeaveTypesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, new LeaveBalancesService(prisma, audit));
    roster = new RosterService(prisma, audit, hrOffice);
    holidays = new HrHolidaysService(prisma, audit);
    leave = new LeaveRequestsService(prisma, audit);
    permissions = new PermissionsService(prisma, audit);
    changes = new AttendanceChangesService(prisma, audit, hrOffice);
    attendance = new AttendanceService(prisma, audit, hrOffice);
    approvals = new ApprovalsService(prisma, hrOffice, flags, new NoticePeopleService(prisma, audit, hrOffice));
    months = new HrMonthsService(prisma, audit, hrOffice);
    days = new LockedDaysService(prisma, audit, hrOffice);
  });
  beforeEach(() => { jest.useFakeTimers({ now: new Date('2027-01-05T10:00:00+05:30'), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] }); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('closes a month in which every day is settled, once, and keeps a copy of each day', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    at('2027-01-01T10:00');
    expect(await list(of)).toEqual([['2027-01', 'OPEN', 'TOO_EARLY', 'NOT_LOCKED'], ['2026-12', 'OPEN', 'TOO_EARLY', 'NOT_LOCKED']]);
    expect(await refusal(lock(of))).toBe('409 TOO_EARLY');

    at('2027-01-05T10:00');
    await as(of, async () => leave.record(of.owner, { employeeIds: [arun.id], typeId: await casual(of), from: '2026-12-28', to: '2027-01-04', part: 'WHOLE', key: randomUUID(), reason: 'Home' } as never));
    const key = randomUUID();
    expect(await lock(of, '2026-12', key)).toMatchObject({ month: '2026-12', status: 'LOCKED', lockedBy: 'The Owner', people: 1, whyNotReopen: null });
    expect((await lock(of, '2026-12', key)).status).toBe('LOCKED');
    expect(await refusal(lock(of))).toBe('409 ALREADY_LOCKED');

    const pay = await as(of, () => payDays(prisma, of.companyId, arun.id, parseDay('2026-12-01'), 'LOCKED'));
    expect(pay).toHaveLength(31);
    // 4.5 days of leave were left for the four days in December.
    expect(pay.filter(({ kind }) => kind === 'OFF')).toHaveLength(4);
    expect(pay.reduce((sum, { paidLeaveHalves }) => sum + paidLeaveHalves, 0)).toBe(8);
    expect([...new Set(pay.map(({ dueMinutes, shopId }) => `${dueMinutes} ${shopId}`))]).toEqual([`480 ${of.shop}`]);
    expect(await as(of, () => days.people(of.owner, '2026-12', {}))).toMatchObject([{ name: 'Arun', closedAlone: false, sums: { days: { PRESENT: 23, LEAVE: 4, OFF: 4, ABSENT: 0 } }, leave: expect.arrayContaining([expect.objectContaining({ kind: 'CASUAL', taken: 4, left: 0.5 })]) }]);
  });

  it('says what is open, and closes nothing before that is settled', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-30') });
    expect(await refusal(lock(of))).toBe('409 MONTH_NOT_READY');
    expect(await as(of, () => months.whatIsOpen(of.owner, '2026-12', {}))).toMatchObject({ counts: { DAY: 2 }, lines: [{ name: 'Arun', code: 'DAY', date: '2026-12-30' }, { date: '2026-12-31' }], nextCursor: null });
    expect(await prisma.hrMonthLock.count({ where: { companyId: of.companyId } })).toBe(0);
    const both = ['2026-12-30', '2026-12-31'].map((date) => ({ employeeId: arun.id, date }));
    await as(of, () => changes.correct(of.owner, { days: both, change: { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' }, reason: 'Said so' } as never));
    expect((await lock(of)).status).toBe('LOCKED');
    expect(await as(of, () => payDays(prisma, of.companyId, arun.id, parseDay('2026-12-01'), 'LOCKED'))).toMatchObject([{ absentHalves: 1, unpaidHalfMinutes: 240, normalMinutes: 240 }, { absentHalves: 1 }]);
  });

  it('then nothing changes its days, and everything after it goes on', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    await lock(of);
    const day = { employeeId: arun.id, date: '2026-12-16' };
    const plan = (from: string) => as(of, () => roster.changeDays(of.owner, { employeeIds: [arun.id], from, to: from, change: 'OFF', reason: 'Closed' } as never));
    expect(await refusal(plan('2026-12-16'))).toBe('409 MONTH_LOCKED');
    expect(await refusal(plan('2027-01-06'))).toBe('done');
    expect(await refusal(as(of, () => holidays.add(of.owner, { date: '2026-12-25', name: 'Christmas', kind: 'FESTIVAL', allShops: true, shopIds: [], reason: 'Forgotten' } as never)))).toBe('409 MONTH_LOCKED');
    const corrected = await as(of, () => changes.correct(of.owner, { days: [day], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Said so' } as never));
    expect(corrected.results[0]).toMatchObject({ ok: false, problem: 'December 2026 is closed. Open the month again first, under Month close.' });
    expect(await refusal(as(of, async () => leave.record(of.owner, { employeeIds: [arun.id], typeId: await casual(of), from: '2026-12-16', to: '2026-12-16', part: 'WHOLE', key: randomUUID(), reason: 'Home' } as never)))).toBe('409 MONTH_LOCKED');
    expect(await refusal(as(of, () => permissions.record(of.owner, { ...day, from: '16:00', to: '17:00', key: randomUUID(), reason: 'Bank' })))).toBe('409 MONTH_LOCKED');
    expect(await as(of, () => attendance.ofPerson(of.owner, arun.id, '2026-12-16'))).toMatchObject({ canChange: false, day: { first: 'PRESENT', locked: { month: '2026-12', changed: false } } });
  });

  // Not it.each: the rights to create a company reach only plain tests.
  for (const from of ['2026-12-01', '2026-11-01']) {
    it(`nor the opening balance, also where leave began before the closed month: it kept what everybody had left (${from})`, async () => {
      const of = await company();
      await prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId, key: 'LEAVE_FROM' }, data: { value: from } });
      const arun = await hire(of, 'Arun');
      const { version } = await lock(of);
      const earned = (await as(of, () => types.list(of.owner))).find(({ kind }) => kind === 'EARNED')!.id;
      const typed = (typeId: string, number: number, was: number | null) => refusal(as(of, () => opening.set(of.owner, arun.id, { days: [{ typeId, days: number, was }] } as never)));
      expect(await typed(await casual(of), 3, 4.5)).toBe('409 MONTH_LOCKED');
      expect(await typed(earned, 5, null)).toBe('409 MONTH_LOCKED');
      // That there is nothing to enter changes no balance.
      expect(await typed(earned, 0, null)).toBe('done');
      const { id } = await run(of, 'PAID');
      await expect(as(of, async () => opening.set(of.owner, arun.id, { days: [{ typeId: await casual(of), days: 3, was: 4.5 }] } as never))).rejects.toMatchObject({ response: { code: 'MONTH_PAID', message: 'December 2026 is closed and keeps what Arun had left then. Use "Add or take days" instead.' } });
      await prisma.payrollRun.update({ where: { id }, data: { status: 'DRAFT' } });
      await as(of, () => months.reopen(of.owner, '2026-12', { version: version!, reason: 'Counted wrong' }));
      expect(await typed(await casual(of), 3, 4.5)).toBe('done');
    });
  }

  it('opens the newest closed month again, with a reason, until it is paid', async () => {
    const of = await company();
    await hire(of, 'Arun');
    const { version } = await lock(of);
    const reopen = (opened = version) => as(of, () => months.reopen(of.owner, '2026-12', { version: opened!, reason: 'One day was wrong' }));
    expect(await refusal(reopen(7))).toBe('409 CHANGED_MEANWHILE');
    expect((await reopen()).status).toBe('OPEN');
    await lock(of);
    expect(await prisma.hrLockedDay.groupBy({ by: ['standing'], where: { companyId: of.companyId }, _count: { _all: true }, orderBy: { standing: 'asc' } })).toMatchObject([{ standing: false, _count: { _all: 31 } }, { standing: true, _count: { _all: 31 } }]);
    const { id } = await run(of, 'REVIEW');
    expect(await refusal(reopen(1))).toBe('409 RUN_NOT_DRAFT');
    await prisma.payrollRun.update({ where: { id }, data: { status: 'PAID' } });
    expect(await refusal(reopen(1))).toBe('409 MONTH_PAID');
  });

  it('changes a day of a paid month beside its copy', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    await lock(of);
    const change = (more: object = {}) => as(of, () => days.changePaid(of.owner, { employeeId: arun.id, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here', ...more }));
    expect(await refusal(change())).toBe('409 MONTH_NOT_PAID');
    await run(of, 'PAID');
    expect(await change({ preview: true })).toMatchObject({ before: { unpaidHalves: 0 }, after: { unpaidHalves: 1, absentHalves: 0, unpaidHalfMinutes: 240 } });
    await change();
    const of16 = async (which: 'LOCKED' | 'NOW') => (await as(of, () => payDays(prisma, of.companyId, arun.id, parseDay('2026-12-01'), which)))[15].unpaidHalves;
    expect([await of16('LOCKED'), await of16('NOW')]).toEqual([0, 1]);
    expect(((await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK' }))) as ApprovalsPage<Approval>).data).toEqual([]);
    expect(await refusal(change({ date: '2026-12-20' }))).toBe('409 NOT_A_WORKING_DAY');
    const [{ paidDays: [{ id }] }] = await as(of, () => days.people(of.owner, '2026-12', {}));
    await as(of, () => days.takeBackPaid(of.owner, id, { reason: 'Was here' }));
    expect(await of16('NOW')).toBe(0);
  });

  it('closes somebody who leaves alone, and the month closes for the others later', async () => {
    const of = await company();
    const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
    await prisma.employee.update({ where: { id: bala.id }, data: { exitDate: parseDay('2026-12-10') } });
    at('2026-12-12T10:00');
    const close = (who: Person) => as(of, () => months.lockPerson(of.owner, who.id, { key: randomUUID() }));
    expect(await refusal(close(arun))).toBe('409 NO_LAST_DAY');
    expect(await close(bala)).toEqual({ months: ['2026-12'] });
    expect(await refusal(close(bala))).toBe('409 NO_OPEN_DAYS');
    // A holiday for everybody is saved all the same: Bala's days stay as they were closed.
    await as(of, () => holidays.add(of.owner, { date: '2026-12-09', name: 'Feast', kind: 'FESTIVAL', allShops: true, shopIds: [], reason: 'Forgotten' } as never));
    at('2027-01-05T10:00');
    expect(await lock(of)).toMatchObject({ people: 1, closedAlone: 1 });
    const kindOf9 = async (who: Person) => (await as(of, () => payDays(prisma, of.companyId, who.id, parseDay('2026-12-01'), 'LOCKED'))).find(({ date }) => date === '2026-12-09')!.kind;
    expect([await kindOf9(arun), await kindOf9(bala)]).toEqual(['HOLIDAY', 'SHIFT']);
  });

  it('what comes after closing changes nothing, and HR looks at it', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-31') });
    const day = { employeeId: arun.id, date: '2026-12-31' };
    await as(of, () => changes.correct(of.owner, { days: [day], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Was not here' } as never));
    await lock(of);
    const waiting = async () => ((await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK' }))) as ApprovalsPage<Approval>).data;
    expect(await waiting()).toEqual([]);
    // The phone had no internet.
    await came(arun, '2026-12-31', '10:00', '19:00');
    expect(await waiting()).toMatchObject([{ kind: 'AFTER_LOCK', date: '2026-12-31', day: { first: 'ABSENT', locked: { month: '2026-12', changed: true } } }]);
    // With the switch off again the closed day asks for nothing.
    const off = { isEnabled: async (_: string, feature: string) => feature !== 'hr-notice' && feature !== 'hr-month-close' } as unknown as FeatureFlagsService;
    const audit = new AuditService(prisma);
    const before = new ApprovalsService(prisma, new HrOffice(off), off, new NoticePeopleService(prisma, audit, new HrOffice(off)));
    expect(((await as(of, () => before.list(of.owner, {}))) as ApprovalsPage<Approval>).data.filter(({ date }) => date === day.date)).toEqual([]);
    await as(of, () => days.keep(of.owner, { ...day, reason: 'Sent by a colleague' }));
    expect(await waiting()).toEqual([]);
  });

  it('a check-in that changes no minute of a closed day is shown to HR too, until they keep the day', async () => {
    const of = await company();
    await setting(of, 'FORGOTTEN_CHECK_OUT', 'LEAVE_OPEN');
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-31') });
    const day = { employeeId: arun.id, date: '2026-12-31' };
    await as(of, () => changes.correct(of.owner, { days: [day], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Was not here' } as never));
    await lock(of);
    const waiting = async () => ((await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK' }))) as ApprovalsPage<Approval>).data;
    expect(await waiting()).toEqual([]);
    const time = '2026-12-31T10:00:00+05:30';
    await prisma.hrPunch.create({ data: { companyId: of.companyId, employeeId: arun.id, key: randomUUID(), kind: 'IN', time: new Date(time), phoneTime: time, receivedAt: new Date(Date.now() + 1), secondsAgo: 0, timeSure: true, refused: false, marks: [], place: 'AT_SHOP', shopId: of.shop, photo: 'NONE', deviceId: 'd' } });
    expect(await waiting()).toMatchObject([{ date: day.date, day: { first: 'ABSENT', workedMinutes: 0, locked: { changed: true } } }]);
    await as(of, () => days.keep(of.owner, { ...day, reason: 'He only came to say hello' }));
    expect(await waiting()).toEqual([]);
  });

  it('a closed day has changed only until HR keeps it, in the list, in the drawer and in the app alike', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-31') });
    const day = { employeeId: arun.id, date: '2026-12-31' };
    // Decided before the month was closed. When that was, only HR sees.
    await came(arun, day.date, '07:00', '07:10');
    const tapped = await prisma.hrPunch.findMany({ where: { employeeId: arun.id }, select: { id: true } });
    await prisma.hrPunchDecision.createMany({ data: tapped.map(({ id }) => ({ companyId: of.companyId, punchId: id, verdict: 'REJECTED' as const, reason: 'Not you', decidedAt: new Date(), decidedById: of.owner.id })) });
    await as(of, () => changes.correct(of.owner, { days: [day], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Was not here' } as never));
    await lock(of);
    const app = new MyAttendanceService(prisma, {} as never, {} as never);
    const me = { companyId: of.companyId, employeeId: arun.id, userId: arun.userId, deviceId: 'd', timeZone: 'Asia/Kolkata' };
    const changed = async () => [
      ((await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK' }))) as ApprovalsPage<Approval>).data.length > 0,
      (await as(of, () => attendance.ofPerson(of.owner, arun.id, day.date))).day.locked?.changed,
      (await as(of, () => app.load(me, parseDay(day.date), parseDay(day.date), new Date()))).days[0].locked?.changed,
    ];
    const [NO, YES] = [[false, false, false], [true, true, true]];
    const keep = () => as(of, () => days.keep(of.owner, { ...day, reason: 'Sent by a colleague' }));
    expect(await changed()).toEqual(NO);
    await came(arun, day.date, '10:00', '19:00');
    expect(await changed()).toEqual(YES);
    await keep();
    expect(await changed()).toEqual(NO);
    await came(arun, day.date, '20:00', '20:10');
    expect(await changed()).toEqual(YES);
    await keep();
    expect(await changed()).toEqual(NO);
  });

  it('what came for days closed long ago is read by the month, not by the person', async () => {
    const of = await company();
    const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
    await lock(of);
    at('2027-02-05T10:00');
    await lock(of, '2027-01');
    // Both months can no longer change by now.
    at('2027-03-05T10:00');
    const waiting = async () => {
      let lines: string[] = [];
      const cost = await queries.of(async () => {
        const { data } = (await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK', take: 100 }))) as ApprovalsPage<Approval>;
        lines = data.map(({ name, date, day }) => `${name} ${date} ${day?.workedMinutes}`).sort();
      });
      return { lines, cost };
    };
    for (const day of ['2026-12-30', '2027-01-27']) await came(arun, day, '10:00', '19:00');
    // The first call also reads what stays in memory after it.
    await waiting();
    const one = await waiting();
    expect(one.lines).toEqual(['Arun 2026-12-30 0', 'Arun 2027-01-27 0']);
    for (const day of ['2026-12-30', '2027-01-27']) await came(bala, day, '10:00', '19:00');
    expect(await waiting()).toEqual({ lines: ['Arun 2026-12-30 0', 'Arun 2027-01-27 0', 'Bala 2026-12-30 0', 'Bala 2027-01-27 0'], cost: one.cost });
  });

  it('somebody with days in no copy holds up the next month, by name, and is closed as the days are', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    await prisma.employee.update({ where: { id: arun.id }, data: { exitDate: parseDay('2026-12-10') } });
    await lock(of);
    await prisma.employee.update({ where: { id: arun.id }, data: { exitDate: parseDay('2026-12-20') } });
    const kala = await hire(of, 'Kala', { way: 'PHONE', joiningDate: parseDay('2026-12-15') });
    at('2027-02-05T10:00');
    const text = expect.stringMatching(/^Arun \(E-\d+\) has days in December 2026 that are not closed, and 1 more person has such days\. Close them with "Close one person"\.$/);
    expect(await as(of, () => months.list(of.owner))).toMatchObject([{ month: '2027-02', notClosed: null }, { month: '2027-01', notClosed: null, whyNotLock: { code: 'EARLIER_MONTH', text } }, { month: '2026-12', notClosed: text }]);
    // Kala never checked in, and nobody can settle a day of December any more.
    for (const who of [arun, kala]) expect(await as(of, () => months.lockPerson(of.owner, who.id, { key: randomUUID() }))).toEqual({ months: ['2026-12'] });
    expect(await as(of, () => payDays(prisma, of.companyId, arun.id, parseDay('2026-12-01'), 'LOCKED'))).toHaveLength(20);
    const [, january, december] = await as(of, () => months.list(of.owner));
    expect([january.whyNotLock?.code, december.notClosed]).toEqual([expect.not.stringMatching('EARLIER_MONTH'), null]);
  });

  it('days of somebody added late that nobody settled count as HR says, never by themselves as paid', async () => {
    const of = await company();
    await hire(of, 'Arun');
    await lock(of);
    // Nobody gave them a shift.
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name: 'Bala', shopId: of.shop, joiningDate: parseDay('2026-12-29') } });
    at('2027-02-05T10:00');
    const close = (more: object = {}) => as(of, () => months.lockPerson(of.owner, id, { key: randomUUID(), ...more }));
    await expect(close()).rejects.toMatchObject({ response: { code: 'DAYS_NOT_SETTLED', message: 'Nobody settled 3 days of this person, the first on 29 December 2026, and they can no longer change. Say how they count.', details: { days: ['2026-12-29', '2026-12-30', '2026-12-31'] } } });
    expect(await prisma.hrMonthLock.count({ where: { employeeId: id } })).toBe(0);
    expect(await close({ unsettled: 'ABSENT' })).toEqual({ months: ['2026-12'] });
    const pay = await as(of, () => payDays(prisma, of.companyId, id, parseDay('2026-12-01'), 'LOCKED'));
    expect(pay.map(({ absentHalves, unpaidHalfMinutes }) => [absentHalves, unpaidHalfMinutes])).toEqual([[2, 480], [2, 480], [2, 480]]);
    // Nothing has changed since: HR has only said how these days count.
    expect(((await as(of, () => approvals.list(of.owner, { kind: 'AFTER_LOCK' }))) as ApprovalsPage<Approval>).data).toEqual([]);
  });

  it('a paid day from before attendance began needs both halves, and a day back as it was has its numbers again', async () => {
    const of = await company();
    await prisma.hrShopRules.updateMany({ where: { companyId: of.companyId }, data: { attendanceFrom: parseDay('2026-12-15') } });
    const arun = await hire(of, 'Arun');
    await lock(of);
    await run(of, 'PAID');
    const change = (date: string, more: object) => as(of, () => days.changePaid(of.owner, { employeeId: arun.id, date, reason: 'Said so', ...more }));
    expect(await refusal(change('2026-12-10', { first: 'ABSENT' }))).toBe('409 BOTH_HALVES');
    expect((await change('2026-12-10', { first: 'ABSENT', second: 'PRESENT' })).after).toMatchObject({ unpaidHalfMinutes: 240 });
    const { before } = await change('2026-12-16', { second: 'ABSENT' });
    expect((await change('2026-12-16', { second: 'PRESENT' })).after).toEqual(before);
    // What is true of the job is entered for a paid month too, but not for one that can be opened again.
    const closed = (isPaidFine: boolean) => as(of, () => closedMonth(prisma, of.companyId, [arun.id], [{ from: parseDay('2026-12-16'), to: null }], { isPaidFine }));
    expect([(await closed(false))?.isPaid, await closed(true)]).toEqual([true, null]);
    await prisma.payrollRun.updateMany({ where: { companyId: of.companyId }, data: { status: 'DRAFT' } });
    expect((await closed(true))?.month).toBe('2026-12-01');
  });

  it('days closed for one person alone stay unpaid, and hold up nothing else', async () => {
    const of = await company();
    at('2026-12-12T10:00');
    const ravi = await hire(of, 'Ravi');
    const typeId = await casual(of);
    const onLeave = (from: string, to: string) => as(of, () => leave.record(of.owner, { employeeIds: [ravi.id], typeId, from, to, part: 'WHOLE', key: randomUUID(), reason: 'Home' } as never));
    // 4.5 days are there for the five.
    await onLeave('2026-12-14', '2026-12-18');
    const away = async (date: string) => (await as(of, () => permissions.record(of.owner, { employeeId: ravi.id, date, from: '16:00', to: '17:00', key: randomUUID(), reason: 'Bank' }))).id!;
    await away('2026-12-03');
    const [coming, third] = [await away('2026-12-28'), await away('2026-12-10')];
    const lastDay = (day: string) => prisma.employee.update({ where: { id: ravi.id }, data: { exitDate: parseDay(day) } });
    await lastDay('2026-12-20');
    at('2026-12-21T10:00');
    expect(await as(of, () => months.lockPerson(of.owner, ravi.id, { key: randomUUID() }))).toEqual({ months: ['2026-12'] });
    await lastDay('2026-12-31');
    // Two days more, from before the closed ones: nobody can enter that any more.
    await prisma.hrLeaveLine.create({ data: { companyId: of.companyId, employeeId: ravi.id, typeId, day: parseDay('2026-11-01'), days: 2, kind: 'ADJUSTED', reason: 'Test', enteredById: of.owner.id, enteredAt: new Date() } });

    expect((await onLeave('2026-12-29', '2026-12-29')).done).toBe(1);
    expect(await prisma.hrLeaveDay.count({ where: { employeeId: ravi.id, date: parseDay('2026-12-18'), paid: false } })).toBe(1);
    await as(of, () => permissions.cancel(of.owner, coming, { reason: 'Not needed' }));
    expect(await prisma.hrPermissionRequest.findUniqueOrThrow({ where: { requestId: third } })).toMatchObject({ monthUsed: true, paidMinutes: 0 });
  });

  it('the week over the end of a month has the closed days as they were closed', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-27') });
    for (const day of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']) await came(arun, day, '10:00', '19:00', { prompt: true });
    expect(await as(of, () => months.whatIsOpen(of.owner, '2026-12', {}))).toMatchObject({ counts: {}, lines: [] });
    expect((await lock(of)).status).toBe('LOCKED');
    // Eight hours of the free Sunday, which HR leaves out of the closed month.
    await came(arun, '2026-12-27', '10:00', '18:00');
    const { theirs, view } = await as(of, async () => (await loadExtra(prisma, { companyId: of.companyId, employeeIds: [arun.id], from: parseDay('2027-01-01'), to: parseDay('2027-01-03'), clock: await openClock(prisma, of.companyId, new Date(), 'Asia/Kolkata') })).get(arun.id)!);
    expect(theirs.days.find(({ date }) => date === '2026-12-27')?.workedMinutes).toBe(480);
    expect(foundOn(view, '2027-01-02', 'WEEK')).toBe(0);
  });

  it('and with what HR changed after the month was paid; nothing that comes later opens a closed day of it', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-27') });
    await came(arun, '2026-12-27', '10:00', '18:00', { prompt: true });
    for (const day of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']) await came(arun, day, '10:00', '19:00', { prompt: true });
    await lock(of);
    const found = () => as(of, async () => {
      const asked = { companyId: of.companyId, employeeIds: [arun.id], from: parseDay('2027-01-01'), to: parseDay('2027-01-03'), clock: await openClock(prisma, of.companyId, new Date(), 'Asia/Kolkata') };
      return foundOn((await loadExtra(prisma, asked)).get(arun.id)!.view, '2027-01-02', 'WEEK');
    });
    expect(await found()).toBe(480);
    // One that was refused makes a day wait for HR as long as it is open.
    await came(arun, '2026-12-31', '19:30', '19:40', { refused: true });
    expect(await found()).toBe(480);
    await run(of, 'PAID');
    await as(of, () => days.changePaid(of.owner, { employeeId: arun.id, date: '2026-12-30', first: 'ABSENT', second: 'ABSENT', reason: 'Somebody else checked in' }));
    expect(await found()).toBe(0);
  });

  it('a paid day that goes back to its closed halves has its late minutes again', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun', { way: 'PHONE', joiningDate: parseDay('2026-12-31') });
    await came(arun, '2026-12-31', '10:40', '19:00', { prompt: true });
    await lock(of);
    await run(of, 'PAID');
    const change = (first: 'PRESENT' | 'ABSENT') => as(of, () => days.changePaid(of.owner, { employeeId: arun.id, date: '2026-12-31', first, reason: 'Said so' }));
    const { before, after } = await change('ABSENT');
    expect([before.missedMinutes, after.missedMinutes, after.unpaidHalfMinutes]).toEqual([40, 0, 240]);
    expect((await change('PRESENT')).after).toEqual(before);
  });

  it('one person stays closed while their pay is in review', async () => {
    const of = await company();
    const bala = await hire(of, 'Bala');
    await prisma.employee.update({ where: { id: bala.id }, data: { exitDate: parseDay('2026-12-10') } });
    await as(of, () => months.lockPerson(of.owner, bala.id, { key: randomUUID() }));
    const { id } = await run(of, 'REVIEW');
    await payIn(bala, id);
    const reopen = () => as(of, () => months.reopenPerson(of.owner, bala.id, { version: 1, reason: 'Wrong day' }));
    expect(await refusal(reopen())).toBe('409 RUN_NOT_DRAFT');
    await prisma.payrollRun.update({ where: { id }, data: { status: 'DRAFT' } });
    expect(await refusal(reopen())).toBe('done');
  });

  it('a month stays closed while an own run of the Owner uses its days, and nobody else reads that there is one', async () => {
    const of = await company();
    await hire(of, 'Arun');
    const hr = await hrOf(of);
    const { version } = await lock(of);
    const seenBy = async (user: RequestUser) => (await as(of, () => months.list(user))).find(({ month }) => month === '2026-12')!;
    const reopen = (user: RequestUser) => answerTo(as(of, () => months.reopen(user, '2026-12', { version: version!, reason: 'One day was wrong' })));
    const withoutRuns = await seenBy(hr);
    expect(withoutRuns).toMatchObject({ status: 'LOCKED', run: null, whyNotReopen: null });
    const { id: own } = await run(of, 'REVIEW', true);
    expect(await seenBy(hr)).toEqual(withoutRuns);
    expect(await seenBy(of.owner)).toMatchObject({ status: 'LOCKED', run: 'REVIEW', whyNotReopen: { code: 'RUN_NOT_DRAFT', text: OWN_RUN } });
    expect(await reopen(hr)).toEqual(ONLY_THE_OWNER);
    expect(await reopen(of.owner)).toMatchObject({ status: 409, code: 'RUN_NOT_DRAFT', message: OWN_RUN });

    // The payroll of everybody else counts for both as before, and comes first.
    const { id: ofHr } = await run(of, 'DRAFT');
    expect([(await seenBy(hr)).run, (await seenBy(of.owner)).run]).toEqual(['DRAFT', 'REVIEW']);
    await prisma.payrollRun.update({ where: { id: ofHr }, data: { status: 'REVIEW' } });
    const inReview = { code: 'RUN_NOT_DRAFT', text: 'The payroll of this month is in review or approved. Send it back first.' };
    for (const user of [hr, of.owner]) {
      expect(await seenBy(user)).toMatchObject({ run: 'REVIEW', whyNotReopen: inReview });
      expect(await reopen(user)).toMatchObject({ status: 409, code: 'RUN_NOT_DRAFT', message: inReview.text });
    }

    await prisma.payrollRun.updateMany({ where: { id: { in: [own, ofHr] } }, data: { status: 'DRAFT' } });
    expect(await reopen(hr)).toBe('done');
    // Nothing that was refused has left a line.
    const told = JSON.stringify([
      await prisma.auditLog.findMany({ where: { companyId: of.companyId, entityType: 'HR_MONTH' }, select: { newValues: true } }), await prisma.hrHistory.findMany({ where: { companyId: of.companyId, action: 'MONTH_REOPENED' }, select: { changes: true, reason: true } }),
    ]);
    expect(told).toMatch(/MONTH_REOPENED/);
    expect(told).not.toMatch(/own|OWNER/i);
  });

  it('a month stays closed while the run of a later one pays it for somebody, and the refusal names that run', async () => {
    const of = await company();
    const [arun, bala, chitra] = [await hire(of, 'Arun'), await hire(of, 'Bala'), await hire(of, 'Chitra')];
    const hr = await hrOf(of);
    await prisma.employee.update({ where: { id: bala.id }, data: { exitDate: parseDay('2026-12-10') } });
    await as(of, () => months.lockPerson(of.owner, bala.id, { key: randomUUID() }));
    const { version } = await lock(of);
    const seenBy = async (user: RequestUser) => (await as(of, () => months.list(user))).find(({ month }) => month === '2026-12')!;
    const reopen = (user: RequestUser) => answerTo(as(of, () => months.reopen(user, '2026-12', { version: version!, reason: 'One day was wrong' })));
    const reopenBala = (user: RequestUser) => answerTo(as(of, () => months.reopenPerson(user, bala.id, { reason: 'Wrong day' })));
    // Both were left out of December, whose own run is a draft again.
    await run(of, 'DRAFT');
    const { id: january } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'REVIEW' } });
    for (const person of [arun, bala]) await payIn(person, january);
    const text = 'The payroll of January 2027 pays days of December 2026, and is in review or approved. Send it back first.';
    for (const user of [hr, of.owner]) {
      expect(await seenBy(user)).toMatchObject({ run: 'DRAFT', whyNotReopen: { code: 'RUN_NOT_DRAFT', text } });
      for (const step of [reopen, reopenBala]) expect(await step(user)).toMatchObject({ status: 409, code: 'RUN_NOT_DRAFT', message: text });
    }
    // Of one of the Owner's nobody else hears.
    await prisma.payrollRun.update({ where: { id: january }, data: { ownerOnly: true } });
    const own = 'Your own run for January 2027 is in review or approved. Send it back first.';
    expect([(await seenBy(hr)).whyNotReopen, (await seenBy(of.owner)).whyNotReopen]).toEqual([null, { code: 'RUN_NOT_DRAFT', text: own }]);
    for (const step of [reopen, reopenBala]) {
      expect(await step(hr)).toEqual(ONLY_THE_OWNER);
      expect(await step(of.owner)).toMatchObject({ status: 409, message: own });
    }
    // A run that is paid never goes back, so nobody is told to send it back.
    const paidBy = (run: string) => ({ code: 'MONTH_PAID', text: `Days of December 2026 are paid by ${run} for January 2027, so December 2026 stays closed.${run === 'the payroll' ? ' Change single days of the people it paid instead.' : ''}` });
    // Closed with the others, and in no run.
    const change = (user: RequestUser, { id: employeeId }: Person) => refusal(as(of, () => days.changePaid(user, { employeeId, date: '2026-12-09', second: 'UNPAID_LEAVE', reason: 'Was not here', preview: true })));
    await prisma.payrollRun.update({ where: { id: january }, data: { status: 'PAID' } });
    expect([(await seenBy(hr)).whyNotReopen, (await seenBy(of.owner)).whyNotReopen]).toEqual([null, paidBy('your own run')]);
    for (const step of [reopen, reopenBala]) {
      expect(await step(hr)).toEqual(ONLY_THE_OWNER);
      expect(await step(of.owner)).toMatchObject({ status: 409, code: 'MONTH_PAID', message: paidBy('your own run').text });
    }
    expect([await change(hr, arun), await change(of.owner, arun)]).toEqual(['409 MONTH_NOT_PAID', '409 MONTH_NOT_PAID']);
    expect([(await seenBy(hr)).canChangePaidDays, (await seenBy(of.owner)).canChangePaidDays]).toEqual([false, false]);
    // The Owner is told what is left to do; to others it is a month that is not paid.
    const answer = (user: RequestUser, { id: employeeId }: Person) => answerTo(as(of, () => days.changePaid(user, { employeeId, date: '2026-12-09', second: 'UNPAID_LEAVE', reason: 'Was not here' })));
    const stays = 'December 2026 is closed, and paid to others already, so it stays closed. Once this person is paid for it too, the day can be changed under Month close.';
    expect(await answer(of.owner, arun)).toMatchObject({ code: 'MONTH_NOT_PAID', message: 'Your own run has paid December 2026 to this person, so the closed day stays. Type the difference on the next payslip.' });
    expect(await answer(of.owner, chitra)).toMatchObject({ code: 'MONTH_NOT_PAID', message: stays });
    for (const person of [arun, chitra]) expect(await answer(hr, person)).toMatchObject({ code: 'MONTH_NOT_PAID', message: 'This month is not paid. Open it again, and change the day itself.' });
    await prisma.payrollRun.update({ where: { id: january }, data: { ownerOnly: false } });
    for (const user of [hr, of.owner]) {
      expect(await seenBy(user)).toMatchObject({ run: 'DRAFT', status: 'LOCKED', whyNotReopen: paidBy('the payroll') });
      for (const step of [reopen, reopenBala]) expect(await step(user)).toMatchObject({ status: 409, code: 'MONTH_PAID', message: paidBy('the payroll').text });
    }
    expect([await change(hr, arun), await change(hr, bala), await change(hr, chitra)]).toEqual(['done', 'done', '409 MONTH_NOT_PAID']);
    expect([(await seenBy(hr)).canChangePaidDays, (await seenBy(of.owner)).canChangePaidDays]).toEqual([true, true]);
    // Not paid yet, and the month stays closed: one answer that says when her day can be put right.
    for (const user of [hr, of.owner]) expect(await answer(user, chitra)).toMatchObject({ code: 'MONTH_NOT_PAID', message: stays });
    const closedFor = async (whose: string[] | 'EVERYBODY') => (await as(of, () => closedMonth(prisma, of.companyId, whose, [{ from: parseDay('2026-12-09'), to: parseDay('2026-12-09') }])))?.isPaid;
    expect([await closedFor([arun.id]), await closedFor([chitra.id]), await closedFor('EVERYBODY')]).toEqual([true, false, true]);
    // Approved, it counts as soon as somebody was paid from it.
    await prisma.payrollRun.update({ where: { id: january }, data: { status: 'APPROVED' } });
    expect([(await seenBy(hr)).whyNotReopen, await change(hr, arun)]).toEqual([{ code: 'RUN_NOT_DRAFT', text }, '409 MONTH_NOT_PAID']);
    await payOut(bala, january);
    expect([(await seenBy(hr)).whyNotReopen, await change(hr, arun)]).toEqual([paidBy('the payroll'), 'done']);
    await prisma.payrollRun.update({ where: { id: january }, data: { status: 'DRAFT' } });
    expect(await reopen(hr)).toBe('done');
  });

  it('a month stays closed as paid once its approved run has paid somebody, until that was a mistake', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    const hr = await hrOf(of);
    const { version } = await lock(of);
    const seen = async () => (await as(of, () => months.list(hr))).find(({ month }) => month === '2026-12')!;
    const reopen = () => answerTo(as(of, () => months.reopen(hr, '2026-12', { version: version!, reason: 'One day was wrong' })));
    const change = () => refusal(as(of, () => days.changePaid(hr, { employeeId: arun.id, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here', preview: true })));
    const { id } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL', status: 'APPROVED' } });
    await payIn(arun, id);
    const approved = { status: 'LOCKED', run: 'APPROVED', whyNotReopen: { code: 'RUN_NOT_DRAFT', text: 'The payroll of this month is in review or approved. Send it back first.' } };
    expect([await seen(), await change()]).toMatchObject([approved, '409 MONTH_NOT_PAID']);
    const { id: paymentId } = await payOut(arun, id);
    const paid = { code: 'MONTH_PAID', text: 'This month is paid, so it stays closed. Change single days of it instead.' };
    expect([await seen(), await change()]).toMatchObject([{ status: 'PAID', run: 'PAID', whyNotReopen: paid }, 'done']);
    expect(await reopen()).toMatchObject({ status: 409, code: 'MONTH_PAID', message: paid.text });
    await prisma.hrPayment.update({ where: { id: paymentId }, data: { state: 'MISTAKE', undoneOn: parseDay('2027-01-05'), reason: 'Not paid' } });
    expect([await seen(), await change()]).toMatchObject([approved, '409 MONTH_NOT_PAID']);
  });

  it('a month that a later payroll has paid keeps its paid days when the next month is closed too, and lists what was changed', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    const hr = await hrOf(of);
    await lock(of);
    const { id: january } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED' } });
    await payIn(arun, january);
    await payOut(arun, january);
    at('2027-02-05T10:00');
    await lock(of, '2027-01');
    const seen = async () => (await as(of, () => months.list(hr))).filter(({ month }) => month < '2027-02').map(({ month, status, whyNotReopen, canChangePaidDays }) => [month, status, whyNotReopen?.code, canChangePaidDays]);
    expect(await seen()).toEqual([['2027-01', 'PAID', 'MONTH_PAID', true], ['2026-12', 'LOCKED', 'MONTH_PAID', true]]);
    await as(of, () => days.changePaid(hr, { employeeId: arun.id, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here' }));
    expect(await as(of, () => days.people(hr, '2026-12', {}))).toMatchObject([{ employeeId: arun.id, paidDays: [{ date: '2026-12-16', second: 'UNPAID_LEAVE' }] }]);
    // Twelve months later nothing of it changes any more.
    at('2028-01-05T10:00');
    expect((await seen()).at(-1)).toEqual(['2026-12', 'LOCKED', 'MONTH_PAID', false]);
  });

  it('a change of a paid day does not count any more once the month was opened and closed again', async () => {
    const of = await company();
    const arun = await hire(of, 'Arun');
    const { version } = await lock(of);
    const { id } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL', status: 'APPROVED' } });
    await payIn(arun, id);
    const { id: paymentId } = await payOut(arun, id);
    const change = () => as(of, () => days.changePaid(of.owner, { employeeId: arun.id, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here' }));
    const counted = async () => [(await as(of, () => payDays(prisma, of.companyId, arun.id, parseDay('2026-12-01'), 'NOW')))[15].unpaidHalves, (await as(of, () => days.people(of.owner, '2026-12', {})))[0].paidDays.length];
    await change();
    expect(await counted()).toEqual([1, 1]);
    // The payment was a mistake, so the run goes back and the month is opened.
    await prisma.hrPayment.update({ where: { id: paymentId }, data: { state: 'MISTAKE', undoneOn: parseDay('2027-01-05'), reason: 'Not paid' } });
    await prisma.payrollRun.update({ where: { id }, data: { status: 'DRAFT' } });
    at('2027-01-05T11:00');
    await as(of, () => months.reopen(of.owner, '2026-12', { version: version!, reason: 'One day was wrong' }));
    await lock(of);
    expect(await counted()).toEqual([0, 0]);
    await prisma.payrollRun.update({ where: { id }, data: { status: 'PAID' } });
    expect(await counted()).toEqual([0, 0]);
    await change();
    expect(await counted()).toEqual([1, 1]);
  });

  it('others are told nothing of a run in which everybody is hidden from them, nor of what a later one has paid to somebody hidden', async () => {
    const of = await company();
    const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
    const hr = await hrOf(of);
    const { version } = await lock(of);
    const seenBy = async (user: RequestUser) => (await as(of, () => months.list(user))).find(({ month }) => month === '2026-12')!;
    const reopen = (user: RequestUser) => answerTo(as(of, () => months.reopen(user, '2026-12', { version: version!, reason: 'One day was wrong' })));
    const withoutRuns = await seenBy(hr);
    await prisma.employee.update({ where: { id: arun.id }, data: { payHiddenAt: new Date() } });
    const nothing = async () => {
      expect(await seenBy(hr)).toEqual(withoutRuns);
      expect(await reopen(hr)).toEqual(ONLY_THE_OWNER);
    };
    const { id: december } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL', status: 'APPROVED' } });
    await payIn(arun, december);
    await nothing();
    expect(await seenBy(of.owner)).toMatchObject({ run: 'APPROVED', whyNotReopen: { code: 'RUN_NOT_DRAFT' } });
    await payOut(arun, december);
    await nothing();
    expect(await seenBy(of.owner)).toMatchObject({ run: 'PAID', status: 'PAID', canChangePaidDays: true });
    // Nor by what is said of a single day.
    const change = (user: RequestUser, { id: employeeId }: Person) => answerTo(as(of, () => days.changePaid(user, { employeeId, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here', preview: true })));
    const saidOf = async ({ id }: Person) => closedSentence((await as(of, () => closedMonth(prisma, of.companyId, [id], [{ from: parseDay('2026-12-16'), to: parseDay('2026-12-16') }])))!);
    for (const person of [arun, bala]) expect([await saidOf(person), await change(hr, person)]).toEqual(['December 2026 is closed. Only the Owner can open this month again now.', ONLY_THE_OWNER]);
    expect(await change(of.owner, arun)).toBe('done');

    // January is there for everybody, because it has the pay of Bala. That it paid December to Arun is for the Owner.
    await prisma.payrollRun.delete({ where: { id: december } });
    const { id: january } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'PAID' } });
    await prisma.payslip.create({ data: { runId: january, companyId: of.companyId, employeeId: bala.id, forYear: 2027, forMonth: 1, holdsMonth: parseDay('2027-01-01') } });
    await payIn(arun, january);
    await nothing();
    expect(await seenBy(of.owner)).toMatchObject({ run: null, whyNotReopen: { code: 'MONTH_PAID' }, canChangePaidDays: true });
    expect([await saidOf(arun), await saidOf(bala)]).toEqual(['December 2026 is closed. Only the Owner can open this month again now.', 'December 2026 is closed. Open the month again first, under Month close.']);
    expect([await change(hr, arun), await change(of.owner, arun)]).toEqual([ONLY_THE_OWNER, 'done']);
    // Bala is not paid for December, and the Owner knows why it stays closed.
    expect(await change(of.owner, bala)).toMatchObject({ message: 'December 2026 is closed, and paid to others already, so it stays closed. Once this person is paid for it too, the day can be changed under Month close.' });
    expect(await change(hr, bala)).toMatchObject({ message: 'This month is not paid. Open it again, and change the day itself.' });
  });

  it('a last pay that is paid closes the month for the person who left, and for nobody else', async () => {
    const of = await company();
    const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
    const hr = await hrOf(of);
    const { version } = await lock(of);
    const { id: last } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL', type: 'LEAVER', lastDay: parseDay('2026-12-31'), status: 'PAID' } });
    await payIn(arun, last);
    const closedFor = (whose: string[] | 'EVERYBODY') => as(of, () => closedMonth(prisma, of.companyId, whose, [{ from: parseDay('2026-12-16'), to: parseDay('2026-12-16') }]));
    expect(await closedFor([arun.id])).toMatchObject({ isPaid: true, onlyOwnerKnows: false });
    expect(await closedFor([bala.id])).toMatchObject({ isPaid: false, isPaidToOthers: false, isPaidToAnybody: false, isPaidByOwnRun: false });
    expect(await closedFor('EVERYBODY')).toMatchObject({ isPaid: false });
    const change = (user: RequestUser, { id: employeeId }: Person) => answerTo(as(of, () => days.changePaid(user, { employeeId, date: '2026-12-16', second: 'UNPAID_LEAVE', reason: 'Was not here', preview: true })));
    for (const user of [hr, of.owner]) {
      expect(await change(user, arun)).toBe('done');
      expect(await change(user, bala)).toMatchObject({ code: 'MONTH_NOT_PAID', message: 'This month is not paid. Open it again, and change the day itself.' });
      expect((await as(of, () => months.list(user))).find(({ month }) => month === '2026-12')).toMatchObject({ status: 'LOCKED', run: null, whyNotReopen: null });
    }
    // The last pay of somebody hidden is the Owner's to know.
    await prisma.employee.update({ where: { id: arun.id }, data: { payHiddenAt: new Date() } });
    expect(await closedFor([arun.id])).toMatchObject({ isPaid: true, onlyOwnerKnows: true });
    expect([await change(hr, arun), await change(of.owner, arun)]).toEqual([ONLY_THE_OWNER, 'done']);
    expect(await answerTo(as(of, () => months.reopen(hr, '2026-12', { version: version!, reason: 'One day of Bala was wrong' })))).toBe('done');
  });

  it('a last pay that also pays the month before closes that one for nobody else either', async () => {
    const of = await company();
    const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
    const hr = await hrOf(of);
    const { version } = await lock(of);
    // The run of December is still to come, and the last pay in January has December of Arun.
    await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL' } });
    const { id: last } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', type: 'LEAVER', lastDay: parseDay('2027-01-03'), status: 'PAID' } });
    await payIn(arun, last);
    const closedFor = (whose: string[] | 'EVERYBODY') => as(of, () => closedMonth(prisma, of.companyId, whose, [{ from: parseDay('2026-12-16'), to: parseDay('2026-12-16') }]));
    expect(await closedFor([arun.id])).toMatchObject({ isPaid: true });
    expect(await closedFor([bala.id])).toMatchObject({ isPaid: false, isPaidToOthers: false, isPaidToAnybody: false });
    expect(await closedFor('EVERYBODY')).toMatchObject({ isPaid: false });
    for (const user of [hr, of.owner]) expect((await as(of, () => months.list(user))).find(({ month }) => month === '2026-12')).toMatchObject({ status: 'LOCKED', whyNotReopen: null, canChangePaidDays: false });
    expect(await answerTo(as(of, () => months.reopen(hr, '2026-12', { version: version!, reason: 'One day of Bala was wrong' })))).toBe('done');
  });

  // Not it.each, as above.
  for (const [ownerOnly, status] of [[false, 'REVIEW'], [false, 'PAID'], [true, 'APPROVED']] as const) {
    it(`a month that is opened again stays closed for whoever has a last pay in it (${ownerOnly ? 'of the Owner, ' : ''}${status})`, async () => {
      const of = await company();
      const [arun, bala] = [await hire(of, 'Arun'), await hire(of, 'Bala')];
      const hr = await hrOf(of);
      const { version } = await lock(of);
      const { id: last } = await prisma.payrollRun.create({ data: { companyId: of.companyId, periodYear: 2026, periodMonth: 12, method: 'FULL', type: 'LEAVER', lastDay: parseDay('2026-12-31'), status, ownerOnly } });
      await payIn(arun, last);
      const copiesOf = ({ id }: Person) => prisma.hrLockedDay.groupBy({ by: ['standing'], where: { employeeId: id }, _count: { _all: true }, orderBy: { standing: 'asc' } }).then((rows) => rows.map(({ standing, _count }) => [standing, _count._all]));
      const absent = async ({ id: employeeId }: Person) =>
        (await as(of, () => changes.correct(hr, { days: [{ employeeId, date: '2026-12-10' }], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Was not here' } as never))).results[0];

      // Nothing in the answer says that a run stands behind it.
      const { status: now, whyNotLock, run: shown, closedAlone } = await as(of, () => months.reopen(hr, '2026-12', { version: version!, reason: 'One day of Bala was wrong' }));
      expect({ now, whyNotLock, shown, closedAlone }).toEqual({ now: 'OPEN', whyNotLock: null, shown: null, closedAlone: 1 });
      expect([await copiesOf(arun), await copiesOf(bala)]).toEqual([[[true, 31]], [[false, 31]]]);
      expect(await absent(bala)).toMatchObject({ ok: true });
      const refused = await absent(arun);
      expect(refused).toMatchObject({ ok: false, problem: expect.stringMatching(/^December 2026 is closed/) });
      if (ownerOnly) expect(refused).toMatchObject({ problem: 'December 2026 is closed. Open the month again first, under Month close.' });
      const reopenArun = (user: RequestUser) => answerTo(as(of, () => months.reopenPerson(user, arun.id, { reason: 'Wrong day' })));
      if (ownerOnly) expect(await reopenArun(hr)).toEqual(ONLY_THE_OWNER);
      else expect(await reopenArun(hr)).toMatchObject({ status: 409 });
      expect(await reopenArun(of.owner)).toMatchObject({ status: 409 });

      expect((await lock(of)).status).toBe('LOCKED');
      expect([await copiesOf(arun), await copiesOf(bala)]).toEqual([[[true, 31]], [[false, 31], [true, 31]]]);
      const halves = async ({ id }: Person) => (await as(of, () => payDays(prisma, of.companyId, id, parseDay('2026-12-01'), 'NOW')))[9].absentHalves;
      expect([await halves(arun), await halves(bala)]).toEqual([0, 2]);
    });
  }

  it('one person stays closed only for a run with a payslip of theirs', async () => {
    const of = await company();
    const [bala, chitra] = [await hire(of, 'Bala'), await hire(of, 'Chitra')];
    const hr = await hrOf(of);
    await prisma.employee.updateMany({ where: { id: { in: [bala.id, chitra.id] } }, data: { exitDate: parseDay('2026-12-10') } });
    const close = ({ id }: Person) => as(of, () => months.lockPerson(of.owner, id, { key: randomUUID() }));
    for (const person of [bala, chitra]) await close(person);
    const [own, ofHr] = [await run(of, 'REVIEW', true), await run(of, 'REVIEW')];
    await payIn(bala, own.id);
    const reopen = (user: RequestUser, { id }: Person) => answerTo(as(of, () => months.reopenPerson(user, id, { reason: 'Wrong day' })));
    expect(await reopen(hr, bala)).toEqual(ONLY_THE_OWNER);
    expect(await reopen(of.owner, bala)).toMatchObject({ status: 409, code: 'RUN_NOT_DRAFT', message: OWN_RUN });
    // She is in neither run.
    expect(await reopen(hr, chitra)).toBe('done');
    await close(chitra);
    await payIn(chitra, ofHr.id);
    expect(await reopen(hr, chitra)).toMatchObject({ status: 409, code: 'RUN_NOT_DRAFT', message: 'The payroll of this month is in review or approved. Send it back first.' });
    await prisma.payrollRun.update({ where: { id: own.id }, data: { status: 'DRAFT' } });
    expect(await reopen(hr, bala)).toBe('done');
  });

  it('nobody of another company sees or closes it', async () => {
    const [one, other] = [await company(), await company()];
    const arun = await hire(one, 'Arun');
    await lock(one);
    expect(await list(other)).toEqual([['2027-01', 'OPEN', 'TOO_EARLY', 'NOT_LOCKED'], ['2026-12', 'OPEN', null, 'NOT_LOCKED']]);
    expect(await refusal(as(other, () => months.lockPerson(other.owner, arun.id, { key: randomUUID() })))).toBe('404 NOT_FOUND');
  });
});
