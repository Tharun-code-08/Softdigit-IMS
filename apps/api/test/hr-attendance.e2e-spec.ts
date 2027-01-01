import { randomUUID } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import sharp from 'sharp';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { lockEmployee } from '../src/common/auth/staff-phones';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { LocalStorageProvider } from '../src/common/storage/local-storage.provider';
import { StorageProviderFactory } from '../src/common/storage/storage-provider.factory';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import type { ChangeDto } from '../src/modules/attendance/attendance.dto';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { MeService } from '../src/modules/attendance/me.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { OpenPunchService } from '../src/modules/attendance/open-punch.service';
import { PunchPhotosService } from '../src/modules/attendance/punch-photos.service';
import type { PunchAnswerDto, PunchBodyDto, PunchLocationDto } from '../src/modules/attendance/punches.dto';
import { PunchesService } from '../src/modules/attendance/punches.service';
import type { Report } from '../src/modules/attendance/report-lines';
import { AttendanceReportsService } from '../src/modules/attendance/reports.service';
import type { TeamRange } from '../src/modules/attendance/team-today';
import { TeamTodayService } from '../src/modules/attendance/team-today.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { SaveHrShopDto } from '../src/modules/hr-setup/hr-shops.dto';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MAIN = { latitude: 13.0827, longitude: 80.2707 };
const PLACE = { ...MAIN, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: '2026-11-01' } as const satisfies SaveHrShopDto;
const AT_MAIN: PunchLocationDto = { ...MAIN, accuracy: 12.5, ageSeconds: 3, mock: false };
/** 300 m from the shop. */
const AWAY: PunchLocationDto = { ...AT_MAIN, latitude: 13.0854 };
/** An instant of December 2026 by the clocks in India: "24 08:58". */
const india = (text: string) => new Date(`2026-12-${text.replace(' ', 'T')}:00+05:30`).toISOString();
const PRESENT = { kind: 'RESULT', first: 'PRESENT', second: 'PRESENT' } as const;
const ABSENT = { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' } as const;
const NOT_FOUND = 'This person was not found. Load the page again.';

/** What HR sees and changes, on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('The attendance pages (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let audit: AuditService;
  let office: HrOffice;
  let storage: StorageService;
  let punches: PunchesService;
  let photos: PunchPhotosService;
  let mine: MyAttendanceService;
  let attendance: AttendanceService;
  let changes: AttendanceChangesService;
  let reports: AttendanceReportsService;
  let opener: OpenPunchService;
  let team: TeamTodayService;
  let history: HrHistoryService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let roster: RosterService;
  let employees: EmployeesService;
  let roles: Record<string, string>;
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  const uploads = mkdtempSync(join(tmpdir(), 'hr-attendance-'));
  const savedKeys = { SECRET_VAULT_KEYS: process.env.SECRET_VAULT_KEYS, SECRET_VAULT_ACTIVE_KEY: process.env.SECRET_VAULT_ACTIVE_KEY };
  const vaultKey = (byte: number) => `ha${byte}:${Buffer.alloc(32, byte).toString('base64')}`;
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  let queries: ReturnType<typeof countQueries>;
  jest.setTimeout(180_000);

  type Company = { hr: RequestUser; companyId: string; main: string; second: string; day: string; night: string };
  type Worker = { of: Company; id: string; userId: string; device: string };
  const RIGHTS = ['employee:read', 'employee:write', 'attendance:private'];

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `ha-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }

  /** Two shops, attendance from 1 November, a day shift with a rest and a night shift. */
  async function company(place: Partial<SaveHrShopDto> = {}): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HA${tag}${n}`, companyName: `Attendance ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const shop = async (shopName: string) => {
      const s = ++seq;
      return (await prisma.shop.create({ data: { companyId, shopNumber: `HA-${tag}-${s}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ha-${tag.toLowerCase()}-${s}@e2e.local` } })).id;
    };
    const [main, second] = [await shop('Main'), await shop('Second')];
    const id = await account('The Owner', RoleName.OWNER, companyId);
    const own: Company = { companyId, main, second, day: '', night: '', hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [main, second], permissions: RIGHTS } };
    for (const one of [main, second]) await as(own, (hr) => shops.save(hr, one, { ...PLACE, ...place }));
    own.day = (await as(own, (hr) => shifts.add(hr, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    own.night = (await as(own, (hr) => shifts.add(hr, { name: 'Night', starts: '22:00', ends: '06:00', restFrom: null, restTo: null, graceMinutes: 0 }))).id;
    return own;
  }

  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>, more: Partial<RequestUser> = {}) =>
    TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn({ ...of.hr, ...more }));

  /** Somebody of the main shop with the day shift every day from 1 November, signed in on their phone. */
  async function worker(of: Company, more: Partial<CreateEmployeeDto> = {}): Promise<Worker> {
    const userId = await account('Login', RoleName.STAFF, of.companyId);
    const { id } = await as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, shopId: of.main, userId, ...more }));
    await as(of, (hr) => roster.giveUsual(hr, { employeeIds: [id], shiftId: of.day, weeklyOffs: [], from: '2026-11-01', reason: 'Entered late' }));
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, userId, device };
  }
  /** Many at once, without a login. The name says the order. */
  async function crowd(of: Company, count: number): Promise<string[]> {
    const people = Array.from({ length: count }, (_, n) => ({ id: randomUUID(), companyId: of.companyId, employeeCode: `C${++seq}`, name: `Crowd ${String(n).padStart(3, '0')}`, shopId: of.main }));
    await prisma.employee.createMany({ data: people });
    await prisma.hrHomeShop.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shopId: of.main })) });
    await prisma.hrUsualShift.createMany({ data: people.map(({ id }) => ({ companyId: of.companyId, employeeId: id, shiftId: of.day, weeklyOffs: [], validFrom: new Date('2026-11-01') })) });
    return people.map(({ id }) => id);
  }

  const appOf = ({ of, userId, device }: Worker) => [{ ...of.hr, id: userId, role: RoleName.STAFF, permissions: [] as string[], appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device }] as const;
  /** A tap at a time, "24 08:58", that arrives at once, or when `arrives` says, and its photo with it. The clock stays there. */
  async function tap(who: Worker, time: string, { arrives = time, photoComes = true, ...more }: Partial<PunchBodyDto> & { arrives?: string; photoComes?: boolean } = {}): Promise<PunchAnswerDto> {
    clock(arrives);
    const secondsAgo = (Date.parse(india(arrives)) - Date.parse(india(time))) / 1000;
    const body: PunchBodyDto = { key: randomUUID(), kind: 'IN', secondsAgo, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: AT_MAIN, noLocation: null, photo: true, ...more };
    const answer = await as(who.of, () => punches.receive(...appOf(who), body));
    if (photoComes) await prisma.hrPunch.update({ where: { id: answer.punch.id }, data: { photo: 'HERE' } });
    return answer;
  }
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string | number) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const clock = (text: string) => at(india(text));

  const dayOf = async (who: Pick<Worker, 'of' | 'id'>, day: string, more?: Partial<RequestUser>) => as(who.of, (hr) => attendance.ofPerson(hr, who.id, `2026-12-${day}`), more);
  const appDay = async (who: Worker, day: string) => (await as(who.of, () => mine.days(...appOf(who), { from: `2026-12-${day}`, to: `2026-12-${day}` })))[0];
  const decide = (of: Company, ids: string[], verdict: 'ACCEPTED' | 'REJECTED', reason?: string, more?: Partial<RequestUser>) => as(of, (hr) => changes.decide(hr, { ids, verdict, reason }), more);
  const correct = (who: Pick<Worker, 'of' | 'id'>, day: string, change: ChangeDto, { preview = false, reason = 'Phone was empty', ...more }: Partial<RequestUser> & { preview?: boolean; reason?: string } = {}) =>
    as(who.of, (hr) => changes.correct(hr, { days: [{ employeeId: who.id, date: `2026-12-${day}` }], change, reason, preview }), more);
  const confirm = (of: Company, ends: [Pick<Worker, 'id'>, string, string?][], more?: Partial<RequestUser>) =>
    as(of, (hr) => changes.confirm(hr, { days: ends.map(([{ id }, day, time = '18:00']) => ({ employeeId: id, date: `2026-12-${day}`, time: india(`${day} ${time}`) })) }), more);
  /** The sentences of an answer, null where it was done. */
  const problems = ({ results }: { results: { problem: string | null }[] }) => results.map(({ problem }) => problem);
  const linesOf = async (who: Pick<Worker, 'of' | 'id'>) =>
    (await as(who.of, (hr) => history.list(hr, { employeeId: who.id, take: 100 }))).data.filter(({ action }) => /^(CHECK_INS|DAY|CORRECTION)/.test(action)).reverse().map(({ action, reason, changes: all }) => ({ action, reason, changes: all }));
  const auditOf = ({ companyId }: Company, entityType = 'ATTENDANCE') => prisma.auditLog.findMany({ where: { companyId, entityType }, orderBy: { createdAt: 'asc' } });
  const corrections = (employeeId: string) => prisma.hrDayCorrection.findMany({ where: { employeeId }, orderBy: { correctedAt: 'asc' } });

  /** A shift on a holiday of the company. Without `phone` HR marks the days of this person. */
  async function onHoliday(who: Pick<Worker, 'of' | 'id'>, day: string, { phone = false } = {}): Promise<void> {
    const { companyId } = who.of;
    const date = new Date(`2026-12-${day}`);
    if (!(await prisma.hrHoliday.count({ where: { companyId, date } }))) await prisma.hrHoliday.create({ data: { companyId, date, name: 'Local holiday', kind: 'FESTIVAL', allShops: true } });
    if (!phone) await prisma.hrPersonCheckInRule.create({ data: { companyId, employeeId: who.id, validFrom: date, way: 'HR_MARKS', outside: false, reason: 'x' } });
    await as(who.of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: `2026-12-${day}`, to: `2026-12-${day}`, change: 'SHIFT', shiftId: who.of.day, reason: 'Needed' }));
  }
  /** Leaves the day as it is, as HR sees it now or saw it before. */
  const keepDay = async (who: Pick<Worker, 'of' | 'id'>, day: string, { seen, reason = 'Nobody worked', by }: { seen?: string; reason?: string; by?: Partial<RequestUser> } = {}) => {
    const saw = seen ?? (await dayOf(who, day)).seen;
    return as(who.of, (hr) => changes.keepDay(hr, { employeeId: who.id, date: `2026-12-${day}` }, { reason, seen: saw }), by);
  };

  /** Status with the code or the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    audit = new AuditService(prisma);
    office = new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as unknown as FeatureFlagsService);
    const on = { isEnabled: async () => true } as unknown as FeatureFlagsService;
    const me = new MeService(prisma, new StaffPhonesService(prisma, audit));
    const config = { get: (key: string, otherwise?: string) => (key === 'UPLOAD_STORAGE_DIR' ? uploads : otherwise) } as unknown as ConfigService;
    storage = new StorageService(new StorageProviderFactory(config, new LocalStorageProvider(config), {} as never, {} as never), new TenantStorageService(prisma, new TenantUsageService(prisma, config, audit), audit));
    punches = new PunchesService(prisma, on, me, { isOn: async () => false } as never);
    photos = new PunchPhotosService(prisma, me, storage, { isAsked: async () => false } as never);
    mine = new MyAttendanceService(prisma, on, me);
    attendance = new AttendanceService(prisma, audit, office);
    team = new TeamTodayService(prisma, on, me);
    changes = new AttendanceChangesService(prisma, audit, office);
    reports = new AttendanceReportsService(prisma, audit, office);
    opener = new OpenPunchService(prisma, audit, office, storage, { besideCheckIn: async () => null } as never);
    history = new HrHistoryService(prisma, office);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    roster = new RosterService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
  });
  beforeEach(() => {
    clock('28 12:00');
    process.env.SECRET_VAULT_KEYS = vaultKey(1);
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
  });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    for (const [name, value] of Object.entries(savedKeys)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(uploads, { recursive: true, force: true });
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('company separation', () => {
    it('everything of another company is answered like something that does not exist', async () => {
      const [a, b] = [await company(), await company()];
      const [own, theirs] = [await worker(a), await worker(b)];
      const { punch } = await tap(theirs, '24 09:00', { location: AWAY });
      clock('28 12:00');
      await correct(theirs, '24', PRESENT);
      const [{ id: correction }] = await corrections(theirs.id);

      for (const id of [theirs.id, randomUUID()]) {
        const line = { employeeId: id, name: '', date: '2026-12-24', ok: false, problem: NOT_FOUND, before: null, after: null };
        expect(await refusal(dayOf({ of: a, id }, '24'))).toBe('404');
        expect(await correct({ of: a, id }, '24', ABSENT)).toEqual({ done: 0, results: [line] });
        expect(await correct({ of: a, id }, '24', ABSENT, { preview: true })).toEqual({ done: 0, results: [line] });
        expect(await confirm(a, [[{ id }, '24']])).toEqual({ done: 0, results: [line] });
        expect(await refusal(keepDay({ of: a, id }, '24', { seen: 'x' }))).toBe('404');
      }
      for (const id of [punch.id, randomUUID()]) {
        expect(await decide(a, [id], 'REJECTED', 'Not you')).toEqual({ done: 0, results: [{ employeeId: '', name: '', date: '', ok: false, problem: 'This check-in was not found. Load the page again.', before: null, after: null }] });
        expect(await refusal(as(a, (hr) => opener.open(hr, id)))).toBe('404');
      }
      for (const id of [correction, randomUUID()]) {
        expect(await refusal(as(a, (hr) => changes.undo(hr, id)))).toBe('404');
        expect(await refusal(as(a, (hr) => changes.keep(hr, id)))).toBe('404');
      }
      for (const shopId of [b.main, randomUUID()]) {
        expect(await as(a, (hr) => attendance.ofDay(hr, { date: '2026-12-24', shopId }))).toEqual([]);
        expect((await as(a, (hr) => attendance.ofMonth(hr, { month: '2026-12', shopId }))).data).toEqual([]);
        expect(await refusal(as(a, (hr) => attendance.exported(hr, { from: '2026-12-01', to: '2026-12-31', shopId, people: 1 })))).toBe('400 shopId');
      }
      expect((await as(a, (hr) => attendance.ofDay(hr, { date: '2026-12-24' }))).map(({ employeeId }) => employeeId)).toEqual([own.id]);
      // A cursor of another company shows nothing of it, and nothing changed there.
      expect((await as(a, (hr) => attendance.ofMonth(hr, { month: '2026-12', cursor: theirs.id }))).data).toEqual([]);
      expect(await prisma.hrPunchDecision.count({ where: { companyId: b.companyId } })).toBe(0);
      expect((await dayOf(theirs, '24')).day).toMatchObject({ first: 'PRESENT', corrected: { result: { id: correction } } });
    });

    it('the database hides and refuses the rows itself, and one without its content', async () => {
      const [a, b] = [await company(), await company()];
      const who = await worker(b);
      await correct(who, '24', PRESENT);
      const row = { companyId: b.companyId, employeeId: who.id, date: new Date('2026-12-23'), reason: 'x', basis: {}, correctedAt: new Date() };
      const result = { ...row, kind: 'RESULT', first: 'PRESENT', second: 'PRESENT' } as const;
      expect(await as(b, () => prisma.hrDayCorrection.count())).toBe(1);
      expect(await as(a, () => prisma.hrDayCorrection.count())).toBe(0);
      expect(await as(a, () => prisma.hrDayCorrection.updateMany({ data: { undoneAt: new Date() } }))).toEqual({ count: 0 });
      await expect(as(a, () => prisma.hrDayCorrection.create({ data: result }))).rejects.toThrow(/row-level security/);
      const wrong: Partial<Prisma.HrDayCorrectionUncheckedCreateInput>[] = [
        { kind: 'TIMES' }, { kind: 'TIMES', checkIn: new Date(), first: 'PRESENT' }, { kind: 'RESULT' }, { ...result, checkIn: new Date() },
      ];
      const kept = { companyId: b.companyId, employeeId: who.id, date: new Date('2026-12-23'), reason: 'x', basis: {}, keptAt: new Date() };
      await as(b, () => prisma.hrDayKept.create({ data: kept }));
      expect(await as(b, () => prisma.hrDayKept.count())).toBe(1);
      expect(await as(a, () => prisma.hrDayKept.count())).toBe(0);
      expect(await as(a, () => prisma.hrDayKept.deleteMany())).toEqual({ count: 0 });
      await expect(as(a, () => prisma.hrDayKept.create({ data: kept }))).rejects.toThrow(/row-level security/);
      for (const more of wrong) await expect(as(b, () => prisma.hrDayCorrection.create({ data: { ...row, ...more } as Prisma.HrDayCorrectionUncheckedCreateInput }))).rejects.toThrow(/hr_day_corrections_content_check/);
    });

    it.each(['20270709000000_hr_day_corrections', '20270725000000_hr_day_kept', '20270728000000_hr_leave_days', '20270728010000_hr_half_results'])('the migration %s can run again on a database that has it', async (name) => {
      const sql = readFileSync(join(__dirname, `../prisma/migrations/${name}/migration.sql`), 'utf8');
      for (let run = 0; run < 2; run += 1) await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    });
  });

  describe('with an HR role', () => {
    it('only the Owner and HR see and change it, and only the Owner changes their own', async () => {
      const of = await company();
      const who = await worker(of);
      const colleague = await worker(of, { name: 'Bala' });
      const [{ punch }, { punch: theirs }] = [await tap(who, '24 09:00', { location: AWAY }), await tap(colleague, '24 09:05', { location: AWAY })];
      clock('28 12:00');
      await correct(who, '22', PRESENT);
      const [{ id: correction }] = await corrections(who.id);
      withHrRole.add(of.companyId);
      const [admin, hr, own, owner] = [{ role: RoleName.ADMIN }, { role: RoleName.ADMIN, isHr: true }, { role: RoleName.ADMIN, isHr: true, id: who.userId }, { id: who.userId }];

      const everything = (by: Partial<RequestUser>) => Promise.all([
        refusal(as(of, (user) => attendance.ofDay(user, { date: '2026-12-24' }), by)), refusal(as(of, (user) => attendance.ofMonth(user, { month: '2026-12' }), by)), refusal(dayOf(who, '24', by)),
        refusal(as(of, (user) => attendance.exported(user, { from: '2026-12-01', to: '2026-12-31', people: 2 }), by)), refusal(as(of, (user) => opener.open(user, punch.id), by)),
        refusal(correct(who, '24', PRESENT, { ...by, preview: true })), refusal(correct(who, '24', PRESENT, by)), refusal(decide(of, [punch.id], 'ACCEPTED', undefined, by)), refusal(confirm(of, [[who, '24']], by)),
        refusal(as(of, (user) => changes.undo(user, correction), by)), refusal(as(of, (user) => changes.keep(user, correction), by)), refusal(keepDay(who, '24', { seen: 'x', by })),
      ]);
      expect(new Set(await everything(admin))).toEqual(new Set(['403 PEOPLE_READ_ONLY']));

      const OWN = 'This is your own record. Only the Owner can change it.';
      expect(await dayOf(who, '24', own)).toMatchObject({ canChange: false });
      expect(await dayOf(colleague, '24', own)).toMatchObject({ canChange: true });
      for (const preview of [true, false]) expect(problems(await correct(who, '24', PRESENT, { ...own, preview }))).toEqual([OWN]);
      expect(problems(await confirm(of, [[who, '24']], own))).toEqual([OWN]);
      expect(await refusal(as(of, (user) => changes.undo(user, correction), own))).toBe('403 OWN_RECORD');
      expect(await refusal(as(of, (user) => changes.keep(user, correction), own))).toBe('403 OWN_RECORD');
      expect(await refusal(keepDay(who, '24', { seen: 'x', by: own }))).toBe('403 OWN_RECORD');
      // Somebody who works only for HR has another login, and their record is known by its id alone.
      const alone = { role: RoleName.STAFF, isHr: true, ownEmployeeId: who.id };
      expect(await dayOf(who, '24', alone)).toMatchObject({ canChange: false });
      for (const preview of [true, false]) expect(problems(await correct(who, '24', PRESENT, { ...alone, preview }))).toEqual([OWN]);
      expect(problems(await confirm(of, [[who, '24']], alone))).toEqual([OWN]);
      expect(problems(await decide(of, [punch.id], 'ACCEPTED', undefined, alone))).toEqual([OWN]);
      expect(await refusal(as(of, (user) => changes.undo(user, correction), alone))).toBe('403 OWN_RECORD');
      expect(await refusal(as(of, (user) => changes.keep(user, correction), alone))).toBe('403 OWN_RECORD');
      expect(await refusal(keepDay(who, '24', { seen: 'x', by: alone }))).toBe('403 OWN_RECORD');
      // The colleague is done all the same.
      expect(await decide(of, [punch.id, theirs.id], 'ACCEPTED', undefined, own)).toMatchObject({ done: 1, results: [{ employeeId: who.id, name: 'Asha', date: '2026-12-24', ok: false, problem: OWN }, { employeeId: colleague.id, ok: true }] });
      expect(await prisma.hrPunchDecision.count({ where: { companyId: of.companyId } })).toBe(1);

      expect(problems(await correct(who, '24', PRESENT, hr))).toEqual([null]);
      expect(await dayOf(who, '24', owner)).toMatchObject({ canChange: true });
      expect(problems(await correct(who, '24', ABSENT, owner))).toEqual([null]);
      withHrRole.delete(of.companyId);
      // Without the role everybody with the right may.
      expect(problems(await decide(of, [punch.id], 'ACCEPTED', undefined, { role: RoleName.ADMIN, id: who.userId }))).toEqual([null]);
    });
  });

  describe('the day of everybody', () => {
    it('is there for all who work here on it, by name, with what waits', async () => {
      const of = await company({ outside: 'REFUSE' });
      const asha = await worker(of, { designation: 'Cashier' });
      const bala = await worker(of, { name: 'Bala' });
      const chitra = await worker(of, { name: 'Chitra', shopId: of.second });
      await worker(of, { name: 'Not yet here', joiningDate: '2026-12-25' });
      const { punch } = await tap(asha, '24 09:10', { location: AWAY });
      await tap(chitra, '24 09:20');
      clock('24 12:00');
      const rows = await as(of, (hr) => attendance.ofDay(hr, { date: '2026-12-24' }));
      const { employeeCode } = await prisma.employee.findUniqueOrThrow({ where: { id: asha.id } });
      expect(rows.map(({ name, waiting, day }) => [name, waiting, day.state])).toEqual([['Asha', true, 'NOT_IN'], ['Bala', false, 'NOT_IN'], ['Chitra', false, 'WORKING']]);
      expect(rows[0]).toMatchObject({ employeeId: asha.id, employeeCode, designation: 'Cashier', shop: { id: of.main, name: 'Main' } });
      // The day does not wait: the app shows it. HR sees the check-in at the door, with the metres.
      expect(rows[0].day).toMatchObject({ waitingForHr: false, punches: [{ id: punch.id, state: 'REFUSED', distance: 300, decision: null }] });
      expect(rows[2].day).toMatchObject({ lateMinutes: 20, punches: [{ distance: 0, decision: null }] });
      expect((await as(of, (hr) => attendance.ofDay(hr, { date: '2026-12-25' }))).map(({ name, day }) => [name, day.state])).toEqual([['Asha', 'COMING'], ['Bala', 'COMING'], ['Chitra', 'COMING'], ['Not yet here', 'COMING']]);
      expect(bala.id).toBe(rows[1].employeeId);
    });

    it('the shop is the home shop of that day, also after somebody moved', async () => {
      const of = await company();
      const who = await worker(of, { joiningDate: '2026-11-01' });
      const none = await worker(of, { name: 'Without a shop', shopId: undefined });
      await prisma.hrHomeShop.create({ data: { companyId: of.companyId, employeeId: who.id, shopId: of.second, validFrom: new Date('2026-12-16') } });
      const listed = async (date: string, shopId: string) => (await as(of, (hr) => attendance.ofDay(hr, { date, shopId }))).map(({ employeeId, shop }) => [employeeId, shop?.name ?? null]);
      expect(await listed('2026-12-15', of.main)).toEqual([[who.id, 'Main']]);
      expect(await listed('2026-12-15', of.second)).toEqual([]);
      expect(await listed('2026-12-16', of.main)).toEqual([]);
      expect(await listed('2026-12-16', of.second)).toEqual([[who.id, 'Second']]);
      expect(await listed('2026-12-16', 'none')).toEqual([[none.id, null]]);
      const inMonth = async (month: string, shopId: string) => (await as(of, (hr) => attendance.ofMonth(hr, { month, shopId }))).data.map(({ shop }) => shop!.name);
      expect(await inMonth('2026-11', of.main)).toEqual(['Main']);
      // By today, not by the last of the month.
      expect(await inMonth('2026-12', of.second)).toEqual(['Second']);
      clock('15 12:00');
      expect(await inMonth('2026-12', of.main)).toEqual(['Main']);
      expect(await inMonth('2026-12', of.second)).toEqual([]);
    });
  });

  describe('the team in the HR app', () => {
    const teamOf = (who: Worker) => as(who.of, () => team.today(...appOf(who)));
    const onTime = async (who: Worker, range: TeamRange) => (await as(who.of, () => team.onTime(...appOf(who), range))).bars;
    const ownerOf = ({ hr }: Company) => [{ ...hr, appDeviceId: `phone-${tag}-owner` }, { 'x-client': 'hr-app', 'x-device-id': `phone-${tag}-owner` }] as const;

    it('has the people who report to the caller, with what the attendance page says of them, and nothing that is only for HR', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      const reportsToId = lead.id;
      const asha = await worker(of, { reportsToId, designation: 'Cashier' });
      const bala = await worker(of, { name: 'Bala', reportsToId });
      const chitra = await worker(of, { name: 'Chitra', reportsToId });
      await worker(of, { name: 'Of nobody' });
      await worker(of, { name: 'From tomorrow', reportsToId, joiningDate: '2026-12-25' });
      await tap(asha, '24 08:55', { location: AWAY });
      await tap(bala, '24 09:20', { arrives: '24 09:40' });
      clock('24 12:00');
      const answer = await teamOf(lead);
      expect(answer).toEqual({
        date: '2026-12-24', serverTime: india('24 12:00'), size: 3,
        counts: { in: 2, late: 1, notIn: 1, onLeave: 0, startsLater: 0, off: 0, noShift: 0, hrMarks: 0, notStarted: 0 },
        people: [
          { employeeId: asha.id, name: 'Asha', designation: 'Cashier', place: 'IN', late: false, checkIn: india('24 08:55'), checkOut: null, closedAt: null, workFrom: india('24 09:00'), leave: null, marks: ['OUTSIDE'] },
          { employeeId: bala.id, name: 'Bala', designation: null, place: 'IN', late: true, checkIn: india('24 09:20'), checkOut: null, closedAt: null, workFrom: india('24 09:00'), leave: null, marks: ['SENT_LATER'] },
          { employeeId: chitra.id, name: 'Chitra', designation: null, place: 'NOT_IN', late: false, checkIn: null, checkOut: null, closedAt: null, workFrom: india('24 09:00'), leave: null, marks: [] },
        ],
      });
      const page = await as(of, (hr) => attendance.ofDay(hr, { date: '2026-12-24' }));
      for (const { employeeId, place, checkIn } of answer.people) expect(page.find((row) => row.employeeId === employeeId)).toMatchObject({ place, day: { checkIn } });
      // Whoever leads nobody, and the Owner, who has no employee record here.
      expect(await teamOf(asha)).toMatchObject({ size: 0, people: [] });
      expect((await as(of, () => team.today(...ownerOf(of)))).people.map(({ name }) => name)).toEqual(['Asha', 'Bala', 'Chitra', 'Lead', 'Of nobody']);
    });

    it('somebody who gets another manager, or whose last day is over, is not in it any more', async () => {
      const of = await company();
      const [lead, next] = [await worker(of, { name: 'Lead' }), await worker(of, { name: 'Next' })];
      const who = await worker(of, { reportsToId: lead.id });
      const sizes = async () => [(await teamOf(lead)).size, (await teamOf(next)).size];
      clock('24 12:00');
      expect(await sizes()).toEqual([1, 0]);
      await prisma.employee.update({ where: { id: who.id }, data: { reportsToId: next.id } });
      expect(await sizes()).toEqual([0, 1]);
      await prisma.employee.update({ where: { id: who.id }, data: { status: 'ON_NOTICE', exitDate: new Date('2026-12-24') } });
      expect(await sizes()).toEqual([0, 1]);
      clock('25 12:00');
      expect(await sizes()).toEqual([0, 0]);
    });

    it('after their own last day a manager gets neither the list nor the chart', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      await worker(of, { reportsToId: lead.id });
      await prisma.employee.update({ where: { id: lead.id }, data: { status: 'ON_NOTICE', exitDate: new Date('2026-12-24') } });
      clock('24 12:00');
      expect((await teamOf(lead)).size).toBe(1);
      clock('25 12:00');
      for (const ask of [() => teamOf(lead), () => onTime(lead, 'WEEK')]) await expect(ask()).rejects.toMatchObject({ response: { code: 'NO_TEAM' } });
    });

    it('says when a day was closed because the check-out was forgotten', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      const who = await worker(of, { reportsToId: lead.id });
      await tap(who, '24 08:55');
      clock('24 23:58');
      const [person] = (await teamOf(lead)).people;
      const { closedAt } = (await dayOf(who, '24')).day;
      expect(closedAt).not.toBeNull();
      expect(person).toMatchObject({ checkOut: null, closedAt });
    });

    it('the chart counts everybody of a team that is loaded in parts', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      const [first, last] = [await worker(of, { name: 'Asha', reportsToId: lead.id }), await worker(of, { name: 'Zara', reportsToId: lead.id })];
      await prisma.employee.updateMany({ where: { id: { in: await crowd(of, 60) } }, data: { reportsToId: lead.id } });
      await tap(first, '23 08:55');
      await tap(last, '23 08:55');
      clock('24 12:00');
      expect((await onTime(lead, 'WEEK')).find(({ from }) => from === '2026-12-23')).toEqual({ from: '2026-12-23', count: 2 });
      expect((await teamOf(lead)).size).toBe(62);
    });

    it('the chart counts who came on time, and the companies stay apart', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      const [asha, bala] = [await worker(of, { reportsToId: lead.id }), await worker(of, { name: 'Bala', reportsToId: lead.id })];
      await tap(asha, '23 08:55');
      await tap(bala, '23 08:59');
      await tap(asha, '24 08:55');
      await tap(bala, '24 09:20');
      clock('24 12:00');
      const week = await onTime(lead, 'WEEK');
      expect(week.map(({ from }) => from)).toEqual([18, 19, 20, 21, 22, 23, 24].map((day) => `2026-12-${day}`));
      expect(week.slice(-2)).toEqual([{ from: '2026-12-23', count: 2 }, { from: '2026-12-24', count: 1 }]);
      expect((await onTime(lead, 'MONTH')).map(({ from }) => from)).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
      expect((await onTime(lead, 'THREE_MONTHS')).map(({ from, count }) => [from, count])).toEqual([['2026-10-01', null], ['2026-11-01', 0], ['2026-12-01', 0]]);
      const other = await company();
      expect(await as(other, () => team.today(...ownerOf(other)))).toMatchObject({ size: 0, people: [] });
    });

    it('the chart has a day of a closed month as it was closed', async () => {
      const of = await company();
      const { companyId, hr } = of;
      const lead = await worker(of, { name: 'Lead' });
      const who = await worker(of, { reportsToId: lead.id });
      await tap(who, '23 08:55', { arrives: '24 10:00' });
      clock('24 12:00');
      const countOf = async () => (await onTime(lead, 'WEEK')).find(({ from }) => from === '2026-12-23')!.count;
      expect(await countOf()).toBe(1);
      // Closed before the check-in arrived.
      await prisma.hrCompanyRule.create({ data: { companyId, key: 'CLOSE_FROM', value: '2026-12-01', validFrom: new Date('2026-01-01'), reason: 'Test', setById: hr.id } });
      const { punches: _, ...then } = (await dayOf(who, '23')).day;
      const day = { ...then, state: 'DONE', first: 'ABSENT', second: 'ABSENT', checkIn: null } as object;
      await prisma.hrMonthLock.create({ data: { companyId, month: new Date('2026-12-01'), key: randomUUID(), lockedAt: new Date(), days: { create: { companyId, employeeId: who.id, date: new Date('2026-12-23'), day, pay: {} } } } });
      expect((await dayOf(who, '23')).day).toMatchObject({ first: 'ABSENT', checkIn: null, locked: { month: '2026-12' } });
      expect(await countOf()).toBe(0);
    });

    describe('one of them', () => {
      const memberOf = (who: Worker, id: string, month?: string) => as(who.of, () => team.member(...appOf(who), id, month));

      it('has their line of today, and the days of the month', async () => {
        const of = await company();
        const lead = await worker(of, { name: 'Lead' });
        const asha = await worker(of, { reportsToId: lead.id, designation: 'Cashier', joiningDate: '2026-12-21' });
        await tap(asha, '22 09:20');
        await tap(asha, '22 18:00', { kind: 'OUT' });
        await tap(asha, '23 08:55', { location: AWAY });
        await tap(asha, '24 08:55');
        clock('24 12:00');
        const answer = await memberOf(lead, asha.id);
        expect(answer).toMatchObject({ date: '2026-12-24', serverTime: india('24 12:00'), month: '2026-12', person: { employeeId: asha.id, name: 'Asha', designation: 'Cashier', shop: 'Main' } });
        expect(answer.today).toEqual((await teamOf(lead)).people[0]);
        expect(answer.days.map(({ date }) => date.slice(8))).toEqual(['21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31']);
        const none = { leave: null, late: false, checkIn: null, checkOut: null, kind: 'SHIFT', holiday: null, closedAutomatically: false, closed: false };
        const [d21, d22, d23, d24, d25] = answer.days;
        expect(d21).toEqual({ ...none, date: '2026-12-21', state: 'DONE', first: 'ABSENT', second: 'ABSENT', workFrom: india('21 09:00'), workTo: india('21 18:00') });
        expect(d22).toEqual({ ...none, date: '2026-12-22', state: 'DONE', first: 'PRESENT', second: 'PRESENT', late: true, checkIn: india('22 09:20'), checkOut: india('22 18:00'), workFrom: india('22 09:00'), workTo: india('22 18:00') });
        expect(d23).toMatchObject({ closedAutomatically: true, checkOut: null });
        expect([d24.state, d24.first, d25.state]).toEqual(['WORKING', null, 'COMING']);
        // The same days as on the attendance page, where the two of them wait for HR.
        const { data: [page] } = await as(of, (hr) => attendance.ofMonth(hr, { month: '2026-12' })).then(({ data }) => ({ data: data.filter(({ employeeId }) => employeeId === asha.id) }));
        for (const { date, state, first, second, checkIn } of answer.days) expect(page.days.find((day) => day.date === date)).toMatchObject({ state, first, second, checkIn });
        expect(page.days.some(({ waiting }) => waiting)).toBe(true);
        expect(JSON.stringify(answer)).not.toMatch(/waitingForHr|punches|reason|distance|photo|unpaid/i);
        // A month before: today is still the line of today.
        const before = await memberOf(lead, asha.id, '2026-11');
        expect(before).toMatchObject({ month: '2026-11', days: [], today: answer.today });
        expect(await refusal(memberOf(lead, asha.id, '2027-01'))).toBe('400 month');
      });

      it('whoever is not in the team is the same answer as nobody', async () => {
        const [of, other] = [await company(), await company()];
        const [lead, next, theirLead] = [await worker(of, { name: 'Lead' }), await worker(of, { name: 'Next' }), await worker(other, { name: 'Other' })];
        const [asha, foreign] = [await worker(of, { reportsToId: lead.id }), await worker(other, { reportsToId: theirLead.id })];
        clock('24 12:00');
        const answer = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => JSON.stringify([error.getStatus(), error.getResponse()]));
        const nobody = await answer(memberOf(lead, randomUUID()));
        expect(nobody).toBe('[404,{"code":"PERSON_NOT_FOUND","message":"This person is not in your team."}]');
        expect(await answer(memberOf(lead, asha.id))).toBe('done');
        // Of another manager, of another company, the manager themself, and by one of the team.
        for (const work of [memberOf(next, asha.id), memberOf(lead, foreign.id), memberOf(lead, lead.id), memberOf(asha, lead.id)]) expect(await answer(work)).toBe(nobody);
        const asOwner = (id: string) => as(of, () => team.member(...ownerOf(of), id));
        expect([await answer(asOwner(asha.id)), await answer(asOwner(lead.id)), await answer(asOwner(foreign.id))]).toEqual(['done', 'done', nobody]);
        // Another manager, and then the last day.
        await prisma.employee.update({ where: { id: asha.id }, data: { reportsToId: next.id, status: 'ON_NOTICE', exitDate: new Date('2026-12-24') } });
        expect([await answer(memberOf(lead, asha.id)), await answer(memberOf(next, asha.id))]).toEqual([nobody, 'done']);
        expect((await memberOf(next, asha.id)).days.at(-1)!.date).toBe('2026-12-24');
        clock('25 12:00');
        expect([await answer(memberOf(next, asha.id)), await answer(asOwner(asha.id))]).toEqual([nobody, nobody]);
      });

      it('a manager sees nobody after their own last day', async () => {
        const of = await company();
        const lead = await worker(of, { name: 'Lead' });
        const asha = await worker(of, { reportsToId: lead.id });
        await prisma.employee.update({ where: { id: lead.id }, data: { status: 'ON_NOTICE', exitDate: new Date('2026-12-24') } });
        clock('24 12:00');
        expect([await refusal(memberOf(lead, asha.id)), (await teamOf(lead)).size]).toEqual(['done', 1]);
        clock('25 12:00');
        expect(await refusal(memberOf(lead, asha.id))).toBe('403 NO_TEAM');
      });

      it('a day of a closed month is as it was closed', async () => {
        const of = await company();
        const { companyId, hr } = of;
        const lead = await worker(of, { name: 'Lead' });
        const who = await worker(of, { reportsToId: lead.id });
        await tap(who, '23 08:55', { arrives: '24 10:00' });
        clock('24 12:00');
        const shown = async () => (await memberOf(lead, who.id)).days.find(({ date }) => date === '2026-12-23')!;
        expect(await shown()).toMatchObject({ checkIn: india('23 08:55'), closed: false });
        await prisma.hrCompanyRule.create({ data: { companyId, key: 'CLOSE_FROM', value: '2026-12-01', validFrom: new Date('2026-01-01'), reason: 'Test', setById: hr.id } });
        const { punches: _, ...then } = (await dayOf(who, '23')).day;
        const day = { ...then, state: 'DONE', first: 'UNPAID_LEAVE', second: 'ABSENT', checkIn: null } as object;
        await prisma.hrMonthLock.create({ data: { companyId, month: new Date('2026-12-01'), key: randomUUID(), lockedAt: new Date(), days: { create: { companyId, employeeId: who.id, date: new Date('2026-12-23'), day, pay: {} } } } });
        expect(await shown()).toMatchObject({ state: 'DONE', first: 'NOT_AT_WORK', second: 'ABSENT', checkIn: null, closed: true });
        expect(JSON.stringify(await memberOf(lead, who.id))).not.toMatch(/unpaid|changed|locked/i);
        // Paid as a day on which they came late, and then changed: the same for absent and for unpaid leave.
        const lateDay = { ...then, state: 'DONE', first: 'PRESENT', second: 'PRESENT', lateMinutes: 20 } as object;
        await prisma.hrLockedDay.updateMany({ where: { employeeId: who.id }, data: { day: lateDay } });
        expect(await shown()).toMatchObject({ first: 'PRESENT', late: true });
        const changed = async (result: 'ABSENT' | 'UNPAID_LEAVE', seconds: number) => {
          const { date, lock: { lockedAt } } = await prisma.hrLockedDay.findFirstOrThrow({ where: { employeeId: who.id }, include: { lock: true } });
          await prisma.hrPaidDayChange.create({ data: { companyId, employeeId: who.id, date, first: result, second: result, pay: {}, reason: 'Test', enteredAt: new Date(lockedAt.getTime() + seconds * 1000), enteredById: hr.id } });
          return shown();
        };
        const absent = await changed('ABSENT', 1);
        expect(absent).toMatchObject({ first: 'NOT_AT_WORK', second: 'NOT_AT_WORK', late: false, closed: true });
        expect(await changed('UNPAID_LEAVE', 2)).toEqual(absent);
      });

      it('unpaid leave that HR set by hand is told as not at work', async () => {
        const of = await company();
        const lead = await worker(of, { name: 'Lead' });
        const who = await worker(of, { reportsToId: lead.id });
        await correct(who, '23', { kind: 'RESULT', first: 'UNPAID_LEAVE', second: 'UNPAID_LEAVE' });
        const answer = await memberOf(lead, who.id);
        expect(answer.days[22]).toMatchObject({ date: '2026-12-23', first: 'NOT_AT_WORK', second: 'NOT_AT_WORK', leave: null, workFrom: india('23 09:00') });
        expect(JSON.stringify(answer)).not.toMatch(/unpaid|Phone was empty/i);
      });
    });

    it('60 people take as many queries as one', async () => {
      const of = await company();
      const lead = await worker(of, { name: 'Lead' });
      await worker(of, { reportsToId: lead.id });
      clock('24 12:00');
      const counted = async () => [await queries.of(() => teamOf(lead)), await queries.of(() => onTime(lead, 'THREE_MONTHS'))];
      await counted();
      const few = await counted();
      const ids = await crowd(of, 59);
      await prisma.employee.updateMany({ where: { id: { in: ids } }, data: { reportsToId: lead.id } });
      expect(few.every((count) => count > 5)).toBe(true);
      expect(await counted()).toEqual(few);
      expect((await teamOf(lead)).size).toBe(60);
    });
  });

  it('60 people take as many queries as one', async () => {
    const of = await company();
    const who = await worker(of, { name: 'A first one' });
    const { punch } = await tap(who, '24 09:00');
    clock('28 12:00');
    await decide(of, [punch.id], 'ACCEPTED');
    await confirm(of, [[who, '24']]);
    await correct(who, '23', PRESENT);
    const counted = async (days: { employeeId: string; date: string }[]) => {
      const counts: number[] = [];
      for (const call of [
        (hr: RequestUser) => attendance.ofDay(hr, { date: '2026-12-24' }),
        (hr: RequestUser) => attendance.ofMonth(hr, { month: '2026-12' }),
        (hr: RequestUser) => changes.correct(hr, { days, change: PRESENT, preview: true }),
        (hr: RequestUser) => reports.people(hr, { from: '2026-12-01', to: '2026-12-28' }),
        (hr: RequestUser) => reports.days(hr, 'absent', { from: '2026-12-01', to: '2026-12-28' }),
      ]) {
        counts.push(await queries.of(() => as<unknown>(of, call)));
      }
      return counts;
    };
    const one = [{ employeeId: who.id, date: '2026-12-24' }];
    // What the server remembers for a while is asked for once before.
    await counted(one);
    const few = await counted(one);
    const crowded = await crowd(of, 59);
    await prisma.hrDayKept.createMany({ data: crowded.map((employeeId) => ({ companyId: of.companyId, employeeId, date: new Date('2026-12-22'), reason: 'x', basis: { kind: 'SHIFT', holiday: null, shift: null }, keptAt: new Date(), keptById: of.hr.id })) });
    await prisma.hrDayCorrection.createMany({ data: crowded.map((employeeId) => ({ companyId: of.companyId, employeeId, date: new Date('2026-12-23'), kind: 'RESULT' as const, first: 'PRESENT' as const, second: 'PRESENT' as const, reason: 'x', basis: { kind: 'SHIFT', holiday: null, shift: null }, correctedAt: new Date(), correctedById: of.hr.id })) });
    expect(few.every((count) => count > 5)).toBe(true);
    expect(await counted([...one, ...crowded.map((employeeId) => ({ employeeId, date: '2026-12-24' }))])).toEqual(few);
    expect(await as(of, (hr) => attendance.ofDay(hr, { date: '2026-12-24' }))).toHaveLength(60);
  });

  describe('the month', () => {
    it('has each day without its check-ins, and counts', async () => {
      const who = await worker(await company(), { joiningDate: '2026-12-21' });
      await tap(who, '21 09:10');
      await tap(who, '21 18:00', { kind: 'OUT' });
      await tap(who, '22 14:30');
      await tap(who, '22 18:00', { kind: 'OUT' });
      await tap(who, '24 09:00');
      clock('28 12:00');
      await correct(who, '25', { kind: 'RESULT', first: 'UNPAID_LEAVE', second: 'ABSENT' });
      const { data: [row], meta } = await as(who.of, (hr) => attendance.ofMonth(hr, { month: '2026-12' }));
      expect(meta).toEqual({ nextCursor: null, limit: 60, hasMore: false });
      // Absent: half the 22nd, the 23rd, half the 25th, the 26th. The half that HR set waits for nothing.
      expect(row).toMatchObject({ employeeId: who.id, name: 'Asha', shop: { name: 'Main' }, late: 2, absent: 3, waiting: 4 });
      expect(row.days).toHaveLength(31);
      expect(row.days.filter(({ waiting }) => waiting).map(({ date }) => date.slice(8))).toEqual(['22', '23', '24', '26']);
      expect(row.days[0]).toEqual({ date: '2026-12-01', state: 'NO_ATTENDANCE', first: null, second: null, kind: 'NOT_WORKING', holiday: null, checkIn: null, checkOut: null, closedAt: null, lateMinutes: 0, workedMinutes: 0, leave: null, waiting: false, corrected: false });
      expect(row.days[23]).toMatchObject({ checkIn: india('24 09:00'), checkOut: null, closedAt: india('24 18:00'), waiting: true, corrected: false });
      expect(row.days[24]).toMatchObject({ first: 'UNPAID_LEAVE', second: 'ABSENT', waiting: false, corrected: true });
      expect((await as(who.of, (hr) => attendance.ofMonth(hr, { month: '2026-11' }))).data).toEqual([]);
    });

    it('comes in pages of 60, without gaps', async () => {
      const of = await company();
      const ids = await crowd(of, 63);
      const page = (cursor?: string, take?: number) => as(of, (hr) => attendance.ofMonth(hr, { month: '2026-12', cursor, take }));
      const first = await page();
      expect([first.data.length, first.meta]).toEqual([60, { nextCursor: ids[59], limit: 60, hasMore: true }]);
      const second = await page(first.meta.nextCursor!);
      expect([...first.data, ...second.data].map(({ employeeId }) => employeeId)).toEqual(ids);
      expect(second.meta.hasMore).toBe(false);
      expect((await page(ids[0], 2)).data.map(({ employeeId }) => employeeId)).toEqual([ids[1], ids[2]]);
    });

    it('can be asked for one person, who has the same days as in the list', async () => {
      const of = await company();
      const who = await worker(of, { joiningDate: '2026-12-21' });
      await worker(of, { name: 'Bala' });
      await tap(who, '21 09:10');
      clock('28 12:00');
      const ofMonth = (more: { employeeId?: string; shopId?: string; month?: string }, asker = of) => as(asker, (hr) => attendance.ofMonth(hr, { month: '2026-12', ...more }));
      const everybody = await ofMonth({});
      expect(everybody.data.map(({ name }) => name)).toEqual(['Asha', 'Bala']);
      const { data, meta } = await ofMonth({ employeeId: who.id });
      expect(data).toEqual([everybody.data[0]]);
      expect(meta).toEqual({ nextCursor: null, limit: 60, hasMore: false });
      expect((await ofMonth({ employeeId: who.id, shopId: of.main })).data).toHaveLength(1);
      // Of another shop, before they worked here, and somebody of another company.
      expect((await ofMonth({ employeeId: who.id, shopId: of.second })).data).toEqual([]);
      expect((await ofMonth({ employeeId: who.id, month: '2026-11' })).data).toEqual([]);
      expect((await ofMonth({ employeeId: who.id }, await company())).data).toEqual([]);
    });
  });

  describe('the reports', () => {
    const DECEMBER = { from: '2026-12-21', to: '2026-12-31' };
    const nameAndDay = (lines: { name: string; day: { date: string } }[]) => lines.map(({ name, day }) => `${name} ${day.date.slice(8)}`);

    it('count what the month page counts, for everybody who worked here in the period', async () => {
      const of = await company();
      const asha = await worker(of, { joiningDate: '2026-12-21', designation: 'Cashier' });
      await worker(of, { name: 'Chitra', shopId: of.second, joiningDate: '2026-12-26' });
      await worker(of, { name: 'Not yet here', joiningDate: '2026-12-29' });
      await tap(asha, '21 09:10');
      await tap(asha, '21 18:00', { kind: 'OUT' });
      await tap(asha, '22 14:30');
      await tap(asha, '22 18:00', { kind: 'OUT' });
      await tap(asha, '24 09:00');
      clock('28 12:00');
      await correct(asha, '25', { kind: 'RESULT', first: 'UNPAID_LEAVE', second: 'ABSENT' });

      const { data, meta } = await as(of, (hr) => reports.people(hr, DECEMBER));
      // The days after today are left out, and who starts later with them.
      expect(meta).toEqual({ to: '2026-12-28', people: 2, notStarted: 0 });
      const { data: [month] } = await as(of, (hr) => attendance.ofMonth(hr, { month: '2026-12' }));
      expect(data[0]).toEqual({
        employeeId: asha.id, name: 'Asha', employeeCode: month.employeeCode, designation: 'Cashier', shop: { id: of.main, name: 'Main' },
        present: 2.5, absent: month.absent, leave: 0, unpaidLeave: 0.5, off: 0, holiday: 0, open: 2, late: month.late, lateMinutes: 10 + 270, workedMinutes: 470 + 210 + 480, closed: 1, waiting: month.waiting,
      });
      expect(data[1]).toMatchObject({ name: 'Chitra', shop: { name: 'Second' }, absent: 1, open: 2 });

      const late = await as(of, (hr) => reports.days(hr, 'late', DECEMBER));
      expect(nameAndDay(late.data)).toEqual(['Asha 21', 'Asha 22']);
      expect(late.data[0].day).toMatchObject({ lateMinutes: 10, checkIn: india('21 09:10'), shift: { name: 'Day', starts: '09:00' }, waiting: false });
      expect(late.data[0].day).not.toHaveProperty('punches');
      const absent = await as(of, (hr) => reports.days(hr, 'absent', DECEMBER));
      expect(nameAndDay(absent.data)).toEqual(['Asha 22', 'Asha 23', 'Asha 25', 'Asha 26', 'Chitra 26']);
      expect(absent.meta).toEqual(meta);

      const ofShop = async (shopId: string) => nameAndDay((await as(of, (hr) => reports.days(hr, 'absent', { ...DECEMBER, shopId }))).data);
      expect(await ofShop(of.second)).toEqual(['Chitra 26']);
      expect(await ofShop('none')).toEqual([]);
    });

    it('say how many people are left out because attendance has not started for them', async () => {
      const of = await company({ attendanceFrom: '2026-12-26' });
      await worker(of);
      const november = { from: '2026-12-01', to: '2026-12-25' };
      expect(await as(of, (hr) => reports.people(hr, november))).toEqual({ data: [], meta: { to: '2026-12-25', people: 0, notStarted: 1 } });
      expect(await as(of, (hr) => reports.people(hr, { ...november, to: '2026-12-26' }))).toMatchObject({ data: [{ absent: 1, open: 0 }], meta: { people: 1, notStarted: 0 } });
    });

    it('have everybody at once, by name', async () => {
      const of = await company();
      const ids = await crowd(of, 63);
      const { data, meta } = await as(of, (hr) => reports.days(hr, 'absent', { from: '2026-12-24', to: '2026-12-24' }));
      expect(data.map(({ employeeId }) => employeeId)).toEqual(ids);
      expect(meta.people).toBe(63);
    });

    it('refuse a period that is too long, turned around or still to come, and the shop of another company', async () => {
      const [of, other] = [await company(), await company()];
      await worker(other);
      const ask = (more: object) => refusal(as(of, (hr) => reports.people(hr, { ...DECEMBER, ...more })));
      expect(await ask({ from: '2026-10-01', to: '2026-12-31' })).toBe('done');
      expect(await ask({ from: '2026-09-30', to: '2026-12-31' })).toBe('400 to');
      expect(await ask({ to: '2026-12-20' })).toBe('400 to');
      expect(await ask({ from: '2026-12-29' })).toBe('400 from');
      expect(await ask({ shopId: other.main })).toBe('400 shopId');
      expect(await as(of, (hr) => reports.people(hr, DECEMBER))).toEqual({ data: [], meta: { to: '2026-12-28', people: 0, notStarted: 0 } });
    });

    it('with an HR role are only for the Owner and HR', async () => {
      const of = await company();
      withHrRole.add(of.companyId);
      const all = async (more: Partial<RequestUser>) => [
        await refusal(as(of, (hr) => reports.people(hr, DECEMBER), more)), await refusal(as(of, (hr) => reports.days(hr, 'late', DECEMBER), more)), await refusal(as(of, (hr) => reports.file(hr, 'late', { ...DECEMBER, format: 'csv' }), more)),
      ];
      expect(await all({ role: RoleName.ADMIN })).toEqual(Array(3).fill('403 PEOPLE_READ_ONLY'));
      expect(await all({ role: RoleName.OWNER })).toEqual(Array(3).fill('done'));
      withHrRole.delete(of.companyId);
    });

    it('a file is written down with what was in it, and one that is refused is not', async () => {
      const of = await company();
      await worker(of);
      await worker(of, { name: 'Bala' });
      const file = (report: Report, more: object = {}) => as(of, (hr) => reports.file(hr, report, { from: '2026-12-24', to: '2026-12-31', format: 'csv', ...more }));
      const all = await file('absent');
      expect([all.name, all.type]).toEqual(['absent-2026-12-24-to-2026-12-28.csv', 'text/csv; charset=utf-8']);
      expect(all.content.toString('utf8').trim().split('\r\n')).toHaveLength(1 + 6);
      const one = await file('attendance', { search: ' bala ', shopId: of.main });
      expect(one.content.toString('utf8').trim().split('\r\n').slice(1)).toEqual([expect.stringContaining('"Bala"')]);
      expect((await file('late', { format: 'xlsx' })).content.subarray(0, 2).toString()).toBe('PK');
      expect(await refusal(file('late', { shopId: randomUUID() }))).toBe('400 shopId');
      const period = { from: '2026-12-24', to: '2026-12-28' };
      const logged = (await auditOf(of)).map(({ action, newValues }) => [action, newValues]);
      expect(logged).toHaveLength(3);
      expect(logged).toEqual(expect.arrayContaining([
        { report: 'absent', format: 'csv', ...period, people: 2 }, { report: 'attendance', format: 'csv', ...period, shopId: of.main, searched: true, people: 1 }, { report: 'late', format: 'xlsx', ...period, people: 0 },
      ].map((said) => ['EXPORT_REPORT', said])));
    });

    it('a PDF has at most 2,000 lines', async () => {
      const of = await company();
      await crowd(of, 41);
      expect(await refusal(as(of, (hr) => reports.file(hr, 'absent', { from: '2026-11-01', to: '2026-12-20', format: 'pdf' })))).toBe('400 format');
      expect(await auditOf(of)).toEqual([]);
    });
  });

  describe('check-ins', () => {
    it('are accepted and rejected with who, when and why; the person reads why something was rejected', async () => {
      const who = await worker(await company());
      const [{ punch: first }, { punch: out }] = [await tap(who, '24 09:00', { location: AWAY }), await tap(who, '24 18:00', { kind: 'OUT', location: AWAY })];
      clock('28 12:00');
      expect((await dayOf(who, '24')).waiting).toBe(true);
      expect(await decide(who.of, [out.id, first.id], 'ACCEPTED')).toEqual({ done: 2, results: Array(2).fill({ employeeId: who.id, name: 'Asha', date: '2026-12-24', ok: true, problem: null, before: null, after: null }) });
      const accepted = { by: 'The Owner', at: india('28 12:00'), reason: null };
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { state: 'DONE', waitingForHr: false, endOpen: false, punches: [{ state: 'ACCEPTED', decision: accepted }, { state: 'ACCEPTED', decision: accepted }] } });
      expect(await appDay(who, '24')).not.toHaveProperty('endOpen');

      clock('28 12:05');
      expect(await refusal(decide(who.of, [out.id], 'REJECTED'))).toBe('400 reason');
      expect((await decide(who.of, [out.id], 'REJECTED', 'You were at home')).done).toBe(1);
      const seen = (await appDay(who, '24')).punches[1];
      expect(seen).toMatchObject({ id: out.id, state: 'REJECTED', reason: 'You were at home', distance: null });
      expect(seen).not.toHaveProperty('decision');
      const date = { field: 'date', from: null, to: '2026-12-24' };
      expect(await linesOf(who)).toEqual([
        { action: 'CHECK_INS_ACCEPTED', reason: null, changes: [
          date, { field: 'checkOut', from: null, to: '2026-12-24 18:00' }, { field: 'decision', from: 'TO_CHECK', to: 'ACCEPTED' },
          date, { field: 'checkIn', from: null, to: '2026-12-24 09:00' }, { field: 'decision', from: 'TO_CHECK', to: 'ACCEPTED' },
        ] },
        { action: 'CHECK_INS_REJECTED', reason: 'You were at home', changes: [date, { field: 'checkOut', from: null, to: '2026-12-24 18:00' }, { field: 'decision', from: 'ACCEPTED', to: 'REJECTED' }] },
      ]);
      const log = await auditOf(who.of);
      expect(log.map(({ newValues }) => newValues)).toEqual(['CHECK_INS_ACCEPTED', 'CHECK_INS_REJECTED'].map((event) => ({ event, employeeIds: [who.id], days: ['2026-12-24'] })));
      expect(JSON.stringify(log)).not.toContain('at home');
    });

    it('a refused one is accepted only with a reason, in its own line', async () => {
      const of = await company({ outside: 'REFUSE' });
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala' })];
      const [{ punch: refused }, { punch: fine }] = [await tap(asha, '24 09:00', { location: AWAY }), await tap(bala, '24 09:00')];
      clock('24 12:00');
      expect(problems(await decide(of, [refused.id, fine.id], 'ACCEPTED'))).toEqual(['This check-in was refused. Write why you accept it.', null]);
      expect(await dayOf(asha, '24')).toMatchObject({ waiting: true, day: { state: 'NOT_IN' } });
      expect(problems(await decide(of, [refused.id], 'ACCEPTED', 'Stood at the back door'))).toEqual([null]);
      expect(await dayOf(asha, '24')).toMatchObject({ waiting: false, day: { state: 'WORKING', punches: [{ state: 'ACCEPTED', reason: null, decision: { reason: 'Stood at the back door' } }] } });
      expect((await appDay(asha, '24')).punches[0]).not.toHaveProperty('decision');
    });

    it('one that HR rejected and accepts after the day was set to absent: the day waits', async () => {
      const who = await worker(await company());
      const { punch: came } = await tap(who, '24 09:00');
      await tap(who, '24 18:00', { kind: 'OUT' });
      for (const [time, verdict] of [['28 12:00', 'REJECTED'], ['28 12:10', 'ACCEPTED']] as const) {
        clock(time);
        await decide(who.of, [came.id], verdict, 'Looked at the photo');
        if (verdict === 'REJECTED') await correct(who, '24', ABSENT);
        expect((await dayOf(who, '24')).waiting).toBe(verdict === 'ACCEPTED');
      }
      expect((await dayOf(who, '24')).day).toMatchObject({ first: 'ABSENT', workedMinutes: 480, corrected: { lookAgain: 'NEW_CHECK_IN' } });
      // A second yes to the same one changes nothing about that, and HR settles it.
      clock('28 12:20');
      await decide(who.of, [came.id], 'ACCEPTED');
      expect((await dayOf(who, '24')).waiting).toBe(true);
      await correct(who, '24', PRESENT);
      expect((await dayOf(who, '24')).waiting).toBe(false);
    });

    for (const what of ['a correction', 'a confirmed end']) it(`one that waited while HR saved ${what} is newer than it, also when the clocks of two servers differ`, async () => {
      const who = await worker(await company());
      const { id, of: { companyId, hr } } = who;
      if (what === 'a confirmed end') await tap(who, '24 09:00');
      const date = new Date('2026-12-24');
      const changedAt = new Date(india('25 10:01'));
      let release = () => {};
      const released = new Promise<void>((done) => { release = done; });
      let isLocked = () => {};
      const locked = new Promise<void>((done) => { isLocked = done; });
      const saving = as(who.of, () => prisma.$transaction(async (tx) => {
        await lockEmployee(tx, companyId, id);
        isLocked();
        await released;
        if (what === 'a confirmed end') await tx.hrConfirmedEnd.create({ data: { companyId, employeeId: id, date, time: new Date(india('24 18:00')), confirmedAt: changedAt, confirmedById: hr.id } });
        else await tx.hrDayCorrection.create({ data: { id: randomUUID(), companyId, employeeId: id, date, kind: 'RESULT', first: 'ABSENT', second: 'ABSENT', reason: 'Away', basis: { kind: 'SHIFT', holiday: null, shift: { id: who.of.day, starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' } }, correctedAt: changedAt } });
      }, { timeout: 30_000 }));
      await locked;
      const sent = what === 'a confirmed end' ? tap(who, '24 19:30', { kind: 'OUT', arrives: '25 10:00' }) : tap(who, '24 09:00', { arrives: '25 10:00' });
      const waiting = () => prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      while (!(await waiting())[0].count) await new Promise((next) => { setTimeout(next, 50); });
      release();
      await Promise.all([saving, sent]);
      clock('28 12:00');
      const { day } = await dayOf(who, '24');
      if (what === 'a confirmed end') expect(day).toMatchObject({ closedAt: india('24 18:00'), checkOut: india('24 19:30'), endOpen: true, waitingForHr: true });
      else expect(day).toMatchObject({ first: 'ABSENT', corrected: { lookAgain: 'NEW_CHECK_IN' }, waitingForHr: true });
    });

    it('a check-in after midnight is answered with the day of its shift, and one of a day too old is left alone', async () => {
      const of = await company();
      const who = await worker(of);
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-23', to: '2026-12-23', change: 'SHIFT', shiftId: of.night, reason: 'Night' }));
      const { punch: late } = await tap(who, '24 00:30', { location: AWAY });
      // At the end of October, sent on 1 December.
      const old = await prisma.hrPunch.create({ data: { ...(await prisma.hrPunch.findUniqueOrThrow({ where: { id: late.id } })), id: randomUUID(), key: randomUUID(), time: new Date('2026-10-31T03:30:00Z') } });
      const edge = await prisma.hrPunch.create({ data: { ...old, id: randomUUID(), key: randomUUID(), time: new Date('2026-11-01T03:30:00Z') } });
      clock('28 12:00');
      const { results } = await decide(of, [old.id, late.id, edge.id], 'REJECTED', 'Not you');
      expect(results.map(({ date, problem }) => [date, problem])).toEqual([['2026-10-31', expect.stringContaining('cannot be changed any more')], ['2026-12-23', null], ['2026-11-01', null]]);
      expect(await prisma.hrPunchDecision.count({ where: { punchId: old.id } })).toBe(0);
    });
  });

  describe('the automatic end of a day', () => {
    it('is confirmed with the time HR saw, and no other', async () => {
      const who = await worker(await company());
      await tap(who, '24 09:00');
      clock('28 12:00');
      expect((await dayOf(who, '24')).day).toMatchObject({ closedAt: india('24 18:00'), waitingForHr: true });
      expect(problems(await confirm(who.of, [[who, '24', '17:00']]))).toEqual(['The time is another one now. Load the page again.']);
      expect(problems(await confirm(who.of, [[who, '23']]))).toEqual(['This day has no automatic end any more. Load the page again.']);
      expect(await confirm(who.of, [[who, '24']])).toEqual({ done: 1, results: [{ employeeId: who.id, name: 'Asha', date: '2026-12-24', ok: true, problem: null, before: null, after: null }] });
      expect((await dayOf(who, '24')).day).toMatchObject({ closedAt: india('24 18:00'), waitingForHr: false });
      expect((await appDay(who, '24')).waitingForHr).toBe(false);
      expect(await linesOf(who)).toEqual([{ action: 'DAY_ENDS_CONFIRMED', reason: null, changes: [{ field: 'date', from: null, to: '2026-12-24' }, { field: 'closedAt', from: null, to: '2026-12-24 18:00' }] }]);
      // An id in capital letters is the same one.
      expect((await dayOf({ of: who.of, id: who.id.toUpperCase() }, '24')).day.punches).toHaveLength(1);
      expect(await prisma.hrConfirmedEnd.findMany({ where: { employeeId: who.id }, select: { time: true, confirmedById: true } })).toEqual([{ time: new Date(india('24 18:00')), confirmedById: who.of.hr.id }]);
    });

    it('a day that changed since HR looked is refused: a check-out came, HR typed one, or the shift ends later', async () => {
      const of = await company();
      const people = [await worker(of), await worker(of), await worker(of), await worker(of)];
      for (const who of people) await tap(who, '24 09:00');
      const [late, typed, longer, same] = people;
      await tap(late, '24 18:20', { kind: 'OUT', arrives: '28 11:00' });
      clock('28 12:00');
      await correct(typed, '24', { kind: 'TIMES', checkOut: '18:30' });
      const evening = await as(of, (hr) => shifts.add(hr, { name: 'Long', starts: '09:00', ends: '20:00', restFrom: null, restTo: null, graceMinutes: 0 }));
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [longer.id], from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId: evening.id, reason: 'Longer' }));
      const gone = 'This day has no automatic end any more. Load the page again.';
      expect(problems(await confirm(of, people.map((who) => [who, '24'])))).toEqual([gone, gone, 'The time is another one now. Load the page again.', null]);
      expect(await prisma.hrConfirmedEnd.findMany({ where: { companyId: of.companyId }, select: { employeeId: true } })).toEqual([{ employeeId: same.id }]);
    });

    it('from the fourth forgotten check-out of a person in a month one by one, and with two times to choose from', async () => {
      const who = await worker(await company());
      for (const day of ['19', '20', '21', '22', '23']) await tap(who, `${day} 09:00`);
      clock('28 12:00');
      expect(await dayOf(who, '22')).toMatchObject({ forgottenThisMonth: 5 });
      const alone = (times: number) => `This person forgot to check out ${times} times this month. Confirm this day alone.`;
      expect(problems(await confirm(who.of, [[who, '23'], [who, '19'], [who, '20'], [who, '21'], [who, '22']]))).toEqual([alone(5), null, null, null, alone(4)]);
      expect(problems(await confirm(who.of, [[who, '22']]))).toEqual([null]);
      // Confirming changes nothing about what was forgotten; a check-out that comes late does.
      expect((await dayOf(who, '22')).forgottenThisMonth).toBe(5);
      await tap(who, '19 18:30', { kind: 'OUT', arrives: '28 13:00' });
      clock('28 14:00');
      expect(await dayOf(who, '19')).toMatchObject({ forgottenThisMonth: 4, waiting: true, day: { closedAt: india('19 18:00'), checkOut: india('19 18:30') } });
      expect(problems(await confirm(who.of, [[who, '19'], [who, '20']]))).toEqual(['There are two times to choose from. Confirm this day alone.', null]);
      expect(problems(await confirm(who.of, [[who, '19']]))).toEqual([null]);
      expect(await dayOf(who, '19')).toMatchObject({ waiting: false, day: { closedAt: india('19 18:00') } });
      // HR takes the check-out after all.
      await decide(who.of, [(await dayOf(who, '19')).day.punches[1].id], 'ACCEPTED');
      expect((await dayOf(who, '19')).day).toMatchObject({ closedAt: null, checkOut: india('19 18:30'), waitingForHr: false });
    });
  });

  describe('corrections', () => {
    it('a preview says what each day would be and changes nothing, also without a reason', async () => {
      const who = await worker(await company());
      await tap(who, '24 09:10');
      clock('28 12:00');
      const asked = { days: ['24', '23'].map((day) => ({ employeeId: who.id, date: `2026-12-${day}` })), change: { kind: 'TIMES', checkOut: '18:30' }, preview: true } as const;
      const preview = await as(who.of, (hr) => changes.correct(hr, { ...asked, days: [...asked.days] }));
      expect(preview).toEqual({ done: 1, results: [
        { employeeId: who.id, name: 'Asha', date: '2026-12-24', ok: true, problem: null, before: expect.objectContaining({ checkOut: null, closedAt: india('24 18:00'), waiting: true, corrected: false }), after: expect.objectContaining({ checkOut: india('24 18:30'), closedAt: null, workedMinutes: 500, waiting: false, corrected: true }), seen: expect.any(String) },
        { employeeId: who.id, name: 'Asha', date: '2026-12-23', ok: false, problem: 'Also enter the check-in.', before: expect.objectContaining({ first: 'ABSENT' }), after: null, seen: expect.any(String) },
      ] });
      expect([await corrections(who.id), await linesOf(who), await auditOf(who.of)]).toEqual([[], [], []]);
      expect((await dayOf(who, '24')).day.corrected).toBeNull();
      expect(await refusal(as(who.of, (hr) => changes.correct(hr, { ...asked, days: [...asked.days], preview: false })))).toBe('400 reason');
      // What is saved is what the preview said.
      const days = asked.days.map((day, index) => ({ ...day, seen: preview.results[index].seen }));
      const results = preview.results.map(({ seen: _seen, ...line }) => line);
      expect(await as(who.of, (hr) => changes.correct(hr, { ...asked, days, reason: 'Forgot', preview: false }))).toEqual({ done: 1, results });
    });

    it('a day that changed since the preview is not saved: its line says so, and the others are done', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala' })];
      clock('26 10:00');
      const days = [asha, bala].map(({ id }) => ({ employeeId: id, date: '2026-12-24' }));
      const look = async () => (await as(of, (hr) => changes.correct(hr, { days, change: ABSENT, preview: true }))).results.map(({ seen }, index) => ({ ...days[index], seen }));
      const save = (seen: Awaited<ReturnType<typeof look>>) => as(of, (hr) => changes.correct(hr, { days: seen, change: ABSENT, reason: 'Away', preview: false }));
      const seen = await look();
      await tap(asha, '24 09:00', { arrives: '26 10:02' });
      await tap(asha, '24 18:00', { kind: 'OUT', arrives: '26 10:02' });
      clock('26 10:03');
      expect(await save(seen)).toMatchObject({ done: 1, results: [{ ok: false, problem: 'This day has changed since you looked. Look at it again.', before: { workedMinutes: 480 }, after: null }, { ok: true }] });
      expect(await corrections(asha.id)).toEqual([]);
      expect((await dayOf(asha, '24')).day).toMatchObject({ first: 'PRESENT', corrected: null });
      // The second save of somebody else who saw the day of before.
      expect(problems(await save(seen))).toEqual(Array(2).fill('This day has changed since you looked. Look at it again.'));
      expect(problems(await save(await look()))).toEqual([null, null]);
    });

    it('is kept only for the day that HR saw', async () => {
      const who = await worker(await company());
      clock('25 10:00');
      await correct(who, '24', ABSENT);
      const [{ id }] = await corrections(who.id);
      await tap(who, '24 09:00', { arrives: '25 11:00' });
      const { seen } = await dayOf(who, '24');
      await tap(who, '24 18:00', { kind: 'OUT', arrives: '25 11:05' });
      const keep = (saw: string) => refusal(as(who.of, (hr) => changes.keep(hr, id, { seen: saw })));
      expect(await keep(seen)).toBe('409');
      expect((await dayOf(who, '24')).waiting).toBe(true);
      expect(await keep((await dayOf(who, '24')).seen)).toBe('done');
      expect((await dayOf(who, '24')).waiting).toBe(false);
    });

    it('times that are typed after a result by hand do not settle it: HR keeps the result or undoes it', async () => {
      const who = await worker(await company());
      await correct(who, '24', ABSENT);
      await correct(who, '24', { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' });
      expect(await dayOf(who, '24')).toMatchObject({ waiting: true, day: { first: 'ABSENT', workedMinutes: 480, corrected: { lookAgain: 'TIMES_AFTER_RESULT' } } });
      const [result, times] = (await corrections(who.id)).map(({ id }) => id);
      const keep = (id: string) => refusal(as(who.of, (hr) => changes.keep(hr, id)));
      expect(await keep(times)).toBe('409');
      expect(await keep(result)).toBe('done');
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { first: 'ABSENT', corrected: { lookAgain: null } } });
    });

    it('typed times stand beside the check-ins, and the app shows the day with them', async () => {
      const who = await worker(await company());
      const { punch } = await tap(who, '24 09:10');
      clock('28 12:00');
      await correct(who, '24', { kind: 'TIMES', checkOut: '18:30' }, { reason: 'Forgot, the manager saw it' });
      const [row] = await corrections(who.id);
      expect(row).toMatchObject({ kind: 'TIMES', checkIn: null, checkOut: new Date(india('24 18:30')), correctedById: who.of.hr.id, undoneAt: null, basis: { kind: 'SHIFT', holiday: null, shift: { id: who.of.day, starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' } } });
      const corrected = { times: { id: row.id, checkIn: null, checkOut: india('24 18:30'), reason: 'Forgot, the manager saw it', by: 'The Owner', at: india('28 12:00'), request: null }, result: null, lookAgain: null };
      for (const day of [(await dayOf(who, '24')).day, await appDay(who, '24')]) {
        expect(day).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'PRESENT', checkIn: punch.time, checkOut: india('24 18:30'), waitingForHr: false, punches: [{ id: punch.id, time: punch.time }], corrected });
      }
      expect(await linesOf(who)).toEqual([{ action: 'DAYS_CORRECTED', reason: 'Forgot, the manager saw it', changes: [{ field: 'date', from: null, to: '2026-12-24' }, { field: 'checkOut', from: null, to: '2026-12-24 18:30' }] }]);
      // A check-in of the phone is answered with the corrected day too.
      expect((await tap(who, '24 18:40', { kind: 'OUT', arrives: '28 13:00' })).day.corrected).toEqual({ ...corrected, lookAgain: 'NEW_CHECK_IN' });
    });

    it('a result for many days of a person is one line of the history with each day', async () => {
      const who = await worker(await company());
      clock('28 12:00');
      const days = ['26', '24'].map((day) => ({ employeeId: who.id, date: `2026-12-${day}` }));
      expect((await as(who.of, (hr) => changes.correct(hr, { days, change: { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' }, reason: 'Was at the fair', preview: false }))).done).toBe(2);
      const half = [{ field: 'firstHalf', from: 'ABSENT', to: 'PRESENT' }, { field: 'secondHalf', from: null, to: 'ABSENT' }];
      expect(await linesOf(who)).toEqual([{ action: 'DAYS_CORRECTED', reason: 'Was at the fair', changes: [{ field: 'date', from: null, to: '2026-12-26' }, ...half, { field: 'date', from: null, to: '2026-12-24' }, ...half] }]);
    });

    it('undo brings back the one before, and only the newest of its kind can be undone', async () => {
      const who = await worker(await company());
      for (const change of [PRESENT, ABSENT, { kind: 'TIMES', checkIn: '09:00', checkOut: '17:00' }] as const) await correct(who, '24', change);
      const [first, second, times] = (await corrections(who.id)).map(({ id }) => id);
      const undo = (id: string) => refusal(as(who.of, (hr) => changes.undo(hr, id)));
      expect((await dayOf(who, '24')).day).toMatchObject({ first: 'ABSENT', checkOut: india('24 17:00'), corrected: { times: { id: times }, result: { id: second } } });
      expect(await undo(first)).toBe('409');
      expect(await undo(second)).toBe('done');
      expect((await dayOf(who, '24')).day).toMatchObject({ first: 'PRESENT', corrected: { times: { id: times }, result: { id: first } } });
      expect(await undo(second)).toBe('409');
      expect([await undo(first), await undo(times)]).toEqual(['done', 'done']);
      expect((await dayOf(who, '24')).day).toMatchObject({ first: 'ABSENT', checkIn: null, waitingForHr: true, corrected: null });
      const rows = await corrections(who.id);
      expect(rows.map(({ undoneById, undoneAt }) => [undoneById, undoneAt])).toEqual(Array(3).fill([who.of.hr.id, new Date(india('28 12:00'))]));
      const undone = (await linesOf(who)).filter(({ action }) => action === 'CORRECTION_UNDONE');
      expect(undone.map(({ changes: all }) => all.slice(1))).toEqual(expect.arrayContaining([
        [{ field: 'firstHalf', from: 'ABSENT', to: 'PRESENT' }, { field: 'secondHalf', from: 'ABSENT', to: 'PRESENT' }],
        [{ field: 'checkIn', from: '2026-12-24 09:00', to: null }, { field: 'checkOut', from: '2026-12-24 17:00', to: null }],
      ]));
    });

    it('a day that changed after it waits again, until HR keeps it, corrects it again or undoes it', async () => {
      const of = await company();
      const who = await worker(of);
      await correct(who, '24', ABSENT, { reason: 'Did not come' });
      const keep = async (id: string) => refusal(as(of, (hr) => changes.keep(hr, id)));
      const [{ id }] = await corrections(who.id);
      expect(await keep(id)).toBe('409');

      clock('28 12:30');
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId: of.night, reason: 'Was the night' }));
      expect(await dayOf(who, '24')).toMatchObject({ waiting: true, day: { first: 'ABSENT', corrected: { lookAgain: 'DAY_CHANGED' } } });
      expect(await keep(id)).toBe('done');
      const kept = (await corrections(who.id))[1];
      expect(kept).toMatchObject({ kind: 'RESULT', first: 'ABSENT', reason: 'Did not come', basis: { shift: { id: of.night } } });
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { corrected: { result: { id: kept.id }, lookAgain: null } } });
      expect((await linesOf(who)).at(-1)).toEqual({ action: 'CORRECTION_KEPT', reason: 'Did not come', changes: [{ field: 'date', from: null, to: '2026-12-24' }, { field: 'firstHalf', from: null, to: 'ABSENT' }, { field: 'secondHalf', from: null, to: 'ABSENT' }] });
      expect(await keep(id)).toBe('409');

      // Something came in after it.
      await tap(who, '24 22:05', { arrives: '28 13:00' });
      clock('28 13:10');
      expect(await dayOf(who, '24')).toMatchObject({ waiting: true, day: { corrected: { lookAgain: 'NEW_CHECK_IN' } } });
      // A holiday is never cut from pay, so this result cannot be kept there.
      const holiday = await prisma.hrHoliday.create({ data: { companyId: of.companyId, date: new Date('2026-12-24'), name: 'Local holiday', kind: 'FESTIVAL', allShops: true } });
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-24', to: '2026-12-24', change: 'USUAL', reason: 'Holiday' }));
      expect(await dayOf(who, '24')).toMatchObject({ day: { kind: 'HOLIDAY', first: 'HOLIDAY' } });
      expect(await keep(kept.id)).toBe('409');
      expect(problems(await correct(who, '24', ABSENT))).toEqual([expect.stringContaining('This is a holiday')]);
      expect(await refusal(as(of, (hr) => changes.undo(hr, kept.id)))).toBe('done');
      expect((await dayOf(who, '24')).day.corrected).toMatchObject({ result: { id } });
      await prisma.hrHoliday.delete({ where: { id: holiday.id } });
    });

    it('goes back to the first day of last month, and to days on which somebody works and attendance has started', async () => {
      const of = await company({ attendanceFrom: '2026-11-03' });
      const who = await worker(of, { joiningDate: '2026-11-02' });
      const asked = (day: string, preview = true) => as(of, (hr) => changes.correct(hr, { days: [{ employeeId: who.id, date: day }], change: PRESENT, reason: 'x', preview }));
      const sentences: [string, RegExp | null][] = [
        ['2026-10-31', /first day of last month/], ['1990-01-01', /first day of last month/], ['9999-12-31', /first day of last month/], ['2026-12-29', /first day of last month/],
        ['2026-11-01', /does not work here/], ['2026-11-02', /Attendance has not started/], ['2026-11-03', null], ['2026-12-28', null],
      ];
      for (const [day, sentence] of sentences) for (const preview of [true, false]) expect([day, problems(await asked(day, preview))]).toEqual([day, [sentence ? expect.stringMatching(sentence) : null]]);
      expect(problems(await confirm(of, [[who, '29']]))).toEqual([expect.stringMatching(/first day of last month/)]);
      // The next year: November is closed.
      const { id } = await prisma.hrDayCorrection.findFirstOrThrow({ where: { employeeId: who.id, date: new Date('2026-11-03') } });
      at('2027-01-01T06:00:00Z');
      expect(await as(of, (hr) => attendance.ofPerson(hr, who.id, '2026-11-03'))).toMatchObject({ canChange: false });
      expect(await as(of, (hr) => attendance.ofPerson(hr, who.id, '2026-12-01'))).toMatchObject({ canChange: true });
      expect(await refusal(as(of, (hr) => changes.undo(hr, id)))).toBe('409');
      expect(await refusal(as(of, (hr) => changes.keep(hr, id)))).toBe('409');
    });
  });

  describe('a shift on a holiday', () => {
    it('stays a holiday when nobody came, and also with a check-in', async () => {
      const who = await worker(await company());
      for (const day of ['23', '24']) await onHoliday(who, day, { phone: true });
      await tap(who, '24 09:00');
      await tap(who, '24 14:00', { kind: 'OUT' });
      clock('28 12:00');
      expect(await dayOf(who, '23')).toMatchObject({ waiting: false, day: { state: 'FREE', first: 'HOLIDAY', second: 'HOLIDAY', kind: 'SHIFT', holiday: 'Local holiday', kept: null } });
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { state: 'DONE', first: 'HOLIDAY', second: 'HOLIDAY', workedMinutes: 240 } });
      expect(await refusal(keepDay(who, '23'))).toBe('409');
      // The app shows the same, without what only HR may read.
      const shown = await appDay(who, '23');
      expect(shown).toMatchObject({ state: 'FREE', first: 'HOLIDAY' });
      expect(shown).not.toHaveProperty('kept');
    });

    it('waits where HR marks the days, until HR keeps the day; the history says who and why', async () => {
      const of = await company();
      const who = await worker(of);
      await onHoliday(who, '24');
      const before = await dayOf(who, '24');
      expect(before).toMatchObject({ waiting: true, canChange: true, day: { state: 'TO_BE_MARKED', first: 'HOLIDAY', second: 'HOLIDAY', kept: null } });
      expect(await keepDay(who, '24')).toEqual({ ok: true });
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { state: 'FREE', first: 'HOLIDAY', corrected: null, kept: { reason: 'Nobody worked', by: 'The Owner', at: india('28 12:00') } } });
      expect(await prisma.hrDayKept.findMany({ where: { employeeId: who.id } })).toMatchObject([{ companyId: of.companyId, keptById: of.hr.id, basis: { kind: 'SHIFT', holiday: 'Local holiday', shift: { id: of.day } } }]);
      expect((await linesOf(who)).at(-1)).toEqual({ action: 'DAY_KEPT', reason: 'Nobody worked', changes: [{ field: 'date', from: null, to: '2026-12-24' }] });
      expect((await auditOf(of)).at(-1)!.newValues).toEqual({ event: 'DAY_KEPT', employeeIds: [who.id], days: ['2026-12-24'] });

      // A second time, and with the day as it was before.
      expect(await refusal(keepDay(who, '24'))).toBe('409');
      expect(await refusal(keepDay(who, '24', { seen: before.seen }))).toBe('409');
      expect(await prisma.hrDayKept.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('comes back to HR when something about the day changes, and can be kept again', async () => {
      const of = await company();
      const who = await worker(of);
      await onHoliday(who, '24');
      await keepDay(who, '24');
      const waits = async () => (await dayOf(who, '24')).waiting;
      const changeTo = (shiftId: string) => as(of, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId, reason: 'Another shift' }));
      clock('28 12:10');
      await changeTo(of.night);
      expect(await waits()).toBe(true);
      await keepDay(who, '24', { reason: 'Nobody worked at night' });
      expect((await dayOf(who, '24')).day.kept).toMatchObject({ reason: 'Nobody worked at night' });

      // Times typed after it count, and once they are undone HR looks again.
      clock('28 12:20');
      await changeTo(of.day);
      await keepDay(who, '24');
      clock('28 12:30');
      expect(problems(await correct(who, '24', { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' }))).toEqual([null]);
      expect(await dayOf(who, '24')).toMatchObject({ waiting: false, day: { state: 'DONE', first: 'HOLIDAY', workedMinutes: 480, kept: null } });
      expect(await refusal(keepDay(who, '24'))).toBe('409');
      clock('28 12:40');
      await as(of, async (hr) => changes.undo(hr, (await corrections(who.id))[0].id));
      expect(await waits()).toBe(true);
      await keepDay(who, '24');
      expect(await waits()).toBe(false);
    });

    it('is not kept with a day that HR did not see, too old a day, or one to come', async () => {
      const who = await worker(await company());
      await onHoliday(who, '24');
      const { seen } = await dayOf(who, '24');
      await correct(who, '24', { kind: 'TIMES', checkIn: '09:00', checkOut: '18:00' });
      expect(await refusal(keepDay(who, '24', { seen }))).toBe('409');
      expect(await refusal(keepDay(who, '29', { seen }))).toBe('409');
      expect(await refusal(as(who.of, (hr) => changes.keepDay(hr, { employeeId: who.id, date: '2026-10-31' }, { reason: 'x', seen })))).toBe('409');
      expect(await prisma.hrDayKept.count({ where: { employeeId: who.id } })).toBe(0);
    });

    it('two people at the same moment: one of them keeps it', async () => {
      const who = await worker(await company());
      await onHoliday(who, '24');
      const { seen } = await dayOf(who, '24');
      expect((await Promise.all([1, 2, 3].map(() => refusal(keepDay(who, '24', { seen }))))).sort()).toEqual(['409', '409', 'done']);
      expect(await prisma.hrDayKept.count({ where: { employeeId: who.id } })).toBe(1);
    });

    it('a check-in that waits for the lock while HR keeps the day counts as newer', async () => {
      const who = await worker(await company());
      await onHoliday(who, '24');
      const { seen } = await dayOf(who, '24');
      // Both ask for the lock of the person at once. Whoever is second sees what the other one wrote.
      const [kept] = await Promise.all([refusal(keepDay(who, '24', { seen })), tap(who, '24 09:00', { arrives: '28 12:00' })]);
      expect(['done', '409']).toContain(kept);
      expect(await dayOf(who, '24')).toMatchObject({ waiting: true, day: { kept: null } });
    });
  });

  describe('many at once', () => {
    it('200 days in one call, each with its own answer in the order that was sent', async () => {
      const of = await company();
      const people = await crowd(of, 190);
      const holiday = people.slice(0, 5);
      await as(of, (hr) => roster.changeDays(hr, { employeeIds: holiday, from: '2026-12-24', to: '2026-12-24', change: 'OFF', reason: 'Off' }));
      const strangers = Array.from({ length: 5 }, () => randomUUID());
      const days = [...strangers.map((employeeId) => ({ employeeId, date: '2026-12-24' })), ...people.map((employeeId) => ({ employeeId, date: '2026-12-24' })).reverse(), ...people.slice(-5).map((employeeId) => ({ employeeId, date: '2026-10-01' }))];
      expect(days).toHaveLength(200);
      for (const preview of [true, false]) {
        const { done, results } = await as(of, (hr) => changes.correct(hr, { days, change: ABSENT, reason: 'Closed without a word', preview }));
        expect(results.map(({ employeeId, date }) => ({ employeeId, date }))).toEqual(days);
        expect(done).toBe(185);
        expect(results.map(({ ok }) => ok)).toEqual(days.map(({ employeeId, date }) => people.includes(employeeId) && !holiday.includes(employeeId) && date === '2026-12-24'));
        expect(results.every(({ ok, problem }) => ok === (problem === null))).toBe(true);
        expect(await prisma.hrDayCorrection.count({ where: { companyId: of.companyId } })).toBe(preview ? 0 : 185);
      }
      // One line for each person in the history, and one for the call in the audit log.
      expect(await prisma.hrHistory.groupBy({ by: ['employeeId'], where: { companyId: of.companyId, action: 'DAYS_CORRECTED' }, _count: true })).toHaveLength(185);
      expect((await auditOf(of)).map(({ newValues }) => (newValues as { employeeIds: string[] }).employeeIds.length)).toEqual([185]);
    });

    it('one person who cannot be saved does not undo the others', async () => {
      const of = await company();
      const people = (await crowd(of, 3)).sort();
      let transactions = 0;
      const breaking = new Proxy(prisma, {
        get: (target, name) => (name === '$transaction'
          ? (...args: Parameters<PrismaService['$transaction']>) => ((transactions += 1) === 2 ? Promise.reject(new Error('the connection broke')) : (target.$transaction as (...all: unknown[]) => Promise<unknown>)(...args))
          : Reflect.get(target, name)),
      });
      const service = new AttendanceChangesService(breaking, audit, office);
      jest.spyOn((service as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => undefined);
      const { done, results } = await as(of, (hr) => service.correct(hr, { days: people.map((employeeId) => ({ employeeId, date: '2026-12-24' })), change: ABSENT, reason: 'Away', preview: false }));
      expect([done, results.map(({ problem }) => problem)]).toEqual([2, [null, 'This was not saved. Try it again.', null]]);
      expect((await prisma.hrDayCorrection.findMany({ where: { companyId: of.companyId } })).map(({ employeeId }) => employeeId).sort()).toEqual([people[0], people[2]]);
    });

    it('two people deciding at the same moment: each reads what the other wrote', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, { name: 'Bala' })];
      const [{ punch: a }, { punch: b }] = [await tap(asha, '24 09:00', { location: AWAY }), await tap(bala, '24 09:00', { location: AWAY })];
      clock('28 12:00');
      // The other way round: they wait for each other, and never for ever.
      const both = await Promise.all(Array.from({ length: 6 }, (_, n) => decide(of, n % 2 ? [a.id, b.id] : [b.id, a.id], n % 2 ? 'ACCEPTED' : 'REJECTED', `Call ${n}`)));
      expect(both.map(({ done }) => done)).toEqual(Array(6).fill(2));
      const decisions = await prisma.hrPunchDecision.findMany({ where: { punchId: a.id }, orderBy: { decidedAt: 'asc' } });
      expect(new Set(decisions.map(({ decidedAt }) => decidedAt.getTime())).size).toBe(6);
      expect((await dayOf(asha, '24')).day.punches[0]).toMatchObject({ state: decisions.at(-1)!.verdict, decision: { reason: decisions.at(-1)!.reason } });

      // The end is confirmed and typed at once: whoever is second sees the day of the first.
      await decide(of, [a.id], 'ACCEPTED');
      const [confirmed] = await Promise.all([confirm(of, [[asha, '24']]), correct(asha, '24', { kind: 'TIMES', checkOut: '17:30' })]);
      expect([null, 'This day has no automatic end any more. Load the page again.']).toContain(confirmed.results[0].problem);
      expect((await dayOf(asha, '24')).day).toMatchObject({ checkOut: india('24 17:30'), closedAt: null });
      expect(await prisma.hrConfirmedEnd.count({ where: { employeeId: asha.id } })).toBe(confirmed.done);

      const [{ id }] = await corrections(asha.id);
      expect((await Promise.all([1, 2, 3].map(() => refusal(as(of, (hr) => changes.undo(hr, id)))))).sort()).toEqual(['409', '409', 'done']);
    });
  });

  describe('a photo and a map point', () => {
    const open = (who: Worker, id: string, more?: Partial<RequestUser>, by = opener) => as(who.of, (hr) => by.open(hr, id), more);
    const jpeg = () => sharp({ create: { width: 60, height: 40, channels: 3, background: '#804020' } }).jpeg().toBuffer();
    async function withPhoto(who: Worker): Promise<string> {
      const { punch } = await tap(who, '24 09:00', { photoComes: false });
      await as(who.of, async () => photos.receive(...appOf(who), punch.id, await jpeg()));
      return punch.id;
    }

    it('are shown, and each time is written down before', async () => {
      const who = await worker(await company());
      const id = await withPhoto(who);
      const { photo, point } = await open(who, id);
      expect(await sharp(Buffer.from(photo!, 'base64')).metadata()).toMatchObject({ format: 'jpeg', width: 60, height: 40 });
      expect(point).toEqual({ ...MAIN, accuracy: 12.5 });
      await open(who, id);
      expect((await auditOf(who.of, 'HR_PUNCH')).map(({ action, entityId, userId, newValues }) => ({ action, entityId, userId, newValues }))).toEqual(
        Array(2).fill({ action: 'SECRET_ACCESSED', entityId: id, userId: who.of.hr.id, newValues: { employeeId: who.id, photo: true, point: true } }));
      const broken = new OpenPunchService(prisma, { logRequired: async () => { throw new Error('no audit'); } } as unknown as AuditService, office, storage, { besideCheckIn: async () => null } as never);
      await expect(open(who, id, undefined, broken)).rejects.toThrow('no audit');
    });

    it('are null when there is none, or no longer', async () => {
      const who = await worker(await company());
      const { punch } = await tap(who, '24 09:00', { photo: false, photoComes: false, location: null, noLocation: 'OFF' });
      expect(await open(who, punch.id)).toEqual({ photo: null, point: null, face: null });
      const id = await withPhoto(who);
      // 6 months later, before the daily job.
      at('2027-06-25T06:00:00Z');
      expect(await open(who, id)).toEqual({ photo: null, point: null, face: null });
      expect((await auditOf(who.of, 'HR_PUNCH')).map(({ newValues }) => newValues)).toEqual(Array(2).fill({ employeeId: who.id, photo: false, point: false }));
    });

    it('a missing key or file is said in a sentence, and is no viewing', async () => {
      const who = await worker(await company());
      const id = await withPhoto(who);
      jest.spyOn((opener as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => undefined);
      process.env.SECRET_VAULT_KEYS = vaultKey(2);
      expect(await refusal(open(who, id))).toBe('503 PHOTO_NOT_OPENED');
      delete process.env.SECRET_VAULT_KEYS;
      expect(await refusal(open(who, id))).toBe('503 PHOTO_NOT_OPENED');
      process.env.SECRET_VAULT_KEYS = vaultKey(1);
      const { storageKey } = await prisma.hrPunchPhoto.findFirstOrThrow({ where: { punchId: id } });
      rmSync(join(uploads, storageKey));
      expect(await refusal(open(who, id))).toBe('503 PHOTO_NOT_OPENED');
      expect(await auditOf(who.of, 'HR_PUNCH')).toEqual([]);
    });
  });

  it('an export is written down with what was in it', async () => {
    const of = await company();
    const file = { from: '2026-12-01', to: '2026-12-31', people: 12 };
    expect(await as(of, (hr) => attendance.exported(hr, { ...file, shopId: of.main }))).toEqual({ ok: true });
    expect(await as(of, (hr) => attendance.exported(hr, { ...file, shopId: 'none' }))).toEqual({ ok: true });
    expect(await as(of, (hr) => attendance.exported(hr, file))).toEqual({ ok: true });
    expect(await refusal(as(of, (hr) => attendance.exported(hr, { ...file, to: '2026-11-30' })))).toBe('400 to');
    expect(await as(of, (hr) => attendance.exported(hr, { ...file, from: '2026-09-01' }))).toEqual({ ok: true });
    // The clock stands still here, so they all have the same time and come in any order.
    const logged = (await auditOf(of)).map(({ action, newValues }) => [action, newValues]);
    expect(logged).toHaveLength(4);
    expect(logged).toEqual(expect.arrayContaining([{ ...file, shopId: of.main }, { ...file, shopId: 'none' }, file, { ...file, from: '2026-09-01' }].map((said) => ['EXPORT_REPORT', said])));
  });
});
