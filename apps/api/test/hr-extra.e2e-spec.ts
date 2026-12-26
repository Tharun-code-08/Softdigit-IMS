import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { lockEmployee } from '../src/common/auth/staff-phones';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { DecidedDto } from '../src/modules/attendance/approvals.dto';
import { ApprovalsService, type Approval, type ApprovalsPage } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { ExtraChangesService } from '../src/modules/attendance/extra-changes.service';
import type { ConfirmExtraDto, HolidayWorkToSetDto, ListExtraDto } from '../src/modules/attendance/extra.dto';
import { ExtraService } from '../src/modules/attendance/extra.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { LeaveListsService } from '../src/modules/hr-leave/leave-lists.service';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** 10 January 2027 is a Sunday, the 16th a Saturday. */
const full = (day: string) => `2027-01-${day}`;
const date = (day: string) => new Date(full(day));
/** "14 09:00" by the clocks in India. */
const india = (text: string) => new Date(`2027-01-${text.replace(' ', 'T')}:00+05:30`);
const MIGRATION = join(__dirname, '../prisma/migrations/20270727000000_hr_extra_time/migration.sql');

/** Extra time and work on holidays on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Extra time (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let extra: ExtraService;
  let changes: ExtraChangesService;
  let approvals: ApprovalsService;
  let attendance: AttendanceService;
  let corrections: AttendanceChangesService;
  let history: HrHistoryService;
  let roster: RosterService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let leave: LeaveRequestsService;
  let leaveLists: LeaveListsService;
  let leaveTypes: LeaveTypesService;
  let roles: Record<string, string>;
  let queries: ReturnType<typeof countQueries>;
  /** Companies without the switch of this part. */
  const switchedOff = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { hr: RequestUser; companyId: string; shop: string; day: string; night: string };
  type Worker = { of: Company; id: string };

  const at = (instant: Date) => jest.useFakeTimers({ now: instant, doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const clock = (text: string) => at(india(text));
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>, more: Partial<RequestUser> = {}) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn({ ...of.hr, ...more }));
  };

  /** One shop with attendance from Sunday the 10th, a paid holiday on Thursday the 14th, and two shifts of 8 hours. */
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HX${tag}${n}`, companyName: `Extra ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `HX-${tag}-${n}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hx-${tag.toLowerCase()}-s${n}@example.com` } });
    const { id } = await prisma.user.create({ data: { name: 'The Owner', email: `hx-${tag.toLowerCase()}-${n}@example.com`, passwordHash: 'x', roleId: roles[RoleName.OWNER] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[RoleName.OWNER] } });
    const of: Company = { companyId, shop, day: '', night: '', hr: { id, email: 'owner@example.com', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: ['employee:read', 'employee:write'] } };
    await as(of, (hr) => shops.save(hr, shop, { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: full('10') }));
    of.day = (await as(of, (hr) => shifts.add(hr, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    of.night = (await as(of, (hr) => shifts.add(hr, { name: 'Early', starts: '08:00', ends: '17:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    await prisma.hrHoliday.create({ data: { companyId, date: date('14'), name: 'Pongal', kind: 'FESTIVAL', allShops: true } });
    return of;
  }

  /** People of the shop with the day shift and Sundays off. The name says the order. */
  async function crowd(of: Company, count: number): Promise<Worker[]> {
    const people = Array.from({ length: count }, () => ({ id: randomUUID(), companyId: of.companyId, employeeCode: `C${++seq}`, name: `Worker ${String(seq).padStart(4, '0')}`, shopId: of.shop }));
    await prisma.employee.createMany({ data: people });
    await prisma.hrHomeShop.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shopId: of.shop })) });
    await prisma.hrUsualShift.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shiftId: of.day, weeklyOffs: [0], validFrom: new Date('2026-11-01') })) });
    return people.map(({ id }) => ({ of, id }));
  }
  const worker = async (of: Company) => (await crowd(of, 1))[0];

  type Stay = [day: string, from: string, to: string];
  /** With their photos: a check-in without one waits for HR, and then the day is not settled. */
  const punchesOf = ({ of, id }: Worker, stays: Stay[]): Prisma.HrPunchCreateManyInput[] => stays.flatMap(([day, from, to]) => ([['IN', from], ['OUT', to]] as const).map(([kind, time]) => {
    const moment = india(`${day} ${time}`);
    return { companyId: of.companyId, employeeId: id, key: randomUUID(), kind, secondsAgo: 0, timeSure: true, phoneTime: 'x', deviceId: 'x', time: moment, receivedAt: moment, refused: false, marks: [], place: 'AT_SHOP' as const, photo: 'HERE' as const };
  }));
  const works = async (who: Worker, ...stays: Stay[]) => { await prisma.hrPunch.createMany({ data: punchesOf(who, stays) }); };
  /** 2 hours more on the 11th, 4 hours on the holiday, and 8 on the other days that have a shift. */
  const BUSY: Stay[] = [['11', '09:00', '20:00'], ['12', '09:00', '18:00'], ['13', '09:00', '18:00'], ['14', '09:00', '13:00'], ['15', '09:00', '18:00'], ['16', '09:00', '18:00']];

  const list = (of: Company, more: Partial<ListExtraDto> = {}, by?: Partial<RequestUser>) => as(of, (hr) => extra.list(hr, { month: '2027-01', ...more }), by);
  const lineOf = async (who: Worker, kind: 'EXTRA_TIME' | 'HOLIDAY_WORK' = 'EXTRA_TIME') => (await list(who.of, { kind })).data.filter(({ employeeId }) => employeeId === who.id);
  const item = (who: Worker, more: Partial<ConfirmExtraDto['items'][number]> = {}) => ({ employeeId: who.id, date: full('11'), part: 'DAY' as const, found: 120, minutes: 120, ...more });
  const confirm = (who: Worker, more: Partial<ConfirmExtraDto['items'][number]> = {}, undecided?: boolean, by?: Partial<RequestUser>) => as(who.of, (hr) => changes.confirm(hr, { items: [item(who, more)], undecided }), by);
  const choose = (who: Worker, otherDay: string | null, more: Partial<HolidayWorkToSetDto> = {}, by?: Partial<RequestUser>) =>
    as(who.of, (hr) => changes.choose(hr, { items: [{ employeeId: who.id, date: full('14'), madeBy: 'PERSON', ...(otherDay ? { choice: 'OTHER_DAY', otherDay: full(otherDay) } : { choice: 'DOUBLE_PAY' }), ...more }] }), by);
  const takeBack = (of: Company, id: string, keepDayOff = false, by?: Partial<RequestUser>) => as(of, (hr) => changes.takeBack(hr, id, keepDayOff), by);
  const choiceId = async (who: Worker) => (await prisma.hrHolidayWork.findFirstOrThrow({ where: { employeeId: who.id, takenBackAt: null } })).id;
  const rosterOf = async (who: Worker, day: string) => (await prisma.hrRosterDay.findUnique({ where: { employeeId_date: { employeeId: who.id, date: date(day) } } }))?.shiftId;
  const problems = ({ results }: { results: { problem: string | null }[] }) => results.map(({ problem }) => problem);
  const waiting = async (of: Company, by?: Partial<RequestUser>) => {
    const { data } = (await as(of, (hr) => approvals.list(hr, { take: 100 }), by)) as ApprovalsPage<Approval>;
    return data.filter(({ kind }) => kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK');
  };
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    return [error.getStatus(), (error.getResponse() as { code?: string }).code].filter(Boolean).join(' ');
  });

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (companyId: string, feature: string) => feature === 'hr-month-close' && !switchedOff.has(companyId) } as unknown as FeatureFlagsService;
    const office = new HrOffice(flags);
    extra = new ExtraService(prisma, office);
    changes = new ExtraChangesService(prisma, audit, office);
    approvals = new ApprovalsService(prisma, office, flags, new NoticePeopleService(prisma, audit, office));
    attendance = new AttendanceService(prisma, audit, office);
    corrections = new AttendanceChangesService(prisma, audit, office);
    history = new HrHistoryService(prisma, office);
    roster = new RosterService(prisma, audit, office);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    leave = new LeaveRequestsService(prisma, audit);
    leaveLists = new LeaveListsService(prisma);
    leaveTypes = new LeaveTypesService(prisma, audit);
  });
  beforeEach(() => { clock('25 12:00'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  describe('the tables', () => {
    it('keep every company apart, whoever asks', async () => {
      const [a, b] = [await company(), await company()];
      const [asha, bala] = [await worker(a), await worker(b)];
      for (const who of [asha, bala]) await works(who, ...BUSY);
      expect(problems(await confirm(bala))).toEqual([null]);
      expect(problems(await choose(bala, '13', {}))).toEqual(['This person came on the other day. Choose a day on which they did not work.']);
      expect(problems(await choose(bala, null))).toEqual([null]);
      const id = await choiceId(bala);

      expect(await as(a, async () => [await prisma.hrExtraTime.count(), await prisma.hrHolidayWork.count()])).toEqual([0, 0]);
      expect(await as(b, async () => [await prisma.hrExtraTime.count(), await prisma.hrHolidayWork.count()])).toEqual([1, 1]);
      expect(await as(a, () => prisma.hrHolidayWork.deleteMany())).toEqual({ count: 0 });
      await expect(as(a, () => prisma.hrExtraTime.create({ data: { companyId: b.companyId, employeeId: bala.id, date: date('11'), part: 'DAY', found: 1, confirmed: 1, confirmedAt: new Date() } }))).rejects.toThrow(/row-level security/);

      // Somebody of another company is answered like an unknown id.
      const [theirs, unknown] = [{ ...bala, of: a }, { of: a, id: randomUUID() }];
      expect(problems(await confirm(theirs))).toEqual(problems(await confirm(unknown)));
      expect((await choose(theirs, null)).results).toEqual([expect.objectContaining({ ok: false, name: '' })]);
      expect(await refusal(takeBack(a, id))).toBe('404');
      expect(new Set((await list(a)).data.map(({ employeeId }) => employeeId))).toEqual(new Set([asha.id]));
    });

    it('hold what cannot be', async () => {
      const who = await worker(await company());
      const { companyId } = who.of;
      const extraOf = (more: Partial<Prisma.HrExtraTimeUncheckedCreateInput>) => prisma.hrExtraTime.create({ data: { companyId, employeeId: who.id, date: date('11'), part: 'DAY', found: 60, confirmed: 60, confirmedAt: new Date(), ...more } });
      await expect(extraOf({ confirmed: 61 })).rejects.toThrow(/hr_extra_time_minutes_check/);
      await expect(extraOf({ confirmed: 30 })).rejects.toThrow(/hr_extra_time_reason_check/);
      await expect(extraOf({ part: 'WEEK' })).rejects.toThrow(/hr_extra_time_week_check/);
      const workOf = (more: Partial<Prisma.HrHolidayWorkUncheckedCreateInput>) => prisma.hrHolidayWork.create({ data: { companyId, employeeId: who.id, date: date('14'), choice: 'DOUBLE_PAY', madeBy: 'PERSON', enteredAt: new Date(), ...more } });
      await expect(workOf({ otherDay: date('13') })).rejects.toThrow(/hr_holiday_work_other_day_check/);
      await expect(workOf({ choice: 'OTHER_DAY', otherDay: date('18') })).rejects.toThrow(/hr_holiday_work_other_day_check/);
      await expect(workOf({ choice: 'OTHER_DAY', otherDay: date('13'), madeBy: 'NONE_MADE' })).rejects.toThrow(/hr_holiday_work_made_by_check/);
      await expect(workOf({ dayOffKept: true })).rejects.toThrow(/hr_holiday_work_taken_back_check/);
      await workOf({});
      await expect(workOf({})).rejects.toMatchObject({ code: 'P2002' });
      await workOf({ takenBackAt: new Date() });
    });

    it('the migration can run again on a database that has it', async () => {
      const sql = readFileSync(MIGRATION, 'utf8');
      for (let run = 0; run < 2; run += 1) await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      const tables = await prisma.$queryRaw<object[]>`SELECT relname AS name, relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE relname IN ('hr_extra_time', 'hr_holiday_work') ORDER BY relname`;
      expect(tables).toEqual([{ name: 'hr_extra_time', enabled: true, forced: true }, { name: 'hr_holiday_work', enabled: true, forced: true }]);
    });
  });

  describe('extra time', () => {
    it('waits in Approvals, is confirmed, changed, and stands in the list, the day and the history', async () => {
      const who = await worker(await company());
      await works(who, ['10', '09:00', '13:00'], ...BUSY);
      // Seven days of work with a holiday: its week waits for the choice first.
      expect((await waiting(who.of)).map(({ kind, id }) => [kind, id])).toEqual([['EXTRA_TIME', `${who.id}:${full('11')}:DAY`], ['HOLIDAY_WORK', `${who.id}:${full('14')}:HOLIDAY`]]);
      expect(await as(who.of, (hr) => approvals.counts(hr, {}))).toMatchObject({ kinds: { EXTRA_TIME: 1, HOLIDAY_WORK: 1 }, extra: true });

      expect(await confirm(who)).toMatchObject({ done: 1, results: [{ employeeId: who.id, date: full('11'), part: 'DAY', ok: true, problem: null, before: null, after: null }] });
      expect(problems(await confirm(who, {}, true))).toEqual(['Somebody has confirmed this already.']);
      expect(problems(await confirm(who))).toEqual([null]);
      expect(await prisma.hrExtraTime.count({ where: { employeeId: who.id } })).toBe(1);
      expect(problems(await confirm(who, { minutes: 60, reason: 'Only one hour was asked for' }))).toEqual([null]);
      expect(await lineOf(who)).toEqual([expect.objectContaining({ canDecide: true, extra: expect.objectContaining({ found: 120, waits: false, confirmed: expect.objectContaining({ minutes: 60, by: 'The Owner' }) }) })]);
      expect((await waiting(who.of)).map(({ kind }) => kind)).toEqual(['HOLIDAY_WORK']);

      const day = await as(who.of, (hr) => attendance.ofPerson(hr, who.id, full('11')));
      expect(day.extra).toMatchObject({ canDecide: true, exempt: false, week: { from: full('10'), to: full('16') }, times: [{ part: 'DAY', confirmed: { minutes: 60 } }], holidayWork: null });
      const decided = (await as(who.of, (hr) => approvals.list(hr, { tab: 'DECIDED', kind: 'EXTRA_TIME' }))) as ApprovalsPage<DecidedDto>;
      expect(decided.data.map(({ decision, extra: of, comment }) => [decision, of, comment])).toEqual([
        ['CONFIRMED', { part: 'DAY', found: 120, minutes: 60 }, 'Only one hour was asked for'], ['CONFIRMED', { part: 'DAY', found: 120, minutes: 120 }, null],
      ]);
      const told = (await as(who.of, (hr) => history.list(hr, { employeeId: who.id, take: 10 }))).data.filter(({ action }) => action === 'EXTRA_TIME_CONFIRMED');
      expect(told.map(({ reason, changes: all }) => [reason, all.at(-1)])).toEqual([['Only one hour was asked for', { field: 'minutes', from: '120', to: '60' }], [null, { field: 'minutes', from: null, to: '120' }]]);
    });

    it('other minutes make it wait again', async () => {
      const who = await worker(await company());
      await works(who, ...BUSY);
      await confirm(who);
      // They came back in the evening.
      await works(who, ['11', '20:05', '20:35']);
      expect(problems(await confirm(who))).toEqual(['The extra time is 2 h 30 min now. Load the page again.']);
      expect((await lineOf(who))[0].extra).toMatchObject({ found: 150, confirmed: null, waits: true });
    });

    it('a day that HR set to absent by hand has none, and gives its week nothing', async () => {
      const who = await worker(await company());
      await works(who, ['10', '09:00', '19:00'], ...BUSY);
      const absent = { first: 'ABSENT', second: 'ABSENT' } as const;
      const { done } = await as(who.of, (hr) => corrections.correct(hr, { days: [{ employeeId: who.id, date: full('11') }], change: { kind: 'RESULT', ...absent }, reason: 'Only had the phone here', preview: false }));
      expect(done).toBe(1);
      const lines = await lineOf(who);
      // 10 hours on Sunday, 8 on four days and 4 on the holiday.
      expect(lines.map(({ extra: of }) => [of!.date, of!.found, of!.weekMinutes])).toEqual([[full('10'), 120, 2_760]]);
      expect(problems(await confirm(who))).toEqual(['There is no extra time now. Load the page again.']);
    });

    it('waits since HR said no to a request for a correction', async () => {
      const who = await worker(await company());
      await works(who, ...BUSY);
      const before = (await waiting(who.of)).find(({ kind }) => kind === 'EXTRA_TIME')!.since;
      expect(before).toBe(india('11 20:00').toISOString());
      const decidedAt = india('20 10:00');
      await prisma.hrCorrectionRequest.create({
        data: { companyId: who.of.companyId, employeeId: who.id, key: randomUUID(), date: date('11'), checkOut: india('11 21:00'), reason: 'Went later', askedAt: india('19 10:00'), status: 'REJECTED', decidedAt, decidedById: who.of.hr.id, comment: 'Nobody saw you' },
      });
      expect((await waiting(who.of)).find(({ kind }) => kind === 'EXTRA_TIME')!.since).toBe(decidedAt.toISOString());
    });

    it('two at once: one is saved, and the other is told', async () => {
      const who = await worker(await company());
      await works(who, ...BUSY);
      const both = await Promise.all([confirm(who, {}, true), confirm(who, { minutes: 0, reason: 'Not asked for' }, true)]);
      expect(both.flatMap(problems).sort()).toEqual(['Somebody has confirmed this already.', null]);
      expect(await prisma.hrExtraTime.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('looks at the days again once nobody else changes them', async () => {
      const who = await worker(await company());
      await works(who, ...BUSY);
      let release = () => {};
      const released = new Promise<void>((done) => { release = done; });
      let isLocked = () => {};
      const locked = new Promise<void>((done) => { isLocked = done; });
      const saving = as(who.of, () => prisma.$transaction(async (tx) => {
        await lockEmployee(tx, who.of.companyId, who.id);
        isLocked();
        await released;
        await tx.hrPunch.createMany({ data: punchesOf(who, [['11', '20:05', '20:20']]) });
      }, { timeout: 30_000 }));
      await locked;
      const sent = confirm(who);
      const isWaiting = async () => (await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].count > 0;
      while (!(await isWaiting())) await new Promise((next) => { setTimeout(next, 50); });
      release();
      await saving;
      expect(problems(await sent)).toEqual(['The extra time is 2 h 15 min now. Load the page again.']);
    });
  });

  describe('work on a holiday', () => {
    /** With no work on Wednesday the 13th. */
    async function onHoliday(): Promise<Worker> {
      const who = await worker(await company());
      await works(who, ...BUSY.filter(([day]) => day !== '13'));
      return who;
    }

    it('another day off is free in the roster, and gets back the shift it had', async () => {
      const who = await onHoliday();
      const { of } = who;
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full('13'), to: full('13'), change: 'SHIFT', shiftId: of.night, reason: 'Early' }));
      expect((await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork).toMatchObject({ holiday: 'Pongal', workedMinutes: 240, choice: null, waits: true, otherDays: [full('13')] });
      expect(problems(await choose(who, '13'))).toEqual([null]);
      expect(await rosterOf(who, '13')).toBeNull();
      expect((await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork).toMatchObject({ choice: { choice: 'OTHER_DAY', otherDay: full('13'), madeBy: 'PERSON', by: 'The Owner' }, problem: null, waits: false, otherDays: [] });
      expect(problems(await choose(who, null))).toEqual(['A choice is entered already. Take it back first.']);

      expect(await takeBack(of, await choiceId(who))).toEqual({ ok: true });
      expect(await rosterOf(who, '13')).toBe(of.night);
      expect((await waiting(of)).map(({ kind }) => kind)).toContain('HOLIDAY_WORK');
      const decided = (await as(of, (hr) => approvals.list(hr, { tab: 'DECIDED', kind: 'HOLIDAY_WORK' }))) as ApprovalsPage<DecidedDto>;
      expect(decided.data).toEqual([]);
    });

    it('the usual shift comes back, a day off can be kept, and what was planned since stays', async () => {
      const who = await onHoliday();
      const { of } = who;
      await choose(who, '13');
      await takeBack(of, await choiceId(who));
      expect(await rosterOf(who, '13')).toBeUndefined();

      await choose(who, '13');
      const id = await choiceId(who);
      await takeBack(of, id, true);
      expect(await rosterOf(who, '13')).toBeNull();
      expect(await prisma.hrHolidayWork.findUniqueOrThrow({ where: { id } })).toMatchObject({ dayOffKept: true, takenBackById: of.hr.id });
      expect(await refusal(takeBack(of, id))).toBe('404');

      // The other day off has to be one with a shift, so the kept one cannot be chosen again.
      expect(problems(await choose(who, '13'))).toEqual(['There is no shift on the other day. Choose a day on which this person would work.']);
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full('13'), to: full('13'), change: 'USUAL', reason: 'Again' }));
      await choose(who, '13');
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full('13'), to: full('13'), change: 'SHIFT', shiftId: of.night, reason: 'Needed' }));
      expect((await waiting(of)).find(({ kind }) => kind === 'HOLIDAY_WORK')?.holidayWork).toMatchObject({ problem: 'OTHER_DAY', waits: true });
      await takeBack(of, await choiceId(who));
      expect(await rosterOf(who, '13')).toBe(of.night);
    });

    const giveOff = (who: Worker, day: string) => as(who.of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full(day), to: full(day), change: 'OFF', reason: 'Planned' }));

    it('is found on a holiday that the roster has as a day off', async () => {
      const who = await onHoliday();
      await giveOff(who, '14');
      expect(await rosterOf(who, '14')).toBeNull();
      expect((await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork).toMatchObject({ holiday: 'Pongal', workedMinutes: 240, counts: true, waits: true, otherDays: [full('13')] });
      expect(problems(await choose(who, '13'))).toEqual([null]);
    });

    it('waits again when the other day became a holiday or a weekly day off', async () => {
      const [asha, bala] = [await onHoliday(), await onHoliday()];
      for (const who of [asha, bala]) expect(problems(await choose(who, '13'))).toEqual([null]);
      const problemOf = async (who: Worker) => (await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork;
      expect(await problemOf(asha)).toMatchObject({ problem: null, waits: false });
      await prisma.hrHoliday.create({ data: { companyId: asha.of.companyId, date: date('13'), name: 'Day before', kind: 'FESTIVAL', allShops: true } });
      expect(await problemOf(asha)).toMatchObject({ problem: 'OTHER_DAY', waits: true });
      // The 13th is a Wednesday.
      await as(bala.of, (hr) => roster.giveUsual(hr, { employeeIds: [bala.id], shiftId: bala.of.day, weeklyOffs: [0, 3], from: full('10'), reason: 'New week' }));
      expect(await problemOf(bala)).toMatchObject({ problem: 'OTHER_DAY', waits: true });
    });

    it('waits again when HR took the shift away that the roster had on a weekly day off', async () => {
      const who = await onHoliday();
      const { of } = who;
      const change = (to: { change: 'SHIFT'; shiftId: string } | { change: 'USUAL' }) => as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full('13'), to: full('13'), reason: 'Planned', ...to }));
      // The 13th is a Wednesday.
      await as(of, (hr) => roster.giveUsual(hr, { employeeIds: [who.id], shiftId: of.day, weeklyOffs: [0, 3], from: full('10'), reason: 'New week' }));
      await change({ change: 'SHIFT', shiftId: of.day });
      expect(problems(await choose(who, '13'))).toEqual([null]);
      const workOf = async () => (await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork;
      expect(await workOf()).toMatchObject({ problem: null, waits: false });
      await change({ change: 'USUAL' });
      expect(await workOf()).toMatchObject({ problem: 'OTHER_DAY', waits: true });
      // Taking back leaves the weekly day off alone.
      expect(await takeBack(of, await choiceId(who))).toEqual({ ok: true });
      expect(await prisma.hrRosterDay.count({ where: { employeeId: who.id, date: date('13') } })).toBe(0);
    });

    it('a day off that somebody planned for the other day since is not taken away', async () => {
      const who = await onHoliday();
      const { of } = who;
      const toShift = (shiftId: string) => as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: full('13'), to: full('13'), change: 'SHIFT', shiftId, reason: 'Early' }));
      await toShift(of.night);
      await choose(who, '13');
      await toShift(of.day);
      await giveOff(who, '13');
      expect(await takeBack(of, await choiceId(who))).toEqual({ ok: true });
      expect(await rosterOf(who, '13')).toBeNull();
    });

    it('two at once: one choice is entered', async () => {
      const who = await onHoliday();
      const both = await Promise.all([choose(who, '13'), choose(who, null)]);
      expect(both.flatMap(problems).sort()).toEqual(['A choice is entered already. Take it back first.', null]);
      expect(await prisma.hrHolidayWork.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('one free day does not stand for two holidays, also in one request', async () => {
      const who = await onHoliday();
      await prisma.hrHoliday.create({ data: { companyId: who.of.companyId, date: date('15'), name: 'Second day', kind: 'FESTIVAL', allShops: true } });
      const one = { employeeId: who.id, choice: 'OTHER_DAY' as const, otherDay: full('13'), madeBy: 'PERSON' as const };
      const answer = await as(who.of, (hr) => changes.choose(hr, { items: [{ ...one, date: full('14') }, { ...one, date: full('15') }] }));
      expect(problems(answer)).toEqual([null, 'The other day belongs to another choice already.']);
    });

    it('nobody enters their own, except the Owner', async () => {
      const who = await onHoliday();
      const own = { role: RoleName.ADMIN, ownEmployeeId: who.id };
      const OWN = 'This is your own record. Only the Owner can change it.';
      expect(problems(await confirm(who, {}, false, own))).toEqual([OWN]);
      expect(problems(await choose(who, null, {}, own))).toEqual([OWN]);
      expect((await list(who.of, {}, own)).data.every(({ canDecide }) => !canDecide)).toBe(true);
      expect((await waiting(who.of, own)).every(({ onlyOwner }) => onlyOwner)).toBe(true);
      await choose(who, null);
      expect(await refusal(takeBack(who.of, await choiceId(who), false, own))).toBe('403 OWN_RECORD');
      expect(await takeBack(who.of, await choiceId(who), false, { ownEmployeeId: who.id })).toEqual({ ok: true });
    });
  });

  describe('beside leave', () => {
    /** Somebody who worked on the holiday, in a company with leave from January on, and what is left of their casual leave. */
    async function withLeave(...stays: Stay[]) {
      const of = await company();
      await prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key: 'LEAVE_FROM', value: full('01'), validFrom: new Date('2026-01-01'), reason: 'Start', setById: of.hr.id } });
      const who = await worker(of);
      await prisma.employee.update({ where: { id: who.id }, data: { joiningDate: new Date('2020-01-01') } });
      await works(who, ['14', '09:00', '13:00'], ...stays);
      const typeId = (await as(of, (hr) => leaveTypes.list(hr))).find(({ kind }) => kind === 'CASUAL')!.id;
      const record = async (from: string, to = from) =>
        (await as(of, (hr) => leave.record(hr, { key: randomUUID(), employeeIds: [who.id], typeId, from: full(from), to: full(to), part: 'WHOLE', reason: 'Family', preview: false }))).results[0];
      const one = (id: string) => as(of, (hr) => leaveLists.one(hr, id));
      return { of, who, record, one };
    }

    it('a day of leave cannot be the other day off, and can once the leave is gone', async () => {
      const { of, who, record } = await withLeave();
      const { requestId } = await record('13');
      expect((await lineOf(who, 'HOLIDAY_WORK'))[0].holidayWork!.otherDays).toEqual([full('11'), full('12'), full('15'), full('16')]);
      expect(problems(await choose(who, '13'))).toEqual(['This person has leave on the other day. Choose another day, or take the leave back first.']);
      expect(await prisma.hrHolidayWork.count({ where: { employeeId: who.id } })).toBe(0);
      await as(of, (hr) => leave.cancel(hr, requestId!, { version: 1, reason: 'Came after all' }));
      expect(problems(await choose(who, '13'))).toEqual([null]);
    });

    it('leave takes nothing for the other day off, and counts it once the choice is taken back', async () => {
      const { of, who, record, one } = await withLeave();
      await choose(who, '13');
      expect((await record('13')).code).toBe('NOTHING_TO_COUNT');
      const { requestId } = await record('12', '13');
      expect(await one(requestId!)).toMatchObject({ days: 1, left: 11, notCounted: [{ date: full('13'), why: 'OFF' }] });
      await takeBack(of, await choiceId(who));
      expect(await one(requestId!)).toMatchObject({ days: 2, left: 10, version: 2, notCounted: [], steps: [{ kind: 'RECORDED' }, { kind: 'RECOUNTED' }] });
    });

    it('a day off that is kept stays free of leave', async () => {
      const { of, who, record, one } = await withLeave();
      await choose(who, '13');
      const { requestId } = await record('12', '13');
      await takeBack(of, await choiceId(who), true);
      expect(await one(requestId!)).toMatchObject({ days: 1, version: 1 });
    });

    it('in one week: extra time of a day of leave waits until HR has taken the leave back', async () => {
      const { of, who, record, one } = await withLeave(['11', '09:00', '20:00'], ['12', '09:00', '20:00']);
      const { requestId } = await record('12', '13');
      const found = async () => (await lineOf(who)).map(({ extra: time }) => [time!.date, time!.part, time!.found]);
      expect(await found()).toEqual([[full('11'), 'DAY', 120]]);
      const { version } = await one(requestId!);
      await as(of, (hr) => leave.takeOut(hr, requestId!, { version, dates: [full('12')], reason: 'They came' }));
      expect((await found()).sort()).toEqual([[full('11'), 'DAY', 120], [full('12'), 'DAY', 120]]);
      expect(await one(requestId!)).toMatchObject({ days: 1, left: 11 });
    });
  });

  it('a company without this part sees nothing of it', async () => {
    const who = await worker(await company());
    await works(who, ...BUSY);
    await confirm(who);
    await choose(who, null);
    const decided = async () => (await as(who.of, (hr) => approvals.list(hr, { tab: 'DECIDED' }))).data.map(({ kind }) => kind).sort();
    expect(await decided()).toEqual(['EXTRA_TIME', 'HOLIDAY_WORK']);
    switchedOff.add(who.of.companyId);
    // Also not what was decided while it was on.
    expect(await decided()).toEqual([]);
    expect(await waiting(who.of)).toEqual([]);
    expect(await as(who.of, (hr) => approvals.counts(hr, {}))).toMatchObject({ kinds: { EXTRA_TIME: 0, HOLIDAY_WORK: 0 }, extra: false });
    expect((await as(who.of, (hr) => attendance.ofPerson(hr, who.id, full('11')))).extra).toBeNull();
  });

  it('60 and 200 people take as many queries as one, and pages have no gaps', async () => {
    const of = await company();
    const add = async (count: number) => {
      const taps = (await crowd(of, count)).flatMap((who) => punchesOf(who, BUSY));
      for (let start = 0; start < taps.length; start += 2000) await prisma.hrPunch.createMany({ data: taps.slice(start, start + 2000) });
    };
    const cost = async () => ({ month: await queries.of(() => list(of)), list: await queries.of(() => waiting(of)), counts: await queries.of(() => as(of, (hr) => approvals.counts(hr, {}))) });
    await add(1);
    // The first calls also read what stays in memory after them.
    await list(of);
    await waiting(of);
    const one = await cost();
    await add(59);
    expect(await cost()).toEqual(one);
    await add(140);
    expect(await cost()).toEqual(one);
    // One of them, once for each page: which months are closed.
    expect(one.month).toBeLessThan(36);
    expect(one.list).toBeLessThan(40);

    const read: string[] = [];
    let cursor: string | undefined;
    do {
      const { data, meta } = await list(of, { take: 90, cursor });
      read.push(...data.map(({ employeeId, kind }) => `${employeeId} ${kind}`));
      cursor = meta.nextCursor ?? undefined;
    } while (cursor);
    expect([read.length, new Set(read).size]).toEqual([400, 400]);
  });
});
