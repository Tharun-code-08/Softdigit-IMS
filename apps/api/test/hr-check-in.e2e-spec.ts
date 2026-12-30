import { randomUUID } from 'crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConflictException, type HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import sharp from 'sharp';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { LocalStorageProvider } from '../src/common/storage/local-storage.provider';
import { StorageProviderFactory } from '../src/common/storage/storage-provider.factory';
import { StorageService } from '../src/common/storage/storage.service';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { SetCheckInRuleDto } from '../src/modules/attendance/check-in-rules.dto';
import { CheckInRulesService } from '../src/modules/attendance/check-in-rules.service';
import { MeService } from '../src/modules/attendance/me.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { PunchCleanupProcessor } from '../src/modules/attendance/punch-cleanup.jobs';
import { PunchCleanupService } from '../src/modules/attendance/punch-cleanup.service';
import { openPhoto } from '../src/modules/attendance/punch-photo';
import { PunchPhotosService } from '../src/modules/attendance/punch-photos.service';
import type { PunchAnswerDto, PunchBodyDto, PunchLocationDto } from '../src/modules/attendance/punches.dto';
import { PunchesService } from '../src/modules/attendance/punches.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrAppService } from '../src/modules/hr-app/hr-app.service';
import type { SaveHrShopDto } from '../src/modules/hr-setup/hr-shops.dto';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { ShopsService } from '../src/modules/shops/shops.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** 08:58:08 in India on Thursday, 24 December 2026, unless a test says otherwise. */
const MORNING = '2026-12-24T03:28:08.000Z';
const TAPPED = '2026-12-24T03:28:03.000Z';
const PHONE_TIME = '2026-12-24T08:58:03.120+05:30';
const DAY = 24 * 3600_000;
/** Without the face check: see hr-face.e2e-spec.ts. */
const NO_FACES = { isAsked: async () => false } as never;
const MAIN = { latitude: 13.0827, longitude: 80.2707 };
/** 2 km north of the main shop. */
const SECOND = { latitude: 13.1006864, longitude: 80.2707 };
const PLACE = { ...MAIN, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: '2026-12-01' } as const satisfies SaveHrShopDto;
const AT_MAIN: PunchLocationDto = { ...MAIN, accuracy: 12.5, ageSeconds: 3, mock: false };
const north = (metres: number, more: Partial<PunchLocationDto> = {}): PunchLocationDto => ({ ...AT_MAIN, latitude: MAIN.latitude + metres / 111_194.93, ...more });

