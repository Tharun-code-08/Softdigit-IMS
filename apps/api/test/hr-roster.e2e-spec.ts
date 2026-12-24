import { randomUUID } from 'crypto';
import { type HttpException } from '@nestjs/common';
import { BillingCycle, HrHolidayKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { JobUpkeepService } from '../src/modules/hr-job/job-upkeep.service';
import { HrHolidaysService } from '../src/modules/hr-setup/hr-holidays.service';
import type { ChangeRosterDaysDto, GiveUsualShiftDto, ListRosterDto, RosterRowDto } from '../src/modules/hr-setup/roster.dto';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { ShopsService } from '../src/modules/shops/shops.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Noon in India on Thursday, 24 December 2026, unless a test says otherwise. */
const NOON = '2026-12-24T06:30:00Z';
const DAY_SHIFT = { starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 };
const WEEK = { from: '2026-12-21', to: '2026-12-27' };

/** The roster on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Roster of HR (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let roster: RosterService;
  let shifts: ShiftsService;
  let holidays: HrHolidaysService;
  let employees: EmployeesService;
  let history: HrHistoryService;
  const companies: string[] = [];
  let seq = 0;
  /** Whether the companies have an HR role. */
  let hasHrRole = false;
  jest.setTimeout(120_000);

  type Company = { hr: RequestUser; companyId: string; shopIds: string[]; morning: string; night: string };

  async function company(shopNames = ['Main', 'Second'], timeZone?: string): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HR${tag}${n}`, companyName: `Roster ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const shopIds: string[] = [];
    for (const shopName of shopNames) {
      const s = ++seq;
      shopIds.push((await prisma.shop.create({ data: { companyId, shopNumber: `HR-${tag}-${s}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hr-${tag.toLowerCase()}-${s}@e2e.local` } })).id);
    }
    const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id } = await prisma.user.create({ data: { name: `Owner ${n}`, email: `hr-${tag.toLowerCase()}-u${n}@e2e.local`, passwordHash: 'x', roleId: role.id } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: role.id } });
    const own = { companyId, shopIds, morning: '', night: '', hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: shopIds, permissions: ['employee:read', 'employee:write'] } };
    own.morning = await addShift(own, 'Morning');
    own.night = await addShift(own, 'Night', { starts: '22:00', ends: '06:00', restFrom: null, restTo: null });
    return own;
  }

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.hr));
  };
  const addShift = async (of: Company, name: string, more = {}) => (await as(of, (hr) => shifts.add(hr, { name, ...DAY_SHIFT, ...more }))).id;
  const archive = (of: Company, id: string, archived = true) => as(of, (hr) => shifts.update(hr, id, { archived }));
  const addHoliday = (of: Company, date: string, name: string, ...shopIds: string[]) =>
    as(of, (hr) => holidays.add(hr, { date, name, kind: HrHolidayKind.FESTIVAL, allShops: !shopIds.length, shopIds, reason: 'Entered late' }));
  /** Somebody added as HR does it, in the first shop. */
  const hire = async (of: Company, name = 'Asha', more: Partial<CreateEmployeeDto> = {}) =>
    (await as(of, (hr) => employees.create(hr, { name, employeeCode: `E${++seq}`, shopId: of.shopIds[0], ...more }))).id;
  const edit = (of: Company, id: string, dto: UpdateEmployeeDto) => as(of, (hr) => employees.update(hr, id, dto));
  const give = (of: Company, employeeIds: string[], more: Partial<GiveUsualShiftDto> = {}) =>
    as(of, (hr) => roster.giveUsual(hr, { employeeIds, shiftId: of.morning, weeklyOffs: [0], from: '2026-12-24', ...more }));
  const change = (of: Company, employeeIds: string[], more: Partial<ChangeRosterDaysDto> = {}) =>
    as(of, (hr) => roster.changeDays(hr, { employeeIds, from: '2026-12-28', to: '2026-12-28', change: 'OFF', ...more }));
  const takeBack = (of: Company, id: string) => as(of, (hr) => roster.takeBack(hr, id));
  const list = (of: Company, query: Partial<ListRosterDto> = {}) => as(of, (hr) => roster.list(hr, { ...WEEK, ...query }));
  const row = async (of: Company, id: string, query: Partial<ListRosterDto> = {}) => (await list(of, { take: 100, ...query })).data.find((one) => one.employeeId === id)!;
  /** "24 SHIFT Morning", "25 HOLIDAY (Pongal)", "26 OFF changed" */
  const short = (of: RosterRowDto) => of.days.map((d) => [d.date.slice(8), d.kind, d.shift?.name, d.holiday && `(${d.holiday})`, d.changed && 'changed'].filter(Boolean).join(' '));
  const week = async (of: Company, id: string, query?: Partial<ListRosterDto>) => short(await row(of, id, query));
  const names = async (of: Company, query?: Partial<ListRosterDto>) => (await list(of, query)).data.map((one) => one.name);

  const lines = async (of: Company) => (await as(of, (hr) => history.list(hr, { kind: 'setup', take: 100 }))).data.reverse().filter((line) => line.employee);
  const homeLines = async (employeeId: string) => (await prisma.hrHomeShop.findMany({ where: { employeeId }, orderBy: { validFrom: { sort: 'asc', nulls: 'first' } } })).map((line) => [line.validFrom?.toISOString().slice(0, 10) ?? 'any', line.shopId]);
  /** Status and named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    return [error.getStatus(), (error.getResponse() as { details?: { field?: string } }).details?.field].filter(Boolean).join(' ');
  });
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    roster = new RosterService(prisma, audit, new HrOffice({ isEnabled: async () => hasHrRole } as never));
    shifts = new ShiftsService(prisma, audit);
    holidays = new HrHolidaysService(prisma, audit);
    // Everybody here gets their number by hand.
    employees = new EmployeesService(prisma, {} as never, audit, new HrOffice({ isEnabled: async () => false } as never), { isNeeded: async () => false } as never);
    history = new HrHistoryService(prisma, new HrOffice({ isEnabled: async () => false } as never));
  });
  beforeEach(() => { at(NOON); hasHrRole = false; });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('company separation', () => {
    it('nobody and no shift of another company can be used, and it is answered like an unknown id', async () => {
      const [a, b] = [await company(), await company()];
      const [mine, theirs] = [await hire(a), await hire(b, 'Bala')];
      await give(b, [theirs], { from: '2027-01-05' });
      const coming = (await row(b, theirs)).coming[0].id;
      expect(await names(a)).toEqual(['Asha']);
      expect(await names(a, { shopId: b.shopIds[0] })).toEqual([]);
      expect(await names(a, { cursor: theirs })).toEqual([]);
      for (const id of [theirs, randomUUID()]) {
        expect(await refusal(give(a, [mine, id]))).toBe('400 employeeIds');
        expect(await refusal(change(a, [mine, id]))).toBe('400 employeeIds');
      }
      for (const shiftId of [b.morning, randomUUID()]) {
        expect(await refusal(give(a, [mine], { shiftId }))).toBe('400 shiftId');
        expect(await refusal(change(a, [mine], { change: 'SHIFT', shiftId }))).toBe('400 shiftId');
      }
      for (const id of [coming, randomUUID()]) expect(await refusal(takeBack(a, id))).toBe('404');
      expect((await row(a, mine)).usual).toBeNull();
      expect((await row(b, theirs)).coming).toHaveLength(1);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const theirs = await hire(b);
      await give(b, [theirs]);
      await change(b, [theirs]);
      const counts = (of: Company) => as(of, () => Promise.all([prisma.hrUsualShift.count(), prisma.hrRosterDay.count(), prisma.hrHomeShop.count()]));
      expect(await counts(b)).toEqual([1, 1, 1]);
      expect(await counts(a)).toEqual([0, 0, 0]);
      const line = { companyId: b.companyId, employeeId: theirs };
      const date = new Date('2027-02-01');
      await expect(as(a, () => prisma.hrUsualShift.create({ data: { ...line, validFrom: date, shiftId: b.morning, weeklyOffs: [] } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrRosterDay.create({ data: { ...line, date } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrHomeShop.create({ data: { ...line, validFrom: date } }))).rejects.toThrow(/row-level security/);
    });
  });

  describe('the usual shift', () => {
    it('holds from its day until the next line, and shows as the one of today and the coming ones', async () => {
      const own = await company();
      const id = await hire(own, 'Asha', { designation: 'Cashier' });
      expect(await give(own, [id], { weeklyOffs: [6, 0] })).toEqual({ people: 1, left: [] });
      await give(own, [id], { from: '2027-01-10', shiftId: own.morning, weeklyOffs: [] });
      await give(own, [id], { from: '2026-12-26', shiftId: own.night, weeklyOffs: [1] });
      await as(own, (hr) => shifts.addVersion(hr, own.morning, { ...DAY_SHIFT, starts: '10:00', validFrom: '2027-01-02' }));
      const shown = await row(own, id);
      expect(shown).toEqual({
        employeeId: id, name: 'Asha', employeeCode: expect.any(String), designation: 'Cashier', shop: { id: own.shopIds[0], name: 'Main' },
        usual: { id: expect.any(String), from: '2026-12-24', shift: { id: own.morning, name: 'Morning', starts: '09:00', ends: '18:00' }, weeklyOffs: [0, 6] },
        coming: [
          { id: expect.any(String), from: '2026-12-26', shift: { id: own.night, name: 'Night', starts: '22:00', ends: '06:00' }, weeklyOffs: [1] },
          // The times of the version that holds on its first day.
          { id: expect.any(String), from: '2027-01-10', shift: { id: own.morning, name: 'Morning', starts: '10:00', ends: '18:00' }, weeklyOffs: [] },
        ],
        days: expect.any(Array),
      });
      expect(short(shown)).toEqual(['21 NO_SHIFT', '22 NO_SHIFT', '23 NO_SHIFT', '24 SHIFT Morning', '25 SHIFT Morning', '26 SHIFT Night', '27 SHIFT Night']);
      expect(await week(own, id, { from: '2026-12-28', to: '2026-12-29' })).toEqual(['28 OFF', '29 SHIFT Night']);
    });

    it('a second one for the same day replaces the first; the same again changes nothing', async () => {
      const own = await company();
      const id = await hire(own);
      await give(own, [id]);
      const first = (await row(own, id)).usual!;
      await give(own, [id], { shiftId: own.night, weeklyOffs: [2] });
      expect(await row(own, id)).toMatchObject({ usual: { id: first.id, shift: { name: 'Night' }, weeklyOffs: [2] }, coming: [] });
      const before = await lines(own);
      expect(before.at(-1)!.changes).toEqual([{ field: 'shift', from: 'Morning', to: 'Night' }, { field: 'weeklyOffs', from: 'Sunday', to: 'Tuesday' }, { field: 'from', from: null, to: '2026-12-24' }]);
      expect(await give(own, [id], { shiftId: own.night, weeklyOffs: [2] })).toEqual({ people: 1, left: [] });
      expect(await lines(own)).toHaveLength(before.length);
      expect(await prisma.hrUsualShift.count({ where: { employeeId: id } })).toBe(1);
    });

    it('is taken back before it starts, never after, by the day of the company', async () => {
      const own = await company();
      const id = await hire(own);
      await give(own, [id]);
      await give(own, [id], { from: '2026-12-25', shiftId: own.night, weeklyOffs: [] });
      const { usual, coming: [tomorrow] } = await row(own, id);
      expect(await refusal(takeBack(own, usual!.id))).toBe('409');
      // 00:01 on the 25th in India, still the 24th in Greenwich.
      at('2026-12-24T18:31:00Z');
      expect(await refusal(takeBack(own, tomorrow.id))).toBe('409');
      // Later than what was saved before, for the order of the history.
      at('2026-12-24T07:00:00Z');
      expect(await takeBack(own, tomorrow.id)).toEqual({ ok: true });
      expect(await refusal(takeBack(own, tomorrow.id))).toBe('404');
      expect(await row(own, id)).toMatchObject({ usual: { shift: { name: 'Morning' } }, coming: [] });
      expect((await lines(own)).at(-1)).toMatchObject({
        action: 'USUAL_SHIFT_TAKEN_BACK', employee: { id, name: 'Asha' },
        changes: [{ field: 'shift', from: 'Night', to: 'Morning' }, { field: 'weeklyOffs', from: 'none', to: 'Sunday' }, { field: 'from', from: '2026-12-25', to: null }],
      });
    });
  });

  describe('changed days', () => {
    it('another shift, a day off, and back to the usual shift', async () => {
      const own = await company();
      const id = await hire(own);
      await give(own, [id], { from: '2026-12-01', reason: 'Entered late' });
      await addHoliday(own, '2026-12-25', 'Christmas');
      expect(await week(own, id)).toEqual(['21 SHIFT Morning', '22 SHIFT Morning', '23 SHIFT Morning', '24 SHIFT Morning', '25 HOLIDAY (Christmas)', '26 SHIFT Morning', '27 OFF']);
      expect(await change(own, [id], { from: '2026-12-25', to: '2026-12-27', change: 'SHIFT', shiftId: own.night })).toEqual({ people: 1, left: [] });
      await change(own, [id], { from: '2026-12-26', to: '2026-12-26' });
      expect((await week(own, id)).slice(3)).toEqual(['24 SHIFT Morning', '25 SHIFT Night (Christmas) changed', '26 OFF changed', '27 SHIFT Night changed']);
      await change(own, [id], { from: '2026-12-24', to: '2026-12-26', change: 'USUAL' });
      expect((await week(own, id)).slice(3)).toEqual(['24 SHIFT Morning', '25 HOLIDAY (Christmas)', '26 SHIFT Morning', '27 SHIFT Night changed']);
    });

    it('only days that differ from the usual shift are kept, and one that no longer differs goes', async () => {
      const own = await company();
      const id = await hire(own);
      await give(own, [id], { from: '2026-12-01', reason: 'Entered late' });
      await addHoliday(own, '2026-12-25', 'Christmas');
      const span = { from: '2026-12-24', to: '2026-12-27' };
      const kept = async () => (await prisma.hrRosterDay.findMany({ where: { employeeId: id }, orderBy: { date: 'asc' } })).map(({ date }) => date.toISOString().slice(8, 10));

      // Work on the holiday and on the weekly day off differs, the other days have this shift anyway.
      expect(await change(own, [id], { ...span, change: 'SHIFT', shiftId: own.morning })).toEqual({ people: 1, left: [] });
      expect((await week(own, id)).slice(3)).toEqual(['24 SHIFT Morning', '25 SHIFT Morning (Christmas) changed', '26 SHIFT Morning', '27 SHIFT Morning changed']);
      expect(await kept()).toEqual(['25', '27']);
      await change(own, [id], span);
      expect((await week(own, id)).slice(3)).toEqual(['24 OFF changed', '25 OFF changed', '26 OFF changed', '27 OFF']);
      await change(own, [id], { from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId: own.morning });
      expect(await kept()).toEqual(['25', '26']);

      // Taking a day away is a change; giving again what the day has is none.
      const before = await lines(own);
      expect(before.at(-1)!.changes).toEqual([{ field: 'days', from: null, to: '2026-12-24' }, { field: 'to', from: null, to: 'Morning' }]);
      await change(own, [id], { from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId: own.morning });
      expect(await lines(own)).toHaveLength(before.length);
      // So a later usual shift counts on that day too.
      await give(own, [id], { shiftId: own.night });
      expect((await week(own, id))[3]).toBe('24 SHIFT Night');
    });

    it('refuses what does not fit together, and saves nothing then', async () => {
      const own = await company();
      const id = await hire(own);
      expect(await refusal(change(own, [id], { change: 'SHIFT' }))).toBe('400 shiftId');
      expect(await refusal(change(own, [id], { change: 'OFF', shiftId: own.night }))).toBe('400 shiftId');
      expect(await refusal(change(own, [id], { change: 'USUAL', shiftId: own.night }))).toBe('400 shiftId');
      expect(await refusal(change(own, [id], { from: '2026-12-29' }))).toBe('400 to');
      expect(await refusal(change(own, [id], { from: '2026-12-24', to: '2027-02-24' }))).toBe('400 to');
      expect(await prisma.hrRosterDay.count({ where: { employeeId: id } })).toBe(0);
      expect(await refusal(change(own, [id], { from: '2026-12-24', to: '2027-02-23' }))).toBe('done');
      expect(await prisma.hrRosterDay.count({ where: { employeeId: id } })).toBe(62);
    });

    it('only the days on which somebody works here are written; people without any are named', async () => {
      const own = await company();
      const [stays, joins, leaves, gone, old, later] = [
        await hire(own, 'Stays'), await hire(own, 'Joins', { joiningDate: '2026-12-29' }), await hire(own, 'Leaves', { exitDate: '2026-12-28' }),
        await hire(own, 'Gone', { exitDate: '2026-12-20', status: 'EXITED' }), await hire(own, 'Archived long ago'), await hire(own, 'After', { joiningDate: '2027-01-01' }),
      ];
      await prisma.employee.update({ where: { id: old }, data: { isActive: false } });
      const all = [stays, joins, leaves, gone, old, later];
      expect(await change(own, all, { from: '2026-12-27', to: '2026-12-30' })).toEqual({ people: 3, left: [{ employeeId: later, name: 'After' }, { employeeId: old, name: 'Archived long ago' }, { employeeId: gone, name: 'Gone' }] });
      const written = await prisma.hrRosterDay.groupBy({ by: ['employeeId'], where: { companyId: own.companyId }, _count: true });
      expect(Object.fromEntries(written.map((one) => [one.employeeId, one._count]))).toEqual({ [stays]: 4, [joins]: 2, [leaves]: 2 });
      expect((await lines(own)).map((line) => [line.employee!.name, line.changes[0].to]).sort()).toEqual([['Joins', '2026-12-29 to 2026-12-30'], ['Leaves', '2026-12-27 to 2026-12-28'], ['Stays', '2026-12-27 to 2026-12-30']]);
      // A usual shift has no end: whoever joins later gets it too.
      expect(await give(own, all, { from: '2026-12-27' })).toEqual({ people: 4, left: [{ employeeId: old, name: 'Archived long ago' }, { employeeId: gone, name: 'Gone' }] });
    });

    it('200 people and 62 days in one call are quick, and written once', async () => {
      const own = await company();
      await prisma.employee.createMany({ data: Array.from({ length: 200 }, (_, n) => ({ companyId: own.companyId, employeeCode: `M${n}`, name: `Person ${String(n).padStart(3, '0')}`, shopId: own.shopIds[0] })) });
      const ids = (await prisma.employee.findMany({ where: { companyId: own.companyId } })).map(({ id }) => id);
      const span = { from: '2026-12-24', to: '2027-02-23' };
      const started = performance.now();
      expect(await give(own, ids)).toEqual({ people: 200, left: [] });
      expect(await change(own, ids, { ...span, change: 'SHIFT', shiftId: own.night })).toEqual({ people: 200, left: [] });
      expect(await change(own, ids, span)).toEqual({ people: 200, left: [] });
      const saving = performance.now() - started;
      // The nine Sundays are free anyway.
      expect(await prisma.hrRosterDay.count({ where: { companyId: own.companyId } })).toBe(200 * (62 - 9));
      expect(await prisma.hrHistory.count({ where: { companyId: own.companyId, action: 'ROSTER_DAYS_CHANGED' } })).toBe(400);
      expect((await list(own, { from: '2026-12-24', to: '2027-01-23', take: 100 })).data.every((one) => one.days.every((day) => day.kind === 'OFF'))).toBe(true);
      expect(await change(own, ids, { ...span, change: 'USUAL' })).toEqual({ people: 200, left: [] });
      expect(await prisma.hrRosterDay.count({ where: { companyId: own.companyId } })).toBe(0);
      // Three saves of 200 people. Written one by one they take far longer.
      expect(saving).toBeLessThan(15_000);
    });
  });

  it('past days need a reason; the earliest is the first of last month, the latest a year ahead', async () => {
    const own = await company();
    const id = await hire(own);
    const reason = 'Swapped with a colleague';
    const usual = (from: string, why?: string) => refusal(give(own, [id], { from, reason: why }));
    const days = (from: string, to: string, why?: string) => refusal(change(own, [id], { from, to, reason: why }));
    expect(await usual('2026-12-23')).toBe('400 reason');
    expect(await usual('2026-12-23', reason)).toBe('done');
    expect((await lines(own)).at(-1)).toMatchObject({ action: 'USUAL_SHIFT_SET', reason });
    expect([await usual('2026-10-31', reason), await usual('2026-11-01', reason), await usual('2027-12-24'), await usual('2027-12-25')]).toEqual(['400 from', 'done', 'done', '400 from']);
    expect(await days('2026-12-23', '2026-12-24')).toBe('400 reason');
    expect(await days('2026-12-23', '2026-12-24', reason)).toBe('done');
    expect((await lines(own)).at(-1)).toMatchObject({ action: 'ROSTER_DAYS_CHANGED', reason });
    expect(await days('2026-12-24', '2026-12-24')).toBe('done');
    expect([await days('2026-10-31', '2026-11-02', reason), await days('2026-11-01', '2026-11-02', reason)]).toEqual(['400 from', 'done']);
    expect([await days('2027-12-24', '2027-12-25'), await days('2027-12-24', '2027-12-24')]).toEqual(['400 to', 'done']);
    // 00:01 on 1 January in India: yesterday is the 31st, and November is closed.
    at('2026-12-31T18:31:00Z');
    expect([await days('2026-12-31', '2026-12-31'), await days('2027-01-01', '2027-01-01'), await days('2026-11-30', '2026-11-30', reason), await days('2026-12-01', '2026-12-01', reason)]).toEqual(['400 reason', 'done', '400 from', 'done']);
    // A company elsewhere has its own day.
    const west = await company(['One'], 'America/New_York');
    const theirs = await hire(west);
    expect(await refusal(give(west, [theirs], { from: '2026-12-31' }))).toBe('done');
  });

  describe('the own days of somebody who works for HR', () => {
    const [TODAY, TOMORROW] = ['2026-12-24', '2026-12-25'];
    const reason = 'Came later';

    const KNOWN: [string, Partial<RequestUser>, boolean][] = [
      ['by the login that is linked to it', { role: RoleName.ADMIN, isHr: true }, true],
      ['because the Owner named it in the invitation', { role: RoleName.STAFF, isHr: true }, false],
    ];
    // Not it.each: the rights to create a company reach only plain tests.
    for (const [how, who, isLinked] of KNOWN) {
      it(`are theirs to plan only from tomorrow on. Their record is known ${how}`, async () => {
        hasHrRole = true;
        const own = await company();
        const [id, other] = [await hire(own), await hire(own, 'Bala')];
        if (isLinked) await prisma.employee.update({ where: { id }, data: { userId: own.hr.id } });
        const me: Company = { ...own, hr: { ...own.hr, ...who, ...(isLinked ? {} : { ownEmployeeId: id }) } };
        await give(own, [id, other], { from: '2026-12-01', reason });
        const before = await lines(own);

        const refused = [
          () => change(me, [id], { from: TODAY, to: TODAY }),
          () => change(me, [id], { from: '2026-12-21', to: '2026-12-22', reason }),
          // Also as one of many, and when only the first of the days is today.
          () => change(me, [other, id], { from: TODAY, to: '2026-12-30', change: 'SHIFT', shiftId: own.night }),
          () => change(me, [id], { from: '2026-12-21', to: '2026-12-21', change: 'USUAL', reason }),
          () => give(me, [id], { from: TODAY, shiftId: own.night }),
          () => give(me, [other, id], { from: '2026-12-10', weeklyOffs: [1, 2, 3], reason }),
        ];
        for (const one of refused) {
          await expect(one()).rejects.toMatchObject({ status: 403, response: { code: 'OWN_RECORD', message: 'You can plan your own days only from tomorrow on. The days up to today are for the Owner.', details: { field: 'employeeIds' } } });
        }
        expect(await lines(own)).toHaveLength(before.length);
        expect(await prisma.hrRosterDay.count({ where: { companyId: own.companyId } })).toBe(0);

        // Coming days, and taking back what has not started.
        expect(await refusal(change(me, [id, other], { from: TOMORROW, to: TOMORROW }))).toBe('done');
        expect(await refusal(give(me, [id], { from: TOMORROW, shiftId: own.night }))).toBe('done');
        expect(await refusal(takeBack(me, (await row(own, id)).coming[0].id))).toBe('done');
        // Everybody else's days as before, and the Owner plans theirs.
        expect(await refusal(change(me, [other], { from: '2026-12-21', to: TODAY, reason }))).toBe('done');
        expect(await refusal(change(own, [id], { from: '2026-12-21', to: TODAY, reason }))).toBe('done');
        expect((await week(own, id)).slice(0, 5)).toEqual(['21 OFF changed', '22 OFF changed', '23 OFF changed', '24 OFF changed', '25 OFF changed']);
      });
    }

    it('today is the day of the company, also just after midnight', async () => {
      hasHrRole = true;
      const own = await company();
      const id = await hire(own);
      const me: Company = { ...own, hr: { ...own.hr, role: RoleName.STAFF, isHr: true, ownEmployeeId: id } };
      await give(own, [id]);
      // 00:01 on the 25th in India, still the 24th in Greenwich.
      at('2026-12-24T18:31:00Z');
      expect([await refusal(change(me, [id], { from: TOMORROW, to: TOMORROW })), await refusal(change(me, [id], { from: '2026-12-26', to: '2026-12-26' }))]).toEqual(['403 employeeIds', 'done']);
    });

    it('stay free to plan in a company without an HR role', async () => {
      const own = await company();
      const id = await hire(own);
      await prisma.employee.update({ where: { id }, data: { userId: own.hr.id } });
      const admin: Company = { ...own, hr: { ...own.hr, role: RoleName.ADMIN } };
      expect([await refusal(give(admin, [id], { from: '2026-12-21', reason })), await refusal(change(admin, [id], { from: TODAY, to: TODAY }))]).toEqual(['done', 'done']);
    });
  });

  describe('a shift in the archive', () => {
    it('is not given', async () => {
      const own = await company();
      const id = await hire(own);
      await archive(own, own.night);
      expect(await refusal(give(own, [id], { shiftId: own.night }))).toBe('409 shiftId');
      expect(await refusal(change(own, [id], { change: 'SHIFT', shiftId: own.night }))).toBe('409 shiftId');
    });

    it('goes there only when nobody has it today or later, and the answer says how many people do', async () => {
      const own = await company();
      const [one, two, three] = [await hire(own, 'One'), await hire(own, 'Two'), await hire(own, 'Three')];
      const reason = 'Entered late';
      await give(own, [one, two], { from: '2026-12-01', reason });
      // Twice for one person counts once.
      await change(own, [two, three], { from: '2026-12-24', to: '2026-12-30', change: 'SHIFT', shiftId: own.morning });
      await expect(archive(own, own.morning)).rejects.toThrow('3 people have this shift today or later. Give them another shift first.');
      expect(await refusal(archive(own, own.morning))).toBe('409 archived');
      // The name can still be changed.
      expect(await refusal(as(own, (hr) => shifts.update(hr, own.morning, { name: 'Early', archived: false })))).toBe('done');

      await change(own, [two, three], { from: '2026-12-24', to: '2026-12-30' });
      await expect(archive(own, own.morning)).rejects.toThrow('2 people have');
      // From tomorrow on somebody has another one, but today still this.
      await give(own, [one, two], { from: '2026-12-25', shiftId: own.night });
      await expect(archive(own, own.morning)).rejects.toThrow('2 people have');
      await give(own, [one, two], { shiftId: own.night });
      // A line that comes later counts too.
      await give(own, [one], { from: '2027-02-01' });
      await expect(archive(own, own.morning)).rejects.toThrow('1 person has this shift today or later.');
      await takeBack(own, (await row(own, one)).coming.at(-1)!.id);
      expect(await refusal(archive(own, own.morning))).toBe('done');
      // Days before keep it, with its times.
      expect((await row(own, one)).days[2]).toMatchObject({ date: '2026-12-23', kind: 'SHIFT', shift: { name: 'Early', starts: '09:00' } });
    });

    it('people who have left do not count, somebody who leaves later does until then', async () => {
      const own = await company();
      const [gone, leaving, old] = [await hire(own, 'Gone'), await hire(own, 'Leaving'), await hire(own, 'Long ago')];
      await give(own, [gone, leaving, old], { from: '2026-12-01', reason: 'Entered late' });
      await change(own, [gone, leaving, old], { from: '2026-12-26', to: '2026-12-26', change: 'SHIFT', shiftId: own.night });
      await edit(own, gone, { status: 'EXITED', exitDate: '2026-12-23' });
      await prisma.employee.update({ where: { id: old }, data: { status: 'EXITED' } });
      await edit(own, leaving, { exitDate: '2026-12-25' });
      await expect(archive(own, own.morning)).rejects.toThrow('1 person has');
      // After the last working day there is no shift any more.
      expect(await refusal(archive(own, own.night))).toBe('done');
      at('2026-12-25T18:31:00Z');
      expect(await refusal(archive(own, own.morning))).toBe('done');
    });

    it('giving and archiving at the same moment: one of them is refused', async () => {
      const own = await company();
      for (let round = 0; round < 6; round++) {
        const id = await hire(own, `Round ${round}`);
        const shiftId = await addShift(own, `Round ${round}`);
        const giving = () => (round % 2 ? give(own, [id], { shiftId }) : change(own, [id], { change: 'SHIFT', shiftId }));
        const done = await Promise.all([refusal(giving()), refusal(archive(own, shiftId))]);
        expect(['done,409 archived', '409 shiftId,done']).toContain(done.join());
      }
    });
  });

  it('two people saving at the same moment never make two lines for one person and day', async () => {
    const own = await company();
    const ids = [await hire(own, 'One'), await hire(own, 'Two'), await hire(own, 'Three')];
    const orders = [ids, [...ids].reverse(), [ids[1]], ids];
    const done = await Promise.all([
      ...orders.map((some, n) => refusal(give(own, some, { shiftId: n % 2 ? own.night : own.morning, weeklyOffs: [n], from: '2027-01-01' }))),
      ...orders.map((some, n) => refusal(change(own, some, { from: '2026-12-24', to: '2026-12-31', ...(n % 2 ? { change: 'SHIFT', shiftId: own.night } : {}) }))),
    ]);
    expect(new Set(done)).toEqual(new Set(['done']));
    expect(await prisma.hrUsualShift.count({ where: { companyId: own.companyId } })).toBe(3);
    expect(await prisma.hrRosterDay.count({ where: { companyId: own.companyId } })).toBe(24);
    // Each call wrote all of its people or came after another one: whoever was in every call has one state.
    const rows = (await list(own)).data;
    expect(new Set(rows.filter((one) => one.name !== 'Two').map((one) => JSON.stringify([one.coming.map(({ shift, weeklyOffs }) => [shift, weeklyOffs]), one.days]))).size).toBe(1);
  });

  describe('the home shop', () => {
    it('starts with one line from any day, for a shop and for none', async () => {
      const own = await company();
      expect(await homeLines(await hire(own))).toEqual([['any', own.shopIds[0]]]);
      expect(await homeLines(await hire(own, 'Office', { shopId: null }))).toEqual([['any', null]]);
    });

    it('a move holds from today; a second one on the same day replaces it; other changes write nothing', async () => {
      const own = await company(['Main', 'Second', 'Third']);
      const [main, second, third] = own.shopIds;
      const id = await hire(own);
      await edit(own, id, { designation: 'Lead', shopId: main });
      expect(await homeLines(id)).toEqual([['any', main]]);
      await edit(own, id, { shopId: second });
      await edit(own, id, { shopId: third });
      expect(await homeLines(id)).toEqual([['any', main], ['2026-12-24', third]]);
      // 00:01 on the 25th in India.
      at('2026-12-24T18:31:00Z');
      await edit(own, id, { shopId: null });
      expect(await homeLines(id)).toEqual([['any', main], ['2026-12-24', third], ['2026-12-25', null]]);

      await addHoliday(own, '2026-12-23', 'Of third', third);
      await addHoliday(own, '2026-12-24', 'Of third', third);
      await addHoliday(own, '2026-12-25', 'Of third', third);
      await addHoliday(own, '2026-12-26', 'For all');
      expect((await week(own, id)).slice(2)).toEqual(['23 NO_SHIFT', '24 HOLIDAY (Of third)', '25 NO_SHIFT', '26 HOLIDAY (For all)', '27 NO_SHIFT']);
    });

    it('somebody an older server saved has the shop of the record on every day, and keeps it for past days when moved', async () => {
      const own = await company();
      const [main, second] = own.shopIds;
      const { id } = await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: 'OLD', name: 'Old', shopId: main } });
      await addHoliday(own, '2026-12-21', 'Of main', main);
      expect((await week(own, id))[0]).toBe('21 HOLIDAY (Of main)');
      expect(await names(own, { shopId: main })).toEqual(['Old']);
      await edit(own, id, { shopId: second });
      expect(await homeLines(id)).toEqual([['any', main], ['2026-12-24', second]]);
      expect((await week(own, id))[0]).toBe('21 HOLIDAY (Of main)');
      // Moved by an older server: the next edit here writes the line it left out.
      await prisma.employee.update({ where: { id }, data: { shopId: main } });
      at('2026-12-25T06:30:00Z');
      await edit(own, id, { designation: 'Lead' });
      expect(await homeLines(id)).toEqual([['any', main], ['2026-12-24', second], ['2026-12-25', main]]);
    });

    it('the next start writes the lines an older server left out, dated today, and nothing else', async () => {
      const own = await company();
      const [main, second] = own.shopIds;
      const [moved, stays] = [await hire(own, 'Moved'), await hire(own, 'Stays')];
      await prisma.employee.update({ where: { id: moved }, data: { shopId: second } });
      const { id: added } = await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: 'OLD', name: 'Added', shopId: second } });
      await addHoliday(own, '2026-12-23', 'Of second', second);
      await addHoliday(own, '2026-12-25', 'Of second', second);
      const upkeep = new JobUpkeepService(prisma, new HrOffice({ isEnabled: async () => false } as never));
      await upkeep.run();
      const written = [[['any', main], ['2026-12-24', second]], [['any', second]], [['any', main]]];
      expect([await homeLines(moved), await homeLines(added), await homeLines(stays)]).toEqual(written);
      // Without anybody saving them again.
      expect((await row(own, moved)).shop?.name).toBe('Second');
      expect((await week(own, moved)).slice(2, 5)).toEqual(['23 NO_SHIFT', '24 NO_SHIFT', '25 HOLIDAY (Of second)']);
      expect(await names(own, { shopId: second, from: '2026-12-24' })).toEqual(['Added', 'Moved']);
      at('2026-12-26T06:30:00Z');
      await upkeep.run();
      expect([await homeLines(moved), await homeLines(added), await homeLines(stays)]).toEqual(written);
    });

    it('two moves at the same moment leave one line, and it is the shop of the record', async () => {
      const own = await company(['Main', 'Second', 'Third']);
      const id = await hire(own);
      await Promise.all([1, 2, 1, 2].map((n) => edit(own, id, { shopId: own.shopIds[n] })));
      const { shopId } = await prisma.employee.findUniqueOrThrow({ where: { id } });
      expect(await homeLines(id)).toEqual([['any', own.shopIds[0]], ['2026-12-24', shopId]]);
    });

    it('a shop that is deleted for good becomes empty in the lines, as on the employee', async () => {
      const own = await company(['Main', 'Mistyped']);
      const [main, mistyped] = own.shopIds;
      const id = await hire(own, 'Asha', { shopId: mistyped });
      await give(own, [id], { from: '2026-12-01', reason: 'Entered late' });
      await edit(own, id, { shopId: main });
      const before = await week(own, id);
      // Deleting asks only the database; the plan and the branding are not needed for it.
      await as(own, (hr) => new ShopsService(prisma, {} as never, {} as never, {} as never).remove(hr, mistyped));
      expect(await homeLines(id)).toEqual([['any', null], ['2026-12-24', main]]);
      // Such a shop had no holidays of its own, so no day changes.
      expect(await week(own, id)).toEqual(before);
    });
  });

  describe('leaving', () => {
    it('without a last working day it is today in the company, and the history says so', async () => {
      const own = await company();
      const [exited, archived] = [await hire(own, 'Exited'), await hire(own, 'Archived')];
      await give(own, [exited, archived], { from: '2026-12-01', reason: 'Entered late' });
      // 00:01 on the 25th in India, still the 24th in Greenwich.
      at('2026-12-24T18:31:00Z');
      await edit(own, exited, { status: 'EXITED' });
      await edit(own, archived, { isActive: false });
      for (const [id, field] of [[exited, 'status'], [archived, 'isActive']]) {
        expect((await week(own, id)).slice(3)).toEqual(['24 SHIFT Morning', '25 SHIFT Morning', '26 NOT_WORKING', '27 NOT_WORKING']);
        const [line] = (await as(own, (hr) => history.list(hr, { employeeId: id, kind: 'employee' }))).data;
        expect(line.changes).toEqual([{ field: 'exitDate', from: null, to: '2026-12-25' }, expect.objectContaining({ field })]);
      }
      const added = await hire(own, 'Added as exited', { status: 'EXITED' });
      expect((await prisma.employee.findUniqueOrThrow({ where: { id: added } })).exitDate).toEqual(new Date('2026-12-25'));
    });

    it('taken back: the last day must be cleared first, on the same day and later', async () => {
      const own = await company();
      const id = await hire(own);
      await give(own, [id]);
      await edit(own, id, { isActive: false });
      expect(await refusal(edit(own, id, { isActive: true }))).toBe('409');
      at('2026-12-26T06:30:00Z');
      expect(await refusal(edit(own, id, { isActive: true }))).toBe('409');
      await edit(own, id, { isActive: true, exitDate: null });
      expect((await week(own, id)).slice(3)).toEqual(['24 SHIFT Morning', '25 SHIFT Morning', '26 SHIFT Morning', '27 OFF']);
    });
  });

  describe('the list', () => {
    it('holds everybody who works here on at least one of the days, also people who have left since', async () => {
      const own = await company();
      await hire(own, 'Stays');
      await hire(own, 'Left on Monday', { exitDate: '2026-12-21', status: 'EXITED' });
      await hire(own, 'Left before', { exitDate: '2026-12-20', status: 'EXITED' });
      await hire(own, 'Joins on Sunday', { joiningDate: '2026-12-27' });
      await hire(own, 'Joins after', { joiningDate: '2026-12-28' });
      await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: 'OLD', name: 'Left without a day', status: 'EXITED' } });
      expect(await names(own)).toEqual(['Joins on Sunday', 'Left on Monday', 'Stays']);
      const left = (await list(own)).data[1];
      expect(short(left)).toEqual(['21 NO_SHIFT', '22 NOT_WORKING', '23 NOT_WORKING', '24 NOT_WORKING', '25 NOT_WORKING', '26 NOT_WORKING', '27 NOT_WORKING']);
      expect(await names(own, { from: '2026-12-20', to: '2026-12-20' })).toEqual(['Left before', 'Left on Monday', 'Stays']);
    });

    it('takes at most 31 days, the last not before the first', async () => {
      const own = await company();
      expect(await refusal(list(own, { from: '2026-12-01', to: '2026-12-31' }))).toBe('done');
      expect(await refusal(list(own, { from: '2026-12-01', to: '2027-01-01' }))).toBe('400 to');
      expect(await refusal(list(own, { from: '2026-12-02', to: '2026-12-01' }))).toBe('400 to');
    });

    it('goes by name, and pages through people with one name without missing or repeating anybody', async () => {
      const own = await company();
      for (const name of ['Bala', 'Asha', 'Bala', 'chitra', 'Bala', 'Devi']) await hire(own, name);
      const inOrder = (await as(own, (hr) => employees.list(hr, { take: 100 }))).data.map(({ id }) => id);
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const { data, meta } = await list(own, { take: 2, cursor });
        expect(meta).toEqual({ nextCursor: seen.length < 4 ? data[1].employeeId : null, limit: 2, hasMore: seen.length < 4 });
        seen.push(...data.map((one) => one.employeeId));
        cursor = meta.nextCursor ?? undefined;
      } while (cursor);
      expect(seen).toEqual(inOrder);
    });

    it('finds by name, number, email and phone, letter by letter', async () => {
      const own = await company();
      await hire(own, 'Asha Rao', { employeeCode: 'EMP-7', email: 'asha@example.com', phone: '9000000001' });
      await hire(own, '100% Bala');
      for (const search of ['asha', 'RAO', 'emp-7', 'ASHA@', '0000001']) expect(await names(own, { search })).toEqual(['Asha Rao']);
      expect(await names(own, { search: '%' })).toEqual(['100% Bala']);
      expect(await names(own, { search: '_' })).toEqual([]);
    });

    it('by shop: whoever belongs to it on at least one of the days, with the shop of their last day in it', async () => {
      const own = await company();
      const [main, second] = own.shopIds;
      const [moves] = [await hire(own, 'Moves'), await hire(own, 'Stays'), await hire(own, 'Nowhere', { shopId: null }), await hire(own, 'Second', { shopId: second })];
      await edit(own, moves, { shopId: second });
      const before = { from: '2026-12-14', to: '2026-12-20' };
      const after = { from: '2026-12-28', to: '2027-01-03' };
      expect(await names(own, { shopId: main })).toEqual(['Moves', 'Stays']);
      expect(await names(own, { shopId: second })).toEqual(['Moves', 'Second']);
      expect(await names(own, { shopId: main, ...before })).toEqual(['Moves', 'Stays']);
      expect(await names(own, { shopId: second, ...before })).toEqual(['Second']);
      expect(await names(own, { shopId: main, ...after })).toEqual(['Stays']);
      expect(await names(own, { shopId: 'none' })).toEqual(['Nowhere']);
      expect(await names(own)).toEqual(['Moves', 'Nowhere', 'Second', 'Stays']);
      const shopIn = async (query: Partial<ListRosterDto>) => (await row(own, moves, query)).shop?.name;
      expect([await shopIn(before), await shopIn({}), await shopIn(after)]).toEqual(['Main', 'Second', 'Second']);
      // Put right after they left: it holds from their last day.
      const gone = await hire(own, 'Gone', { exitDate: '2026-12-22', status: 'EXITED' });
      await edit(own, gone, { shopId: second });
      expect(await homeLines(gone)).toEqual([['any', main], ['2026-12-22', second]]);
      expect(await names(own, { shopId: main })).toEqual(['Gone', 'Moves', 'Stays']);
      expect((await row(own, gone)).shop?.name).toBe('Second');
      expect((await list(own)).data.find((one) => one.name === 'Nowhere')!.shop).toBeNull();
    });
  });

  it('writes one line for each person whose roster changed, under the kind "setup"', async () => {
    const own = await company();
    const [one, two] = [await hire(own, 'One'), await hire(own, 'Two')];
    await give(own, [one, two], { weeklyOffs: [1, 0] });
    await give(own, [one], { from: '2027-01-01', weeklyOffs: [] });
    await change(own, [one], { change: 'SHIFT', shiftId: own.night });
    await change(own, [one, two], { to: '2026-12-29' });
    await change(own, [one, two], { from: '2026-12-29', to: '2026-12-30', change: 'USUAL' });
    // Nothing to change: no line.
    await change(own, [one, two], { from: '2026-12-29', to: '2026-12-30', change: 'USUAL' });
    await change(own, [one, two]);
    const all = (await lines(own)).map((line) => [line.employee!.name, line.action, line.changes, line.reason]);
    const of = (name: string) => all.filter(([who]) => who === name).map(([, ...rest]) => rest);
    const field = (name: string, to: string, from: string | null = null) => ({ field: name, from, to });
    const [set, off, back] = [
      ['USUAL_SHIFT_SET', [field('shift', 'Morning'), field('weeklyOffs', 'Sunday, Monday'), field('from', '2026-12-24')], null],
      ['ROSTER_DAYS_CHANGED', [field('days', '2026-12-28 to 2026-12-29'), field('to', 'Day off')], null],
      ['ROSTER_DAYS_CHANGED', [field('days', '2026-12-29 to 2026-12-30'), field('to', 'Usual shift')], null],
    ];
    expect(of('Two')).toEqual([set, off, back]);
    expect(of('One')).toEqual([
      set,
      ['USUAL_SHIFT_SET', [field('weeklyOffs', 'none', 'Sunday, Monday'), field('from', '2027-01-01')], null],
      ['ROSTER_DAYS_CHANGED', [field('days', '2026-12-28'), field('to', 'Night')], null],
      off, back,
    ]);
    // One entry in the general log for each call that changed something.
    expect(await prisma.auditLog.count({ where: { companyId: own.companyId, entityType: 'ROSTER' } })).toBe(5);
  });

  it('the database holds the cheap rules itself', async () => {
    const own = await company();
    const employeeId = await hire(own);
    const line = { companyId: own.companyId, employeeId };
    const usual = { ...line, shiftId: own.morning, validFrom: new Date('2027-01-05'), weeklyOffs: [0, 3, 6] };
    await prisma.hrUsualShift.create({ data: usual });
    const next = { ...usual, validFrom: new Date('2027-01-06') };
    await prisma.hrRosterDay.create({ data: { ...line, date: new Date('2027-01-05') } });
    const bad: [string, () => Prisma.PrismaPromise<unknown>][] = [
      ['two usual lines of a day', () => prisma.hrUsualShift.create({ data: usual })],
      ['four days off', () => prisma.hrUsualShift.create({ data: { ...next, weeklyOffs: [0, 1, 2, 3] } })],
      ['one day off twice', () => prisma.hrUsualShift.create({ data: { ...next, weeklyOffs: [3, 3] } })],
      ['an eighth day', () => prisma.hrUsualShift.create({ data: { ...next, weeklyOffs: [7] } })],
      ['two roster days of a day', () => prisma.hrRosterDay.create({ data: { ...line, date: new Date('2027-01-05'), shiftId: own.night } })],
      ['two first shops', () => prisma.hrHomeShop.create({ data: line })],
    ];
    for (const [what, write] of bad) expect([what, await write().then(() => 'written', () => 'refused')]).toEqual([what, 'refused']);
    await prisma.hrUsualShift.create({ data: { ...next, weeklyOffs: [] } });
  });
});