/** Check-ins on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Check-in of the HR app (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let me: MeService;
  let punches: PunchesService;
  let photos: PunchPhotosService;
  let storage: StorageService;
  let attendance: MyAttendanceService;
  let cleanup: PunchCleanupService;
  let flags: FeatureFlagsService;
  let rules: CheckInRulesService;
  let phones: StaffPhonesService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let roster: RosterService;
  let employees: EmployeesService;
  let history: HrHistoryService;
  let roles: Record<string, string>;
  const switchedOff = new Set<string>();
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  const uploads = mkdtempSync(join(tmpdir(), 'hr-photos-'));
  const vaultKey = (byte: number) => `hc${byte}:${Buffer.alloc(32, byte).toString('base64')}`;
  const savedKeys = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { hr: RequestUser; companyId: string; main: string; second: string; day: string; night: string };
  type Worker = { of: Company; id: string; userId: string; device: string };

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hc-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }

  /** Two shops 2 km apart, attendance from 1 December, a day shift with a rest and a night shift. */
  async function company(place: Partial<SaveHrShopDto> = {}, timeZone?: string): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HC${tag}${n}`, companyName: `Check-in ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const shop = async (shopName: string) => {
      const s = ++seq;
      return (await prisma.shop.create({ data: { companyId, shopNumber: `HC-${tag}-${s}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hc-${tag.toLowerCase()}-${s}@e2e.local` } })).id;
    };
    const [main, second] = [await shop('Main'), await shop('Second')];
    const id = await account(`Owner ${n}`, RoleName.OWNER, companyId);
    const own: Company = { companyId, main, second, day: '', night: '', hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [main, second], permissions: ['employee:read', 'employee:write'] } };
    await saveShop(own, main, place);
    await saveShop(own, second, { ...SECOND, ...place, ...(place.latitude === null ? {} : SECOND) });
    own.day = (await as(own, (hr) => shifts.add(hr, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    own.night = (await as(own, (hr) => shifts.add(hr, { name: 'Night', starts: '22:00', ends: '06:00', restFrom: null, restTo: null, graceMinutes: 0 }))).id;
    return own;
  }

  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>) => TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.hr));
  const saveShop = (of: Company, id: string, more: Partial<SaveHrShopDto>) => as(of, (hr) => shops.save(hr, id, { ...PLACE, ...more }));

  /** Somebody of the main shop with the day shift every day, signed in on their first phone. */
  async function worker(of: Company, more: Partial<CreateEmployeeDto> = {}, shiftId = of.day): Promise<Worker> {
    const userId = await account('Login', RoleName.STAFF, of.companyId);
    const { id } = await as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, shopId: of.main, userId, ...more }));
    await as(of, (hr) => roster.giveUsual(hr, { employeeIds: [id], shiftId, weeklyOffs: [], from: '2026-11-01', reason: 'Entered late' }));
    return { of, id, userId, device: await phone(userId, of) };
  }
  /** A phone that the person is signed in on. */
  async function phone(userId: string, { companyId }: Company): Promise<string> {
    const deviceId = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId, activeCompanyId: companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return deviceId;
  }

  const body = (more: Partial<PunchBodyDto> = {}): PunchBodyDto => ({ key: randomUUID(), kind: 'IN', secondsAgo: 5, timeSure: true, phoneTime: PHONE_TIME, location: AT_MAIN, noLocation: null, photo: true, ...more });
  const NO_LOCATION = { location: null, noLocation: 'DENIED' } as const;
  const send = ({ of, userId, device }: Worker, more: Partial<PunchBodyDto> = {}): Promise<PunchAnswerDto> => {
    return as(of, () => punches.receive(...caller({ of, userId, device }), body(more)));
  };
  /** The user of the access token and the headers of their HR app. */
  const caller = ({ of, userId, device }: Pick<Worker, 'of' | 'userId' | 'device'>) =>
    [{ ...of.hr, id: userId, role: RoleName.STAFF, permissions: [] as string[], appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device }] as const;
  const sendPhoto = (who: Worker, punchId: string, photo: Buffer | undefined, by = photos) => as(who.of, () => by.receive(...caller(who), punchId, photo));
  const filesOf = ({ companyId }: Company) => {
    const folder = join(uploads, `tenant-${companyId}`, 'hr-punch-photos');
    return existsSync(folder) ? readdirSync(folder) : [];
  };
  const verdict = async (who: Worker, more?: Partial<PunchBodyDto>) => {
    const { punch: { state, marks, place, distance } } = await send(who, more);
    return [state, marks.join('+'), place, distance].filter((part) => part !== '' && part !== null).join(' ');
  };
  const rowOf = (id: string) => prisma.hrPunch.findUniqueOrThrow({ where: { id }, include: { point: true } });
  const setRule = (who: Worker, more: Partial<SetCheckInRuleDto> = {}) => {
    // The clock goes on a little, for the order of the history.
    jest.setSystemTime(Date.now() + 1);
    return as(who.of, (hr) => rules.set(hr, who.id, { way: 'PHONE', shopIds: [], outside: false, from: '2026-12-24', reason: 'Asked by the shop', ...more }));
  };
  const rulesOf = (who: Worker, more: Partial<RequestUser> = {}) => as(who.of, (hr) => rules.of({ ...hr, ...more }, who.id));
  const takeBack = (who: Worker, id: string) => as(who.of, (hr) => rules.takeBack(hr, who.id, id));
  const edit = (who: Worker, dto: UpdateEmployeeDto) => as(who.of, (hr) => employees.update(hr, who.id, dto));
  const approve = async ({ of, id, device }: Worker) => as(of, async (hr) => phones.approve(hr, id, (await prisma.staffPhone.findFirstOrThrow({ where: { employeeId: id, deviceId: device } })).id));
  const lines = async (who: Worker) => (await as(who.of, (hr) => history.list(hr, { kind: 'setup', employeeId: who.id, take: 100 }))).data.filter(({ action }) => action.startsWith('CHECK_IN')).reverse();

  /** Status with the code or the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string | number) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** "24 21:55" in India. */
  const clock = (text: string) => at(`2026-12-${text.replace(' ', 'T')}:00+05:30`);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    phones = new StaffPhonesService(prisma, audit);
    flags = { isEnabled: async (companyId: string) => !switchedOff.has(companyId) } as unknown as FeatureFlagsService;
    me = new MeService(prisma, phones);
    punches = new PunchesService(prisma, flags, me, { isOn: async () => false } as never);
    const config = { get: (key: string, otherwise?: string) => (key === 'UPLOAD_STORAGE_DIR' ? uploads : otherwise) } as unknown as ConfigService;
    storage = new StorageService(new StorageProviderFactory(config, new LocalStorageProvider(config), {} as never, {} as never), new TenantStorageService(prisma, new TenantUsageService(prisma, config, audit), audit));
    photos = new PunchPhotosService(prisma, me, storage, NO_FACES);
    attendance = new MyAttendanceService(prisma, flags, me);
    cleanup = new PunchCleanupService(prisma, photos);
    const office = new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as unknown as FeatureFlagsService);
    rules = new CheckInRulesService(prisma, audit, office);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    roster = new RosterService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    history = new HrHistoryService(prisma, office);
  });
  beforeEach(() => {
    at(MORNING);
    process.env.SECRET_VAULT_KEYS = vaultKey(1);
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
  });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', savedKeys.keys], ['SECRET_VAULT_ACTIVE_KEY', savedKeys.active]] as const) {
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
    it('one key of several people is a check-in of each of them, in one company and in two', async () => {
      const [a, b] = [await company(), await company()];
      const [asha, bala, chitra] = [await worker(a), await worker(a), await worker(b)];
      const key = randomUUID();
      const ids = [];
      for (const who of [asha, bala, chitra]) ids.push((await send(who, { key, kind: who === asha ? 'IN' : 'OUT' })).punch.id);
      expect(new Set(ids).size).toBe(3);
      expect((await send(asha, { key })).punch.id).toBe(ids[0]);
    });

    it('rules of somebody of another company are answered like an unknown id, and so are its shops', async () => {
      const [a, b] = [await company(), await company()];
      const [mine, theirs] = [await worker(a), await worker(b)];
      const { id } = await setRule(theirs, { from: '2027-01-04' });
      for (const employeeId of [theirs.id, randomUUID()]) {
        expect(await refusal(as(a, (hr) => rules.of(hr, employeeId)))).toBe('404');
        expect(await refusal(as(a, (hr) => rules.takeBack(hr, employeeId, id)))).toBe('404');
        expect(await refusal(setRule({ ...mine, id: employeeId }))).toBe('404');
      }
      for (const line of [id, randomUUID()]) expect(await refusal(takeBack(mine, line))).toBe('404');
      for (const shopId of [b.main, randomUUID()]) expect(await refusal(setRule(mine, { shopIds: [a.second, shopId] }))).toBe('400 shopIds');
      expect((await rulesOf(mine)).now).toBeNull();
      expect((await rulesOf(theirs)).coming).toHaveLength(1);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const who = await worker(b);
      const { id: ruleId } = await setRule(who, { shopIds: [b.second] });
      const { punch } = await send(who);
      const [own, time] = [{ companyId: b.companyId }, new Date()];
      const photo = { ...own, id: randomUUID(), punchId: punch.id, receivedAt: time, createdAt: time, storageKey: 'x', sizeBytes: 1, kekId: 'k', wrappedKey: 'x', ciphertext: 'x' };
      const decision = { ...own, punchId: punch.id, verdict: 'ACCEPTED', decidedAt: time } as const;
      const end = { ...own, employeeId: who.id, date: new Date('2026-12-23'), time, confirmedAt: time };
      await prisma.hrPunchPhoto.create({ data: photo });
      await prisma.hrPunchDecision.create({ data: decision });
      await prisma.hrConfirmedEnd.create({ data: end });
      const counts = (of: Company) => as(of, () => Promise.all([
        prisma.hrPersonCheckInRule.count(), prisma.hrPersonCheckInShop.count(), prisma.hrPunch.count(), prisma.hrPunchPoint.count(), prisma.hrPunchPhoto.count(), prisma.hrPunchDecision.count(), prisma.hrConfirmedEnd.count(),
      ]));
      expect(await counts(b)).toEqual([1, 1, 1, 1, 1, 1, 1]);
      expect(await counts(a)).toEqual([0, 0, 0, 0, 0, 0, 0]);

      const { point: _point, ...stored } = await rowOf(punch.id);
      const writes: (() => Promise<unknown>)[] = [
        () => prisma.hrPersonCheckInRule.create({ data: { ...own, employeeId: who.id, validFrom: time, way: 'PHONE', outside: false, reason: 'x' } }),
        () => prisma.hrPersonCheckInShop.create({ data: { ...own, ruleId, shopId: b.main } }),
        () => prisma.hrPunch.create({ data: { ...stored, id: randomUUID(), key: randomUUID() } }),
        () => prisma.hrPunchPoint.create({ data: { ...own, ...AT_MAIN, punchId: punch.id, receivedAt: time } }),
        () => prisma.hrPunchPhoto.create({ data: { ...photo, id: randomUUID() } }),
        () => prisma.hrPunchDecision.create({ data: decision }),
        () => prisma.hrConfirmedEnd.create({ data: { ...end, date: new Date('2026-12-22') } }),
      ];
      for (const write of writes) await expect(as(a, write)).rejects.toThrow(/row-level security/);
    });
  });

  describe('how a person checks in', () => {
    it('with an HR role: only the Owner and HR change it, and only the Owner for themselves', async () => {
      const of = await company();
      const who = await worker(of);
      withHrRole.add(of.companyId);
      const change = (by: Partial<RequestUser>, id = who.id) => refusal(as(of, (hr) => rules.set({ ...hr, ...by }, id, { way: 'NOT_NEEDED', shopIds: [], outside: false, from: '2026-12-25', reason: 'Field staff' })));
      const [admin, staffOfHr, own] = [{ role: RoleName.ADMIN }, { role: RoleName.ADMIN, isHr: true }, { role: RoleName.ADMIN, isHr: true, id: who.userId }];

      expect(await change(admin)).toBe('403 PEOPLE_READ_ONLY');
      expect(await change(own)).toBe('403 OWN_RECORD');
      // Their login for HR alone, while the staff record has the one for the app.
      for (const id of [who.id, who.id.toUpperCase()]) expect(await change({ ...staffOfHr, ownEmployeeId: who.id }, id)).toBe('403 OWN_RECORD');
      expect((await rulesOf(who)).coming).toEqual([]);
      expect(await change(staffOfHr)).toBe('done');
      const [{ id }] = (await rulesOf(who)).coming;
      expect(await refusal(as(of, (hr) => rules.takeBack({ ...hr, ...own }, who.id, id)))).toBe('403 OWN_RECORD');
      expect(await change({ id: who.userId })).toBe('done');
    });

    it('shows the rule of today, the coming ones and the home shop', async () => {
      const own = await company();
      const who = await worker(own);
      expect(await rulesOf(who)).toEqual({ now: null, coming: [], earlier: [], under18: false, birthDateKnown: false, homeShop: { id: own.main, name: 'Main' } });
      const first = await setRule(who, { shopIds: [own.second], outside: true, reason: 'Field staff' });
      expect(first).toEqual({ id: expect.any(String), way: 'PHONE', shops: [{ id: own.second, name: 'Second' }], outside: true, from: '2026-12-24', reason: 'Field staff' });
      const later = await setRule(who, { way: 'NOT_NEEDED', from: '2027-02-01', reason: 'Manager' });
      const soon = await setRule(who, { way: 'HR_MARKS', from: '2026-12-25', reason: 'No phone' });
      await edit(who, { dateOfBirth: '1999-05-01', shopId: own.second });
      expect(await rulesOf(who)).toEqual({ now: first, coming: [soon, later], earlier: [], under18: false, birthDateKnown: true, homeShop: { id: own.second, name: 'Second' } });
      // 00:01 on the 25th in India, still the 24th in Greenwich.
      at('2026-12-24T18:31:00Z');
      expect(await rulesOf(who)).toMatchObject({ now: soon, coming: [later] });
    });

    it('shows the older rules that started in the days HR can still change', async () => {
      const who = await worker(await company());
      const old = await setRule(who, { from: '2026-11-01', outside: true });
      const [second, now] = [await setRule(who, { from: '2026-12-01', way: 'NOT_NEEDED' }), await setRule(who, { from: '2026-12-10' })];
      expect(await rulesOf(who)).toMatchObject({ now, coming: [], earlier: [old, second] });
      expect((await rulesOf(who, { permissions: ['employee:read'] })).earlier.map(({ reason }) => reason)).toEqual([null, null]);
      // In January the first open day is 1 December.
      at('2027-01-04T06:00:00Z');
      expect((await rulesOf(who)).earlier).toEqual([second]);
    });

    it('the reason is only for people who may change the rule, and never in the audit log', async () => {
      const own = await company();
      const who = await worker(own);
      await setRule(who, { reason: 'Something private' });
      await setRule(who, { way: 'HR_MARKS', from: '2027-01-04', reason: 'Something private' });
      const seen = await rulesOf(who, { permissions: ['employee:read'] });
      expect([seen.now!.reason, seen.coming[0].reason]).toEqual([null, null]);
      const audit = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'CHECK_IN_RULE' } });
      expect(audit).toHaveLength(2);
      expect(JSON.stringify(audit)).not.toContain('private');
    });

    it('a second rule for the same day replaces the first; each change is one line in the history', async () => {
      const own = await company();
      const who = await worker(own);
      const { id } = await setRule(who, { shopIds: [own.second] });
      expect(await setRule(who, { way: 'HR_MARKS', reason: 'No phone' })).toMatchObject({ id, way: 'HR_MARKS', shops: [], reason: 'No phone' });
      // The same again changes nothing.
      await setRule(who, { way: 'HR_MARKS', reason: 'No phone' });
      expect(await prisma.hrPersonCheckInRule.count({ where: { employeeId: who.id } })).toBe(1);
      await setRule(who, { way: 'HR_MARKS', reason: 'Phone broken' });
      expect((await rulesOf(who)).now).toMatchObject({ id, reason: 'Phone broken' });
      const from = { field: 'from', from: null, to: '2026-12-24' };
      expect((await lines(who)).map(({ action, changes, reason }) => ({ action, changes, reason }))).toEqual([
        { action: 'CHECK_IN_RULE_SET', reason: 'Asked by the shop', changes: [{ field: 'shops', from: 'none', to: 'Second' }, from] },
        { action: 'CHECK_IN_RULE_SET', reason: 'No phone', changes: [{ field: 'way', from: 'PHONE', to: 'HR_MARKS' }, { field: 'shops', from: 'Second', to: 'none' }, from] },
        { action: 'CHECK_IN_RULE_SET', reason: 'Phone broken', changes: [from] },
      ]);
    });

    it('is taken back before it starts, never after, by the day of the company', async () => {
      const own = await company();
      const who = await worker(own);
      const started = await setRule(who, { outside: true });
      const coming = await setRule(who, { way: 'NOT_NEEDED', from: '2026-12-25' });
      expect(await refusal(takeBack(who, started.id))).toBe('409');
      at('2026-12-24T18:31:00Z');
      expect(await refusal(takeBack(who, coming.id))).toBe('409');
      at(MORNING);
      // Of somebody else.
      expect(await refusal(takeBack({ ...who, id: (await worker(own)).id }, coming.id))).toBe('404');
      expect(await takeBack(who, coming.id)).toEqual({ ok: true });
      expect(await refusal(takeBack(who, coming.id))).toBe('404');
      expect(await rulesOf(who)).toMatchObject({ now: started, coming: [] });
      const last = (await lines(who)).find(({ action }) => action === 'CHECK_IN_RULE_TAKEN_BACK')!;
      expect(last).toMatchObject({ employee: { id: who.id }, reason: null, changes: [{ field: 'way', from: 'NOT_NEEDED', to: 'PHONE' }, { field: 'outside', from: 'false', to: 'true' }, { field: 'from', from: '2026-12-25', to: null }] });
    });

    it('names the field that is refused', async () => {
      const who = await worker(await company());
      expect(await refusal(setRule(who, { from: '2026-10-31' }))).toBe('400 from');
      expect(await refusal(setRule(who, { from: '2027-12-25' }))).toBe('400 from');
      expect(await refusal(setRule(who, { way: 'HR_MARKS', shopIds: [who.of.second] }))).toBe('400 shopIds');
      expect(await refusal(setRule(who, { way: 'NOT_NEEDED', outside: true }))).toBe('400 outside');
      expect(await refusal(setRule(who, { from: '2026-11-01' }))).toBe('done');
    });

    it('saving, replacing and taking back at the same moment leave one line per day', async () => {
      const who = await worker(await company());
      const { id } = await setRule(who, { from: '2027-01-04' });
      const done = await Promise.all([
        ...(['PHONE', 'HR_MARKS', 'NOT_NEEDED', 'PHONE'] as const).map((way, n) => refusal(setRule(who, { way, from: '2027-01-05', reason: `Call ${n}` }))),
        refusal(takeBack(who, id)), refusal(takeBack(who, id)), refusal(takeBack(who, id)),
      ]);
      expect(done.slice(0, 4)).toEqual(['done', 'done', 'done', 'done']);
      expect(done.slice(4).sort()).toEqual(['404', '404', 'done']);
      expect((await rulesOf(who)).coming.map(({ from }) => from)).toEqual(['2027-01-05']);
      expect(await lines(who)).toHaveLength(6);
    });

    it('under 18 HR marks the days until the day before the birthday, whatever the rule says', async () => {
      const who = await worker(await company(), { dateOfBirth: '2008-12-25' });
      await setRule(who, { outside: true });
      expect(await rulesOf(who)).toMatchObject({ under18: true, birthDateKnown: true, now: { way: 'PHONE' } });
      expect(await send(who)).toMatchObject({ punch: { marks: ['NOT_BY_PHONE'], place: 'UNKNOWN' }, day: { way: 'HR_MARKS', state: 'TO_BE_MARKED' } });
      clock('25 08:58');
      expect(await rulesOf(who)).toMatchObject({ under18: false });
      expect(await send(who)).toMatchObject({ punch: { state: 'COUNTED', marks: [], place: 'AT_SHOP' }, day: { date: '2026-12-25', way: 'PHONE', state: 'WORKING' } });
      // Tapped on the 24th, and it arrives on the birthday.
      expect((await send(who, { kind: 'OUT', secondsAgo: 11 * 3600 })).punch.marks).toEqual(['NOT_BY_PHONE', 'SENT_LATER']);
    });
  });

  describe('a check-in', () => {
    it('is kept as it came and answered with its day', async () => {
      const own = await company();
      const who = await worker(own);
      const sent = body({ location: { ...AT_MAIN, latitude: 13.082700123456789 } });
      const { punch, day } = await send(who, sent);
      expect(punch).toEqual({ id: expect.any(String), kind: 'IN', time: TAPPED, receivedAt: MORNING, state: 'COUNTED', marks: [], shop: { id: own.main, name: 'Main' }, place: 'AT_SHOP', distance: null, photo: 'WAITING', reason: null });
      expect(day).toEqual({
        date: '2026-12-24', state: 'WORKING', first: null, second: null, kind: 'SHIFT', holiday: null, leave: null, workFrom: '2026-12-24T03:30:00.000Z', workTo: '2026-12-24T12:30:00.000Z', way: 'PHONE', shop: { id: own.main, name: 'Main' },
        shift: { id: own.day, name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00' },
        checkIn: TAPPED, checkOut: null, checkOutUntil: '2026-12-24T16:30:00.000Z', closedAt: null, waitingForHr: false,
        workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0, punches: [punch], corrected: null,
      });
      const { point, ...row } = await rowOf(punch.id);
      const receivedAt = new Date(MORNING);
      expect(row).toEqual({
        id: punch.id, companyId: own.companyId, employeeId: who.id, key: sent.key, kind: 'IN', secondsAgo: 5, timeSure: true, phoneTime: PHONE_TIME, noLocation: null, deviceId: who.device,
        time: new Date(TAPPED), receivedAt, refused: false, marks: [], faceAt: null, place: 'AT_SHOP', shopId: own.main, distance: 0, photo: 'WAITING', phoneApprovedAt: null,
      });
      expect(point).toEqual({ punchId: punch.id, companyId: own.companyId, receivedAt, ...sent.location });

      clock('24 18:10');
      expect((await send(who, { kind: 'OUT' })).day).toMatchObject({ state: 'DONE', first: 'PRESENT', second: 'PRESENT', workedMinutes: 491, extraMinutes: 11, punches: [{ kind: 'IN' }, { kind: 'OUT' }] });
    });

    it('is personal: nothing about it is written to the audit log or the history', async () => {
      const own = await company();
      const who = await worker(own);
      await send(who);
      const written = async () => JSON.stringify([await prisma.auditLog.findMany({ where: { companyId: own.companyId, userId: who.userId } }), await prisma.hrHistory.findMany({ where: { companyId: own.companyId, actorId: who.userId } })]);
      // Only that a phone was used for the first time.
      const before = await written();
      await send(who, { kind: 'OUT', location: north(5000) });
      expect(await written()).toBe(before);
      expect(before).not.toMatch(/latitude|13\.08|distance|OUTSIDE/);
    });

    describe('where the person is', () => {
      const cases: [string, Partial<SaveHrShopDto>, Partial<SetCheckInRuleDto> | null, Partial<PunchBodyDto>, string, string][] = [
        ['at the shop', { outside: 'REFUSE' }, null, {}, 'COUNTED AT_SHOP', 'COUNTED SENT_LATER AT_SHOP'],
        ['inside the radius with the accuracy', { outside: 'REFUSE' }, null, { location: north(150, { accuracy: 50 }) }, 'COUNTED AT_SHOP', 'COUNTED SENT_LATER AT_SHOP'],
        ['outside, REFUSE', { outside: 'REFUSE' }, null, { location: north(300) }, 'REFUSED OUTSIDE OUTSIDE 300', 'TO_CHECK OUTSIDE+SENT_LATER OUTSIDE'],
        ['outside, FLAG', {}, null, { location: north(300) }, 'TO_CHECK OUTSIDE OUTSIDE', 'TO_CHECK OUTSIDE+SENT_LATER OUTSIDE'],
        ['outside, and the person may', { outside: 'REFUSE' }, { outside: true }, { location: north(300) }, 'COUNTED OUTSIDE', 'COUNTED SENT_LATER OUTSIDE'],
        ['at another shop that is not allowed', { outside: 'REFUSE' }, null, { location: { ...AT_MAIN, ...SECOND } }, 'REFUSED OUTSIDE OUTSIDE 2000', 'TO_CHECK OUTSIDE+SENT_LATER OUTSIDE'],
        ['no location, REFUSE', { noLocation: 'REFUSE' }, null, NO_LOCATION, 'REFUSED NO_LOCATION UNKNOWN', 'TO_CHECK NO_LOCATION+SENT_LATER UNKNOWN'],
        ['no location, FLAG', {}, null, NO_LOCATION, 'TO_CHECK NO_LOCATION UNKNOWN', 'TO_CHECK NO_LOCATION+SENT_LATER UNKNOWN'],
        ['a fake location', { outside: 'REFUSE', noLocation: 'REFUSE' }, null, { location: { ...AT_MAIN, mock: true } }, 'TO_CHECK FAKE_LOCATION UNKNOWN', 'TO_CHECK FAKE_LOCATION+SENT_LATER UNKNOWN'],
        ['a poor reading', { outside: 'REFUSE', noLocation: 'REFUSE' }, null, { location: north(5000, { accuracy: 200.5 }) }, 'TO_CHECK POOR_LOCATION UNKNOWN', 'TO_CHECK POOR_LOCATION+SENT_LATER UNKNOWN'],
        ['no shop has a location yet', { latitude: null, longitude: null, outside: 'REFUSE', noLocation: 'REFUSE' }, null, {}, 'COUNTED UNKNOWN', 'COUNTED SENT_LATER UNKNOWN'],
      ];

      // Not it.each, which the wrapper in system-access.ts does not know.
      for (const [name, place, rule, sent, atOnce, later] of cases) {
        it(name, async () => {
          const who = await worker(await company(place));
          if (rule) await setRule(who, rule);
          expect(await verdict(who, { ...sent, secondsAgo: 60 })).toBe(atOnce);
          expect(await verdict(who, { ...sent, secondsAgo: 60.001 })).toBe(later);
        });
      }

      it('another allowed shop counts like the home shop, from the day of the rule on', async () => {
        const own = await company({ outside: 'REFUSE' });
        const who = await worker(own);
        await setRule(who, { shopIds: [own.second], from: '2026-12-25' });
        const there = { location: { ...AT_MAIN, ...SECOND } };
        expect((await send(who, there)).punch).toMatchObject({ state: 'REFUSED', distance: 2000, shop: { name: 'Main' } });
        clock('25 08:58');
        expect(await send(who, there)).toMatchObject({ punch: { state: 'COUNTED', place: 'AT_SHOP', distance: null, shop: { id: own.second, name: 'Second' } }, day: { shop: { name: 'Second' } } });
        // The rule and the shop of the day of the tap.
        expect((await send(who, { ...there, kind: 'OUT', secondsAgo: 20 * 3600 })).punch.marks).toEqual(['OUTSIDE', 'SENT_LATER']);
      });

      it('somebody without a shop is never refused', async () => {
        const who = await worker(await company({ outside: 'REFUSE', noLocation: 'REFUSE' }), { shopId: null });
        expect(await verdict(who)).toBe('COUNTED UNKNOWN');
        expect((await send(who, { kind: 'OUT', ...NO_LOCATION })).punch.state).toBe('TO_CHECK');
        // Also with another allowed shop: they may be anywhere, and the app is told so.
        await setRule(who, { shopIds: [who.of.second] });
        expect(await verdict(who)).toBe('COUNTED OUTSIDE');
        expect(await as(who.of, () => attendance.now(...caller(who)))).toMatchObject({ canCheckInOutside: true, shops: [{ id: who.of.second }] });
      });
    });

    it('its shop cannot be deleted, nor one that a rule names', async () => {
      const own = await company();
      const who = await worker(own);
      const remove = (id: string) => as(own, (hr) => new ShopsService(prisma, {} as never, {} as never, {} as never).remove(hr, id)).then(() => 'done', (error: Error) => error.message);
      await setRule(who, { shopIds: [own.second] });
      await saveShop(own, own.second, { latitude: null, longitude: null, attendanceFrom: null });
      expect(await remove(own.second)).toMatch(/it still has check-in rules\./);
      await saveShop(own, own.second, SECOND);
      await send(who, { location: { ...AT_MAIN, ...SECOND } });
      await setRule(who);
      await saveShop(own, own.second, { latitude: null, longitude: null, attendanceFrom: null });
      expect(await remove(own.second)).toMatch(/it still has check-ins\./);
      await prisma.hrPunch.deleteMany({ where: { employeeId: who.id } });
      expect(await remove(own.second)).toBe('done');
    });

    it('with HR_MARKS neither location nor photo is kept; with NOT_NEEDED both are; both are marked', async () => {
      const own = await company({ outside: 'REFUSE', noLocation: 'REFUSE' });
      const who = await worker(own);
      await setRule(who, { way: 'HR_MARKS' });
      const marked = await send(who, { location: north(300) });
      expect(marked).toMatchObject({ punch: { state: 'TO_CHECK', marks: ['NOT_BY_PHONE'], place: 'UNKNOWN', shop: null, photo: 'NONE' }, day: { way: 'HR_MARKS', state: 'TO_BE_MARKED' } });
      expect(await rowOf(marked.punch.id)).toMatchObject({ point: null, distance: null, shopId: null, photo: 'NOT_KEPT' });
      await setRule(who, { way: 'NOT_NEEDED' });
      const free = await send(who, { kind: 'OUT', location: north(300) });
      expect(free.punch).toMatchObject({ state: 'TO_CHECK', marks: ['NOT_BY_PHONE'], place: 'OUTSIDE', photo: 'WAITING' });
      expect((await rowOf(free.punch.id)).point).not.toBeNull();
    });

    it('keeps no location when HR takes over the days while it waits', async () => {
      const own = await company();
      const who = await worker(own);
      // A phone that is known, so that the second one waits only where it is stored.
      await send(who);
      let sent: Promise<PunchAnswerDto>;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM employees WHERE id = ${who.id}::uuid FOR UPDATE`;
        sent = send(who, { kind: 'OUT' });
        await new Promise((done) => setTimeout(done, 1000));
        await tx.hrPersonCheckInRule.create({ data: { companyId: own.companyId, employeeId: who.id, validFrom: new Date('2026-12-24'), way: 'HR_MARKS', outside: false, reason: 'x' } });
      }, { timeout: 20_000 });
      const { punch } = await sent!;
      expect(punch.marks).toEqual(['NOT_BY_PHONE']);
      expect(await rowOf(punch.id)).toMatchObject({ point: null, photo: 'NOT_KEPT' });
    });

    it('a check-out after its last time is marked until the shift changes', async () => {
      const own = await company();
      const who = await worker(own);
      await send(who);
      clock('24 22:30');
      const out = body({ kind: 'OUT' });
      expect(await send(who, out)).toMatchObject({ punch: { state: 'TO_CHECK', marks: ['AFTER_TIME'] }, day: { date: '2026-12-24', waitingForHr: true } });
      const late = (await as(own, (hr) => shifts.add(hr, { name: 'Late', starts: '09:00', ends: '20:00', restFrom: null, restTo: null, graceMinutes: 0 }))).id;
      await as(own, (hr) => roster.changeDays(hr, { employeeIds: [who.id], from: '2026-12-24', to: '2026-12-24', change: 'SHIFT', shiftId: late }));
      expect(await send(who, out)).toMatchObject({ punch: { state: 'COUNTED', marks: [] }, day: { date: '2026-12-24', state: 'DONE', waitingForHr: false } });
    });

    it('the photo: none announced is missing at once, one that does not come is after a day', async () => {
      const who = await worker(await company());
      expect((await send(who, { photo: false })).punch).toMatchObject({ state: 'TO_CHECK', marks: ['PHOTO_MISSING'], photo: 'NONE' });
      const waiting = body({ kind: 'OUT' });
      expect((await send(who, waiting)).punch).toMatchObject({ state: 'COUNTED', photo: 'WAITING' });
      at(new Date(MORNING).getTime() + DAY - 1);
      expect((await send(who, waiting)).punch.marks).toEqual([]);
      at(new Date(MORNING).getTime() + DAY);
      expect((await send(who, waiting)).punch).toMatchObject({ state: 'TO_CHECK', marks: ['PHOTO_MISSING'], photo: 'WAITING' });
      await prisma.hrPunch.updateMany({ where: { employeeId: who.id, key: waiting.key }, data: { photo: 'HERE' } });
      expect((await send(who, waiting)).punch).toMatchObject({ state: 'COUNTED', marks: [], photo: 'HERE' });
    });
  });

  describe('when the tap was', () => {
    it('is counted back from the clock of the server, whatever the phone says', async () => {
      const who = await worker(await company());
      at('2026-12-24T03:37:00.000Z');
      // Tapped at 08:58, received at 09:07: not late.
      expect(await send(who, { secondsAgo: 540, phoneTime: '1970-01-01T05:30:00.000+05:30' })).toMatchObject({
        punch: { time: '2026-12-24T03:28:00.000Z', receivedAt: '2026-12-24T03:37:00.000Z', state: 'COUNTED', marks: ['SENT_LATER'] }, day: { lateMinutes: 0 },
      });
    });

    it('after a restart it is the time of the phone when that can be, and HR decides', async () => {
      const own = await company();
      const unsure = async (phoneTime: string, secondsAgo = 5) => {
        const { time, state, marks } = (await send(await worker(own), { phoneTime, secondsAgo, timeSure: false })).punch;
        expect(state).toBe('TO_CHECK');
        expect(marks).toContain('TIME_NOT_SURE');
        return time;
      };
      expect(await unsure('2026-12-24T08:58:03.120+05:30')).toBe('2026-12-24T03:28:03.120Z');
      expect(await unsure('2026-12-24T03:28:03.120Z')).toBe('2026-12-24T03:28:03.120Z');
      // Not in the last 35 days, and in the future.
      expect(await unsure('1970-01-01T00:00:00.000Z')).toBe(MORNING);
      expect(await unsure('2026-12-24T08:58:08.001+05:30')).toBe(MORNING);
      // 50 years, below zero and more than a clock can hold: not used, and never too old.
      for (const secondsAgo of [50 * 365 * 86_400, -7, 1e300]) expect(await unsure(PHONE_TIME, secondsAgo)).toBe('2026-12-24T03:28:03.120Z');
    });

    it('is never refused for the place when it is not sure', async () => {
      const who = await worker(await company({ outside: 'REFUSE' }));
      expect(await verdict(who, { timeSure: false, location: north(300) })).toBe('TO_CHECK OUTSIDE+TIME_NOT_SURE OUTSIDE');
    });

    it('a check-out that arrives before its check-in finds its day again', async () => {
      const own = await company();
      const who = await worker(own, {}, own.night);
      clock('25 11:00');
      // Tapped at 06:05 after the night, received first.
      const out = body({ kind: 'OUT', secondsAgo: 4 * 3600 + 55 * 60 });
      expect((await send(who, out)).day).toMatchObject({ date: '2026-12-24', state: 'NOT_COMPLETE', waitingForHr: true });
      expect((await send(who, { secondsAgo: 13 * 3600 + 5 * 60 })).day).toMatchObject({ date: '2026-12-24', state: 'DONE', first: 'PRESENT', second: 'PRESENT', waitingForHr: false, workedMinutes: 490, punches: [{ kind: 'IN' }, { kind: 'OUT' }] });
      expect((await send(who, out)).day).toMatchObject({ date: '2026-12-24', state: 'DONE' });
    });

    it('by the clocks of the company', async () => {
      const own = await company({}, 'America/New_York');
      const who = await worker(own);
      // 08:58 in New York.
      at('2026-12-24T13:58:00Z');
      expect((await send(who)).day).toMatchObject({ date: '2026-12-24', state: 'WORKING', checkOutUntil: '2026-12-25T03:00:00.000Z', lateMinutes: 0 });
    });
  });

  describe('the same key again', () => {
    it('gives the same check-in with the day as it is now, and the first time stands', async () => {
      const who = await worker(await company());
      const sent = body({ location: { latitude: 13.08271234567891, longitude: 80.2707123456789, accuracy: 3.9000000953674316, ageSeconds: 0.1, mock: false } });
      const { punch } = await send(who, sent);
      at('2026-12-24T12:45:00Z');
      await send(who, { kind: 'OUT' });
      const again = await send(who, { ...sent, secondsAgo: 9.9, timeSure: false, phoneTime: '2026-12-24T03:28:03.120Z' });
      expect(again).toMatchObject({ punch, day: { state: 'DONE' } });
      expect(await prisma.hrPunch.count({ where: { employeeId: who.id } })).toBe(2);
    });

    it('with other content is refused for good, whatever differs', async () => {
      const who = await worker(await company());
      const sent = body();
      await send(who, sent);
      const others: Partial<PunchBodyDto>[] = [
        { kind: 'OUT' }, { phoneTime: '2026-12-24T08:58:03.121+05:30' }, { photo: false }, NO_LOCATION,
        ...([{ latitude: 13.08270001 }, { longitude: 80.27 }, { accuracy: 12 }, { ageSeconds: 4 }, { mock: true }].map((more) => ({ location: { ...AT_MAIN, ...more } }))),
      ];
      for (const more of others) expect(await refusal(send(who, { ...sent, ...more }))).toBe('409 KEY_USED');
      const without = body(NO_LOCATION);
      await send(who, without);
      expect(await refusal(send(who, { ...without, noLocation: 'OFF' }))).toBe('409 KEY_USED');
    });

    it('also when the location was not kept, or is deleted by now', async () => {
      const who = await worker(await company());
      const before = body();
      const { punch } = await send(who, before);
      await prisma.hrPunchPoint.delete({ where: { punchId: punch.id } });
      await prisma.hrPunch.update({ where: { id: punch.id }, data: { photo: 'NOT_KEPT' } });
      expect((await send(who, before)).punch.id).toBe(punch.id);
      await setRule(who, { way: 'HR_MARKS' });
      const sent = body({ kind: 'OUT' });
      const marked = await send(who, sent);
      expect((await send(who, sent)).punch).toEqual(marked.punch);
      expect(await refusal(send(who, { ...sent, ...NO_LOCATION }))).toBe('409 KEY_USED');
      expect(await refusal(send(who, { ...sent, photo: false }))).toBe('409 KEY_USED');
    });

    it('at the same moment is one check-in with one answer', async () => {
      const who = await worker(await company());
      const sent = body();
      const answers = await Promise.all(Array.from({ length: 8 }, (_, n) => send(who, { ...sent, secondsAgo: 5 + n })));
      expect(new Set(answers.map(({ punch }) => JSON.stringify(punch))).size).toBe(1);
      expect(await prisma.hrPunch.count({ where: { employeeId: who.id } })).toBe(1);
      expect(await prisma.hrPunchPoint.count({ where: { companyId: who.of.companyId } })).toBe(1);
      expect(answers[0].day.punches).toHaveLength(1);

      const key = randomUUID();
      const mixed = await Promise.all((['IN', 'OUT', 'IN', 'OUT'] as const).map((kind) => refusal(send(who, { key, kind }))));
      expect(mixed.sort()).toEqual(['409 KEY_USED', '409 KEY_USED', 'done', 'done']);
    });

    it('is still answered when it is older than 35 days, attendance is off, or the person has left', async () => {
      const who = await worker(await company());
      const sent = body();
      const { punch } = await send(who, sent);
      await edit(who, { exitDate: '2026-12-01', status: 'EXITED' });
      switchedOff.add(who.of.companyId);
      at(new Date(MORNING).getTime() + 40 * DAY);
      const again = await send(who, { ...sent, secondsAgo: 5 + 40 * 86_400 });
      expect(again).toMatchObject({ punch: { id: punch.id, time: punch.time }, day: { date: '2026-12-24', state: 'NO_ATTENDANCE' } });
    });
  });

  describe('what is not taken', () => {
    const DAYS_35 = 35 * 86_400;

    it('TOO_OLD: after 35 days, before everything that could last', async () => {
      const own = await company({ attendanceFrom: '2026-11-19' });
      const who = await worker(own);
      expect(await refusal(send(who, { secondsAgo: DAYS_35 + 0.001 }))).toBe('409 TOO_OLD');
      expect(await refusal(send(who, { kind: 'OUT', secondsAgo: DAYS_35 }))).toBe('done');
      switchedOff.add(own.companyId);
      expect(await refusal(send(who, { secondsAgo: DAYS_35 + 1 }))).toBe('409 TOO_OLD');
      await edit(who, { userId: null });
      expect(await refusal(send(who, { secondsAgo: DAYS_35 + 1 }))).toBe('409 TOO_OLD');
      expect(await refusal(send(who))).toBe('403 NOT_AN_EMPLOYEE');
    });

    it('ATTENDANCE_OFF: the switch, and it is taken when it is on again', async () => {
      const who = await worker(await company());
      switchedOff.add(who.of.companyId);
      const sent = body();
      expect(await refusal(send(who, sent))).toBe('403 ATTENDANCE_OFF');
      switchedOff.delete(who.of.companyId);
      expect(await refusal(send(who, sent))).toBe('done');
    });

    it('NOT_AN_EMPLOYEE: a login that is not linked now; what was sent before stays with the employee', async () => {
      const who = await worker(await company());
      const sent = body();
      await send(who, sent);
      await edit(who, { userId: null });
      expect(await refusal(send(who, sent))).toBe('403 NOT_AN_EMPLOYEE');
      expect(await prisma.hrPunch.count({ where: { employeeId: who.id } })).toBe(1);
      // Another login of the same person goes on from there.
      const userId = await account('New login', RoleName.STAFF, who.of.companyId);
      await edit(who, { userId });
      clock('24 18:00');
      expect((await send({ ...who, userId, device: await phone(userId, who.of) }, { kind: 'OUT' })).day).toMatchObject({ state: 'DONE', punches: [{ kind: 'IN' }, { kind: 'OUT' }] });
    });

    it('NOT_WORKING_THEN: before the first and after the last working day, by the day the check-in belongs to', async () => {
      const own = await company();
      const who = await worker(own, { joiningDate: '2026-12-23', exitDate: '2026-12-24' }, own.night);
      clock('22 21:55');
      expect(await refusal(send(who))).toBe('409 NOT_WORKING_THEN');
      clock('24 21:55');
      await send(who);
      // The morning after the last working day ends its night shift.
      clock('25 06:05');
      expect(await send(who, { kind: 'OUT' })).toMatchObject({ day: { date: '2026-12-24', state: 'DONE' } });
      clock('25 21:55');
      const tooLate = body();
      expect(await refusal(send(who, tooLate))).toBe('409 NOT_WORKING_THEN');
      // HR puts it right, and the phone tries again.
      await edit(who, { exitDate: '2026-12-31' });
      expect(await refusal(send(who, tooLate))).toBe('done');
    });

    it('after the last working day: the app has the check-out until 4 hours after the night shift, and no longer after a day shift', async () => {
      const own = await company();
      const [night, daytime] = [await worker(own, { exitDate: '2026-12-24' }, own.night), await worker(own, { exitDate: '2026-12-24' })];
      const onlyAttendance = { isEnabled: async (_: string, feature: string) => feature === 'hr-attendance' };
      const start = new HrAppService(prisma, { get: () => undefined } as never, { invitationsFor: async () => [] } as never, phones, onlyAttendance as never, { onStart: async () => null } as never, { isOnIn: async () => false } as never, { of: async () => null } as never);
      const shown = () => Promise.all([night, daytime].map(async (who) => (await as(own, () => start.start(...caller(who)))).parts.attendance));
      clock('24 21:55');
      await send(night);
      expect(await shown()).toEqual([true, true]);
      clock('25 00:01');
      expect(await shown()).toEqual([true, false]);
      expect((await as(own, () => attendance.now(...caller(night)))).days[0]).toMatchObject({ date: '2026-12-24', state: 'WORKING', checkOutUntil: '2026-12-25T04:30:00.000Z' });
      clock('25 10:00');
      expect(await shown()).toEqual([true, false]);
      clock('25 10:01');
      expect(await shown()).toEqual([false, false]);
    });

    it('ATTENDANCE_NOT_STARTED: before the first day of the shop, and in a shop without one', async () => {
      const own = await company({ attendanceFrom: '2026-12-25' });
      const who = await worker(own);
      expect(await refusal(send(who))).toBe('409 ATTENDANCE_NOT_STARTED');
      clock('25 08:58');
      expect(await refusal(send(who))).toBe('done');
      // What was tapped the day before is not taken on the first day either.
      expect(await refusal(send(who, { secondsAgo: 86_400 }))).toBe('409 ATTENDANCE_NOT_STARTED');
      await saveShop(own, own.main, { attendanceFrom: null });
      expect(await refusal(send(who))).toBe('409 ATTENDANCE_NOT_STARTED');
      await saveShop(own, own.main, {});
      expect(await refusal(send(who))).toBe('done');
    });

    it('TOO_MANY: 60 arrive on one day, also at the same moment; a repeat does not count and is answered', async () => {
      const who = await worker(await company());
      const other = await worker(who.of);
      const first = body();
      const { punch } = await send(who, first);
      const { point: _point, ...row } = await rowOf(punch.id);
      const copies = (count: number, receivedAt: Date) => prisma.hrPunch.createMany({ data: Array.from({ length: count }, () => ({ ...row, id: randomUUID(), key: randomUUID(), receivedAt })) });
      await copies(54, new Date('2026-12-23T18:30:00Z')); // 00:00 today in India
      await copies(30, new Date('2026-12-23T18:29:59.999Z'));
      const done = await Promise.all([...Array.from({ length: 12 }, () => refusal(send(who))), refusal(send(who, first))]);
      expect(done.slice(0, 12).sort()).toEqual([...Array<string>(7).fill('429 TOO_MANY'), ...Array<string>(5).fill('done')]);
      expect(done[12]).toBe('done');
      expect((await send(who, first)).punch.id).toBe(punch.id);
      // By the day of the arrival, not of the tap.
      expect(await refusal(send(who, { secondsAgo: 86_400 }))).toBe('429 TOO_MANY');
      expect(await refusal(send(other))).toBe('done');
      at('2026-12-24T18:30:00Z');
      expect(await refusal(send(who, { secondsAgo: 9 * 3600 }))).toBe('done');
    });

    it('from anything but the HR app on the phone of the sign-in', async () => {
      const who = await worker(await company());
      const user = { ...who.of.hr, id: who.userId, appDeviceId: who.device };
      const headers = { 'x-client': 'hr-app', 'x-device-id': who.device };
      const from = (more: object, by: RequestUser = user) => refusal(as(who.of, () => punches.receive(by, { ...headers, ...more }, body())));
      expect(await from({ 'x-client': 'mobile-app' })).toBe('400');
      expect(await from({ 'x-device-id': 'another-phone' })).toBe('400');
      expect(await from({ origin: 'https://example.com' })).toBe('400');
      expect(await from({}, { ...user, appDeviceId: undefined })).toBe('400');
      expect(await from({})).toBe('done');
    });
  });

  describe('a new phone', () => {
    it('is marked until this phone is approved, also after it was replaced and the login was taken off', async () => {
      const own = await company();
      const who = await worker(own);
      expect((await send(who)).punch.marks).toEqual([]);
      const second = { ...who, device: await phone(who.userId, own) };
      const third = { ...who, device: await phone(who.userId, own) };
      const [fromSecond, fromThird] = [body({ kind: 'OUT' }), body({ kind: 'OUT' })];
      const { punch } = await send(second, fromSecond);
      expect(punch).toMatchObject({ state: 'TO_CHECK', marks: ['NEW_PHONE'] });
      await send(third, fromThird);

      await approve(second);
      const marks = async () => (await send(third, fromThird)).day.punches.map((one) => [one.id === punch.id ? 'second' : one.kind === 'IN' ? 'first' : 'third', one.marks.join()]).sort();
      expect(await marks()).toEqual([['first', ''], ['second', ''], ['third', 'NEW_PHONE']]);
      expect((await send(second)).punch.marks).toEqual([]);
      // Now the second phone is signed out, and what came from it stays as it is.
      await approve(third);
      expect((await marks()).map(([, mark]) => mark)).toEqual(['', '', '', '']);
      await edit(who, { userId: null });
      await edit(who, { userId: who.userId });
      expect(await prisma.staffPhone.count({ where: { employeeId: who.id, forgottenAt: null } })).toBe(0);
      expect((await marks()).map(([, mark]) => mark)).toEqual(['', '', '', '']);
    });

    it('the mark goes too when the phone is approved by itself, as the first one after the login was given again', async () => {
      const who = await worker(await company());
      await send(who);
      const next = { ...who, device: await phone(who.userId, who.of) };
      const sent = body({ kind: 'OUT' });
      expect((await send(next, sent)).punch.marks).toEqual(['NEW_PHONE']);
      await edit(who, { userId: null });
      await edit(who, { userId: who.userId });
      expect((await send(next, sent)).punch).toMatchObject({ state: 'COUNTED', marks: [] });
    });

    it('approved at the same moment: the mark never stays', async () => {
      const own = await company();
      for (let round = 0; round < 4; round++) {
        const who = await worker(own);
        await send(who);
        const next = { ...who, device: await phone(who.userId, own) };
        const [before, during] = [body({ kind: 'OUT' }), body()];
        await send(next, before);
        await Promise.all([send(next, during), approve(next)]);
        expect((await send(next, during)).day.punches.flatMap(({ marks }) => marks)).toEqual([]);
      }
    });

    it('a phone that was signed out gets no answer, also for a check-in that is known', async () => {
      const own = await company();
      const who = await worker(own);
      const sent = body();
      await send(who, sent);
      await prisma.session.updateMany({ where: { deviceId: who.device }, data: { revokedAt: new Date() } });
      await as(own, async (hr) => phones.signOut(hr, who.id, (await phones.list(hr, who.id))[0].id));
      expect(await refusal(send(who, sent))).toBe('401 PHONE_SIGNED_OUT');
      expect(await refusal(send(who))).toBe('401 PHONE_SIGNED_OUT');
    });
  });

  describe('what HR decided', () => {
    it('the newest decision counts, and its reason shows when it was rejected', async () => {
      const own = await company({ outside: 'REFUSE' });
      const who = await worker(own);
      const sent = body({ location: north(300) });
      const { punch, day } = await send(who, sent);
      expect(punch.state).toBe('REFUSED');
      expect(day).toMatchObject({ state: 'STARTS_LATER', checkIn: null });
      const decide = (verdict: 'ACCEPTED' | 'REJECTED', decidedAt: string, reason: string | null = null) =>
        prisma.hrPunchDecision.create({ data: { companyId: own.companyId, punchId: punch.id, verdict, reason, decidedAt: new Date(decidedAt), decidedById: own.hr.id } });
      await decide('REJECTED', '2026-12-24T05:00:00Z', 'Not at the shop');
      expect((await send(who, sent)).punch).toMatchObject({ state: 'REJECTED', reason: 'Not at the shop' });
      await decide('ACCEPTED', '2026-12-24T06:00:00Z');
      expect(await send(who, sent)).toMatchObject({ punch: { state: 'ACCEPTED', reason: null }, day: { state: 'WORKING', checkIn: TAPPED } });
    });

    it('a forgotten check-out is closed with the end of the shift until HR confirms it', async () => {
      const own = await company();
      const who = await worker(own);
      const sent = body();
      await send(who, sent);
      clock('24 22:01');
      await prisma.hrPunch.updateMany({ where: { employeeId: who.id }, data: { photo: 'HERE' } });
      expect((await send(who, sent)).day).toMatchObject({ state: 'DONE', closedAt: '2026-12-24T12:30:00.000Z', checkOut: null, waitingForHr: true });
      await prisma.hrConfirmedEnd.create({ data: { companyId: own.companyId, employeeId: who.id, date: new Date('2026-12-24'), time: new Date('2026-12-24T12:30:00Z'), confirmedAt: new Date(), confirmedById: own.hr.id } });
      expect((await send(who, sent)).day).toMatchObject({ state: 'DONE', closedAt: '2026-12-24T12:30:00.000Z', waitingForHr: false });
    });
  });

  describe('the photo', () => {
    let jpeg: Buffer;
    beforeAll(async () => {
      jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#804020' } }).jpeg().withExif({ IFD0: { Make: 'SecretCamera' } }).withMetadata({ orientation: 6 }).toBuffer();
    });

    it('is drawn again and lies encrypted in the private store; a second one changes nothing', async () => {
      const who = await worker(await company());
      const sent = body();
      const { punch } = await send(who, sent);
      // Also while attendance is switched off: the check-in is there.
      switchedOff.add(who.of.companyId);
      expect(await sendPhoto(who, punch.id, jpeg)).toEqual({ photo: 'HERE' });
      const [row] = await prisma.hrPunchPhoto.findMany({ where: { punchId: punch.id } });
      expect(row).toMatchObject({ companyId: who.of.companyId, receivedAt: new Date(MORNING), kept: true, storageKey: `tenant-${who.of.companyId}/hr-punch-photos/${row.id}`, kekId: 'hc1' });
      const file = readFileSync(join(uploads, row.storageKey));
      expect(file.toString('latin1')).not.toMatch(/JFIF|Secret|Exif/);
      const photo = openPhoto(file, row);
      expect(photo).toHaveLength(row.sizeBytes);
      expect(await sharp(photo).metadata()).toMatchObject({ format: 'jpeg', width: 40, height: 60 });
      expect(photo.toString('latin1')).not.toContain('Secret');

      expect(await sendPhoto(who, punch.id, Buffer.from('another one'))).toEqual({ photo: 'HERE' });
      expect(filesOf(who.of)).toEqual([row.id]);
      expect(await prisma.hrPunchPhoto.findMany({ where: { punchId: punch.id } })).toEqual([row]);
      expect((await send(who, sent)).punch).toEqual({ ...punch, photo: 'HERE' });
      expect(JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: who.of.companyId, userId: who.userId } }))).not.toMatch(/photo/i);
    });

    it('of a refused check-in is kept too, and one that comes late takes the mark away', async () => {
      const who = await worker(await company({ outside: 'REFUSE' }));
      const sent = body({ location: north(300) });
      const { punch } = await send(who, sent);
      expect(punch.state).toBe('REFUSED');
      at(new Date(MORNING).getTime() + 2 * DAY);
      expect((await send(who, sent)).punch.marks).toEqual(['OUTSIDE', 'PHOTO_MISSING']);
      expect(await sendPhoto(who, punch.id, jpeg)).toEqual({ photo: 'HERE' });
      expect((await send(who, sent)).punch).toMatchObject({ marks: ['OUTSIDE'], photo: 'HERE' });
    });

    it('sent several times at once, to two servers, is one file with one answer', async () => {
      const who = await worker(await company());
      const { punch } = await send(who);
      const second = new PunchPhotosService(prisma, me, storage, NO_FACES);
      const answers = await Promise.all(Array.from({ length: 6 }, (_, n) => sendPhoto(who, punch.id, jpeg, n % 2 ? second : photos)));
      expect(answers).toEqual(Array(6).fill({ photo: 'HERE' }));
      const rows = await prisma.hrPunchPhoto.findMany({ where: { punchId: punch.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].kept).toBe(true);
      expect(filesOf(who.of)).toEqual([rows[0].id]);
    });

    it('a whole shop at once: every photo is kept', async () => {
      const own = await company();
      const shop: { who: Worker; id: string }[] = [];
      for (let n = 0; n < 30; n++) {
        const who = await worker(own);
        shop.push({ who, id: (await send(who)).punch.id });
      }
      const answers = await Promise.all(shop.map(({ who, id }) => refusal(sendPhoto(who, id, jpeg))));
      expect(answers).toEqual(Array(30).fill('done'));
      expect(filesOf(own)).toHaveLength(30);
      expect(await prisma.hrPunch.count({ where: { companyId: own.companyId, photo: 'HERE' } })).toBe(30);
    });

    it('NONE: HR marks the days, no photo was announced, or the 6 months are over', async () => {
      const who = await worker(await company());
      const silent = body({ photo: false });
      const { punch: without } = await send(who, silent);
      expect(await sendPhoto(who, without.id, jpeg)).toEqual({ photo: 'NONE' });
      // The check-in stays what it was, so the same tap still is the same.
      expect((await send(who, silent)).punch).toMatchObject({ id: without.id, photo: 'NONE', marks: ['PHOTO_MISSING'] });

      const { punch: waiting } = await send(who, { kind: 'OUT' });
      at('2027-06-24T03:28:08.001Z');
      expect(await sendPhoto(who, waiting.id, jpeg)).toEqual({ photo: 'NONE' });
      expect(await rowOf(waiting.id)).toMatchObject({ photo: 'WAITING' });
      at('2027-06-24T03:28:08.000Z');
      expect(await sendPhoto(who, waiting.id, jpeg)).toEqual({ photo: 'HERE' });

      at(MORNING);
      const other = await worker(who.of);
      await setRule(other, { way: 'HR_MARKS' });
      expect(await sendPhoto(other, (await send(other)).punch.id, jpeg)).toEqual({ photo: 'NONE' });
      expect(filesOf(who.of)).toHaveLength(1);
    });

    it('NONE: HR marks the day by now, though the check-in still announced a photo', async () => {
      const [young, other] = [await worker(await company()), await worker(await company())];
      const [{ punch }, { punch: marked }] = [await send(young), await send(other)];
      await edit(young, { dateOfBirth: '2009-05-01' });
      expect(await sendPhoto(young, punch.id, jpeg)).toEqual({ photo: 'NONE' });
      expect(await rowOf(punch.id)).toMatchObject({ photo: 'NOT_KEPT' });
      expect(filesOf(young.of)).toEqual([]);
      // By the day of the tap: from tomorrow on is another day.
      await setRule(other, { way: 'HR_MARKS', from: '2026-12-25' });
      clock('25 08:58');
      expect(await sendPhoto(other, marked.id, jpeg)).toEqual({ photo: 'HERE' });
    });

    it('PUNCH_NOT_FOUND: a check-in of somebody else, of another company, or no id; NOT_AN_EMPLOYEE comes before it', async () => {
      const [a, b] = [await company(), await company()];
      const [who, colleague, stranger] = [await worker(a), await worker(a), await worker(b)];
      const { punch } = await send(who);
      for (const other of [colleague, stranger]) expect(await refusal(sendPhoto(other, punch.id, jpeg))).toBe('404 PUNCH_NOT_FOUND');
      for (const id of [randomUUID(), '12', "' OR 1=1", '']) expect(await refusal(sendPhoto(who, id, jpeg))).toBe('404 PUNCH_NOT_FOUND');
      await edit(who, { userId: null });
      for (const id of [punch.id, randomUUID(), '12']) expect(await refusal(sendPhoto(who, id, jpeg))).toBe('403 NOT_AN_EMPLOYEE');
      await edit(who, { userId: who.userId });
      expect(await refusal(sendPhoto({ ...who, device: 'another-phone' }, punch.id, jpeg))).toBe('401 PHONE_SIGNED_OUT');
      expect(filesOf(a)).toEqual([]);
      expect(await refusal(sendPhoto(who, punch.id, jpeg))).toBe('done');
    });

    it('BAD_PHOTO: no file, or one that is no JPEG; a good one is taken afterwards', async () => {
      const who = await worker(await company());
      const { punch } = await send(who);
      for (const bad of [undefined, Buffer.alloc(0), Buffer.from('text'), jpeg.subarray(0, 200)]) expect(await refusal(sendPhoto(who, punch.id, bad))).toBe('400 BAD_PHOTO');
      expect(await prisma.hrPunchPhoto.count({ where: { punchId: punch.id } })).toBe(0);
      expect(await refusal(sendPhoto(who, punch.id, jpeg))).toBe('done');
    });

    it('a fault of the server is never an answer after which the phone deletes the photo', async () => {
      const who = await worker(await company());
      const { punch } = await send(who);
      const failing = (error: Error) => new PunchPhotosService(prisma, me, { writeBuffer: async () => { throw error; } } as unknown as StorageService, NO_FACES);
      expect(await refusal(sendPhoto(who, punch.id, jpeg, failing(new Error('disk full'))))).toBe('503 PHOTO_NOT_STORED');
      // Such as no space left for the company: also only the store.
      expect(await refusal(sendPhoto(who, punch.id, jpeg, failing(new ConflictException('busy'))))).toBe('503 PHOTO_NOT_STORED');
      const noDatabase = { hrPunch: { findFirst: async () => { throw new Error('connection lost'); } } } as unknown as PrismaService;
      expect(await refusal(sendPhoto(who, punch.id, jpeg, new PunchPhotosService(noDatabase, me, storage, NO_FACES)))).toBe('503 PHOTO_NOT_STORED');
      delete process.env.SECRET_VAULT_KEYS;
      expect(await refusal(sendPhoto(who, punch.id, jpeg))).toBe('503 PHOTO_NOT_STORED');
      process.env.SECRET_VAULT_KEYS = vaultKey(1);
      expect(await rowOf(punch.id)).toMatchObject({ photo: 'WAITING' });
      expect(await sendPhoto(who, punch.id, jpeg)).toEqual({ photo: 'HERE' });
      expect(await prisma.hrPunchPhoto.count({ where: { punchId: punch.id, kept: true } })).toBe(1);
    });

    it('follows a change of the vault key without being written again', async () => {
      const who = await worker(await company());
      await sendPhoto(who, (await send(who)).punch.id, jpeg);
      const rowNow = () => prisma.hrPunchPhoto.findFirstOrThrow({ where: { companyId: who.of.companyId } });
      const before = await rowNow();
      const file = readFileSync(join(uploads, before.storageKey));
      process.env.SECRET_VAULT_KEYS = `${vaultKey(1)},${vaultKey(2)}`;
      process.env.SECRET_VAULT_ACTIVE_KEY = 'hc2';
      expect((await secretsByKey(prisma)).hc1).toBeGreaterThan(0);
      expect(await rewrapStaleSecrets(prisma, keyringFromEnv(), who.of.companyId)).toEqual({ rewrapped: 1, changedMeanwhile: 0, failed: [] });
      process.env.SECRET_VAULT_KEYS = vaultKey(2);
      expect(readFileSync(join(uploads, before.storageKey))).toEqual(file);
      expect(openPhoto(file, await rowNow())).toHaveLength(before.sizeBytes);
      expect(() => openPhoto(file, before)).toThrow();
      expect(await prisma.auditLog.findMany({ where: { companyId: who.of.companyId, action: 'SECRET_REWRAPPED' } })).toMatchObject([{ entityType: 'HrPunchPhoto', newValues: { photos: 1, fromKey: 'hc1', toKey: 'hc2' } }]);
    });

    describe('is deleted with the map point', () => {
      const OLD = new Date('2026-06-24T03:28:07.999Z');
      const run = (by = cleanup) => TenantContext.exit(() => new PunchCleanupProcessor(by).process());
      /** As if the check-in had arrived at another time. */
      async function arrived(id: string, receivedAt: Date) {
        await prisma.hrPunch.update({ where: { id }, data: { receivedAt } });
        await prisma.hrPunchPoint.updateMany({ where: { punchId: id }, data: { receivedAt } });
        await prisma.hrPunchPhoto.updateMany({ where: { punchId: id }, data: { receivedAt } });
      }
      async function withPhoto(who: Worker, receivedAt?: Date, more: Partial<PunchBodyDto> = {}) {
        const { id } = (await send(who, more)).punch;
        await sendPhoto(who, id, jpeg);
        if (receivedAt) await arrived(id, receivedAt);
        return id;
      }

      it('6 months after the check-in arrived, not a moment earlier; the check-in and its place stay', async () => {
        const [a, b] = [await worker(await company()), await worker(await company())];
        const sent = body();
        const old = [await withPhoto(a, OLD, sent), await withPhoto(b, OLD)];
        const young = [await withPhoto(a, new Date('2026-06-24T03:28:08.000Z')), await withPhoto(b)];
        const { punch: neverCame } = await send(a);
        await arrived(neverCame.id, OLD);
        const { punch: waiting } = await send(b);

        expect((await run()).failed).toBe(0);
        for (const id of old) expect(await rowOf(id)).toMatchObject({ point: null, photo: 'NOT_KEPT', place: 'AT_SHOP', distance: 0 });
        for (const id of young) expect(await rowOf(id)).toMatchObject({ point: { punchId: id }, photo: 'HERE' });
        for (const who of [a, b]) expect(filesOf(who.of)).toEqual((await prisma.hrPunchPhoto.findMany({ where: { companyId: who.of.companyId } })).map(({ id }) => id));
        expect(filesOf(a.of)).toHaveLength(1);
        // One that never came is still missing, or old days would change.
        expect(await rowOf(neverCame.id)).toMatchObject({ point: null, photo: 'WAITING' });
        expect(await rowOf(waiting.id)).toMatchObject({ point: { punchId: waiting.id }, photo: 'WAITING' });
        // The same tap again, and its photo again.
        expect((await send(a, sent)).punch).toMatchObject({ id: old[0], photo: 'NONE', marks: [] });
        expect(await sendPhoto(a, old[0], jpeg)).toEqual({ photo: 'NONE' });
        // The space of the company is free again.
        expect(await prisma.tenantStorageObject.count({ where: { companyId: a.of.companyId, status: 'DELETED' } })).toBe(1);
      });

      it('by two servers at once, and once more, without harm', async () => {
        const who = await worker(await company());
        const ids = [await withPhoto(who, OLD), await withPhoto(who, OLD), await withPhoto(who, OLD)];
        const runs = await Promise.all([run(), run()]);
        await run();
        for (const id of ids) expect(await rowOf(id)).toMatchObject({ point: null, photo: 'NOT_KEPT' });
        expect(filesOf(who.of)).toEqual([]);
        expect(runs.map(({ points }) => points).reduce((a, b) => a + b)).toBeGreaterThanOrEqual(3);
      });

      it('goes on after a failure; a photo whose file is still there does not count as gone and is tried again', async () => {
        const [a, b] = [await worker(await company()), await worker(await company())];
        const ids = [await withPhoto(a, OLD), await withPhoto(a, OLD), await withPhoto(b, OLD)];
        const stuck = await prisma.hrPunchPhoto.findFirstOrThrow({ where: { punchId: ids[0] } });
        const broken = { deleteObject: (key: string) => (key === stuck.storageKey ? Promise.reject(new Error('no access')) : storage.deleteObject(key)) } as unknown as StorageService;
        // And the map points of the first company cannot be deleted at all.
        const noPoints = new Proxy(prisma, { get: (target, name) => (name === 'hrPunchPoint'
          ? { groupBy: (args: never) => target.hrPunchPoint.groupBy(args), findMany: (args: never) => target.hrPunchPoint.findMany(args), deleteMany: (args: { where: { companyId: string } }) => (args.where.companyId === a.of.companyId ? Promise.reject(new Error('locked')) : target.hrPunchPoint.deleteMany(args)) }
          : Reflect.get(target, name)) });
        expect((await run(new PunchCleanupService(noPoints, new PunchPhotosService(prisma, me, broken, NO_FACES)))).failed).toBe(2);
        expect(await rowOf(ids[0])).toMatchObject({ photo: 'HERE', point: { punchId: ids[0] } });
        expect(filesOf(a.of)).toEqual([stuck.id]);
        expect((await rowOf(ids[1])).photo).toBe('NOT_KEPT');
        expect(await rowOf(ids[2])).toMatchObject({ photo: 'NOT_KEPT', point: null });
        await run();
        expect(await rowOf(ids[0])).toMatchObject({ photo: 'NOT_KEPT', point: null });
        expect(filesOf(a.of)).toEqual([]);
      });

      it('the file of an upload that broke off goes after a day, also when the store does not know how the writing ended', async () => {
        const who = await worker(await company());
        const { punch } = await send(who);
        const unfinished = async (file: 'written' | 'lost') => {
          const breaksOff = { writeBuffer: async (key: string, data: Buffer, options: object) => { if (file === 'written') await storage.writeBuffer(key, data, options); throw new Error('server stopped'); } } as unknown as StorageService;
          await refusal(sendPhoto(who, punch.id, jpeg, new PunchPhotosService(prisma, me, breaksOff, NO_FACES)));
        };
        await unfinished('written');
        await unfinished('lost');
        const lost = (await prisma.hrPunchPhoto.findMany({ where: { punchId: punch.id } })).find(({ id }) => !filesOf(who.of).includes(id))!;
        await prisma.tenantStorageObject.create({ data: { companyId: who.of.companyId, keyHash: 'x', storageKind: 'assets', objectKey: lost.storageKey, allocatedBytes: 1, expectedBytes: 1, checksum: 'x', operationId: randomUUID(), status: 'WRITING' } });
        const uncertain = { exists: (key: string) => storage.exists(key), deleteObject: (key: string) => (key === lost.storageKey ? Promise.reject(new ConflictException('Uncertain')) : storage.deleteObject(key)) } as unknown as StorageService;
        const daily = new PunchCleanupService(prisma, new PunchPhotosService(prisma, me, uncertain, NO_FACES));

        at(new Date(MORNING).getTime() + DAY);
        await run(daily);
        expect(filesOf(who.of)).toHaveLength(1);
        at(new Date(MORNING).getTime() + DAY + 1);
        await run(daily);
        expect(filesOf(who.of)).toEqual([]);
        expect(await prisma.hrPunchPhoto.count({ where: { punchId: punch.id } })).toBe(0);
        expect(await sendPhoto(who, punch.id, jpeg)).toEqual({ photo: 'HERE' });
      });

      it('in portions, however many there are', async () => {
        const who = await worker(await company());
        const { punch } = await send(who);
        const { point, ...row } = await rowOf(punch.id);
        const ids = Array.from({ length: 1005 }, () => randomUUID());
        await prisma.hrPunch.createMany({ data: ids.map((id) => ({ ...row, id, key: randomUUID(), receivedAt: OLD, photo: 'HERE' as const })) });
        await prisma.hrPunchPoint.createMany({ data: ids.map((punchId) => ({ ...point!, punchId, receivedAt: OLD })) });
        await prisma.hrPunchPhoto.createMany({ data: ids.slice(0, 205).map((punchId) => ({ id: randomUUID(), punchId, companyId: who.of.companyId, receivedAt: OLD, createdAt: OLD, kept: true, storageKey: `tenant-${who.of.companyId}/hr-punch-photos/${randomUUID()}`, sizeBytes: 1, kekId: 'k', wrappedKey: 'x', ciphertext: 'x' })) });
        await run();
        expect(await prisma.hrPunchPoint.count({ where: { companyId: who.of.companyId } })).toBe(1);
        expect(await prisma.hrPunchPhoto.count({ where: { companyId: who.of.companyId } })).toBe(0);
        expect(await prisma.hrPunch.count({ where: { companyId: who.of.companyId, photo: 'NOT_KEPT' } })).toBe(205);
      });
    });
  });

  describe('what the app asks', () => {
    const now = (who: Worker, by = attendance) => as(who.of, () => by.now(...caller(who)));
    const days = (who: Worker, from: string, to: string, by = attendance) => as(who.of, () => by.days(...caller(who), { from, to }));
    const datesOf = (list: { date: string }[]) => [list[0]?.date, list.at(-1)?.date, list.length];

    it('today: how and where, and the days from yesterday to 7 days ahead', async () => {
      const own = await company();
      const who = await worker(own);
      const { punch } = await send(who);
      const answer = await now(who);
      expect(answer).toMatchObject({ serverTime: MORNING, way: 'PHONE', canCheckInOutside: false, correctionDays: 7, shops: [{ id: own.main, name: 'Main', ...MAIN, radius: 100 }] });
      expect(Object.keys(answer).sort()).toEqual(['canCheckInOutside', 'correctionDays', 'days', 'serverTime', 'shops', 'way']);
      expect(Object.keys(answer.shops[0]).sort()).toEqual(['id', 'latitude', 'longitude', 'name', 'radius']);
      expect(answer.days.map(({ date, state }) => `${date.slice(5)} ${state}`)).toEqual(['12-23 NOT_IN', '12-24 WORKING', '12-25 COMING', '12-26 COMING', '12-27 COMING', '12-28 COMING', '12-29 COMING', '12-30 COMING', '12-31 COMING']);
      expect(answer.days[1].punches).toEqual([punch]);

      await saveShop(own, own.second, { latitude: null, longitude: null });
      await setRule(who, { shopIds: [own.second], outside: true });
      expect(await now(who)).toMatchObject({ way: 'PHONE', canCheckInOutside: true, shops: [{ id: own.main }, { id: own.second, name: 'Second', latitude: null, longitude: null, radius: 100 }] });
      // The rule of today, not a coming one, by the clock of the company.
      await setRule(who, { way: 'HR_MARKS', from: '2026-12-25' });
      expect((await now(who)).way).toBe('PHONE');
      at('2026-12-24T18:31:00Z');
      expect(await now(who)).toMatchObject({ way: 'HR_MARKS', days: [{ date: '2026-12-24' }, { date: '2026-12-25' }, {}, {}, {}, {}, {}, {}, { date: '2027-01-01' }] });
    });

    it('under 18 it is HR_MARKS whatever the rule says; without a shop there is no place', async () => {
      const who = await worker(await company(), { dateOfBirth: '2010-01-01', shopId: null });
      expect(await now(who)).toMatchObject({ way: 'HR_MARKS', shops: [] });
    });

    it('a period: at most 62 days, from the joining day on, up to 7 days ahead', async () => {
      const who = await worker(await company(), { joiningDate: '2026-11-10' });
      expect(datesOf(await days(who, '2026-11-01', '2026-12-31'))).toEqual(['2026-11-10', '2026-12-31', 52]);
      expect(datesOf(await days(who, '2026-12-01', '2027-01-31'))).toEqual(['2026-12-01', '2026-12-31', 31]);
      expect(datesOf(await days(who, '2026-12-24', '2026-12-24'))).toEqual(['2026-12-24', '2026-12-24', 1]);
      for (const [from, to] of [['2026-10-01', '2026-11-09'], ['2027-01-01', '2027-01-31']]) expect(await days(who, from, to)).toEqual([]);
      expect(await refusal(days(who, '2026-10-31', '2026-12-31'))).toBe('done');
      expect(await refusal(days(who, '2026-10-30', '2026-12-31'))).toBe('400 to');
      expect(await refusal(days(who, '2026-12-02', '2026-12-01'))).toBe('400 to');
      // Somebody who starts in two days, and somebody who left yesterday.
      await edit(who, { joiningDate: '2026-12-26' });
      expect(datesOf((await now(who)).days)).toEqual(['2026-12-26', '2026-12-31', 6]);
      await edit(who, { joiningDate: '2026-11-10', exitDate: '2026-12-23', status: 'EXITED' });
      expect((await now(who)).days.map(({ state }) => state)).toEqual(['NOT_IN', ...Array<string>(8).fill('NO_ATTENDANCE')]);
    });

    it('a day asked for alone has the check-out of the next morning', async () => {
      const own = await company();
      const who = await worker(own, {}, own.night);
      clock('24 21:55');
      await send(who);
      clock('25 06:05');
      await send(who, { kind: 'OUT' });
      expect(await days(who, '2026-12-24', '2026-12-24')).toMatchObject([{ state: 'DONE', punches: [{ kind: 'IN' }, { kind: 'OUT' }] }]);
      expect(await days(who, '2026-12-25', '2026-12-25')).toMatchObject([{ punches: [] }]);
    });

    it('shows marks, the distance of a refusal and the words of HR; never the map point, the photo or somebody else', async () => {
      const own = await company({ outside: 'REFUSE' });
      const [who, colleague] = [await worker(own), await worker(own)];
      const place = { ...north(300), latitude: 13.08543210987 };
      const { punch } = await send(who, { location: place });
      const other = (await send(colleague, { location: { ...AT_MAIN, latitude: 13.08271234567 } })).punch;
      await prisma.hrPunchDecision.create({ data: { companyId: own.companyId, punchId: punch.id, verdict: 'REJECTED', reason: 'Not at the shop', decidedAt: new Date() } });
      for (const list of [(await now(who)).days, await days(who, '2026-12-20', '2026-12-26')]) {
        expect(list.flatMap((day) => day.punches)).toEqual([{ ...punch, state: 'REJECTED', reason: 'Not at the shop', distance: expect.any(Number) }]);
        expect(JSON.stringify(list)).not.toMatch(/13\.08|latitude|storage|deviceId/);
      }
      expect((await days(colleague, '2026-12-24', '2026-12-24'))[0].punches).toEqual([{ ...other, distance: null }]);
    });

    it('asks the database as often for 62 days as for one', async () => {
      const own = await company();
      const who = await worker(own);
      const asked = async (from: string) => {
        let calls = 0;
        const counting = new Proxy(prisma, { get: (target, name) => {
          const value = Reflect.get(target, name) as unknown;
          return value && typeof value === 'object' && 'findMany' in value
            ? new Proxy(value, { get: (model, call) => { calls += 1; return Reflect.get(model, call) as unknown; } })
            : value;
        } });
        const list = await days(who, from, '2026-12-31', new MyAttendanceService(counting, flags, new MeService(counting, phones)));
        return { days: list.length, calls };
      };
      const one = await asked('2026-12-31');
      await roster.changeDays(own.hr, { employeeIds: [who.id], from: '2026-12-01', to: '2026-12-20', change: 'SHIFT', shiftId: own.night, reason: 'Many days' });
      for (let n = 0; n < 5; n++) await send(who, { kind: n % 2 ? 'OUT' : 'IN', secondsAgo: n * 86_400 });
      const many = await asked('2026-10-31');
      expect([one.days, many.days]).toEqual([1, 62]);
      expect(many.calls).toBe(one.calls);
      expect(one.calls).toBeLessThan(20);
    });

    it('nothing while the switch is off, for a login that is not linked, or from anything but the own phone', async () => {
      const who = await worker(await company());
      const both = async (by: Worker) => [await refusal(now(by)), await refusal(days(by, '2026-12-24', '2026-12-24'))];
      expect(await both({ ...who, device: 'another-phone' })).toEqual(['401 PHONE_SIGNED_OUT', '401 PHONE_SIGNED_OUT']);
      switchedOff.add(who.of.companyId);
      expect(await both(who)).toEqual(['403 ATTENDANCE_OFF', '403 ATTENDANCE_OFF']);
      await edit(who, { userId: null });
      expect(await both(who)).toEqual(['403 NOT_AN_EMPLOYEE', '403 NOT_AN_EMPLOYEE']);
    });
  });

  it('map point, photo and decisions go with the check-in; the check-in stays without the map point', async () => {
    const who = await worker(await company());
    const { punch } = await send(who);
    await prisma.hrPunchPoint.deleteMany({ where: { companyId: who.of.companyId, receivedAt: { lte: new Date() } } });
    expect(await rowOf(punch.id)).toMatchObject({ point: null, place: 'AT_SHOP', shopId: who.of.main });
    await expect(prisma.hrPunch.create({ data: { ...((({ point: _point, ...row }) => row)(await rowOf(punch.id))), id: randomUUID() } })).rejects.toThrow(Prisma.PrismaClientKnownRequestError);
  });
});
