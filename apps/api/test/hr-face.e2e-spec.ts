import { randomUUID } from 'crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import sharp from 'sharp';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { LocalStorageProvider } from '../src/common/storage/local-storage.provider';
import { StorageProviderFactory } from '../src/common/storage/storage-provider.factory';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { AttendanceService } from '../src/modules/attendance/attendance.service';
import { MeService } from '../src/modules/attendance/me.service';
import { OpenPunchService } from '../src/modules/attendance/open-punch.service';
import { PunchesService } from '../src/modules/attendance/punches.service';
import { PunchPhotosService } from '../src/modules/attendance/punch-photos.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { FaceMemory } from '../src/modules/hr-face/face-memory.service';
import { FacePictures } from '../src/modules/hr-face/face-pictures.service';
import { FaceStates } from '../src/modules/hr-face/face-state.service';
import { FaceUpkeep } from '../src/modules/hr-face/face-upkeep.service';
import { FakeFaceGateway, FakeRedis } from '../src/modules/hr-face/face.testing';
import { HrFacesService } from '../src/modules/hr-face/hr-faces.service';
import { MyFaceService } from '../src/modules/hr-face/my-face.service';
import { PunchFaces } from '../src/modules/hr-face/punch-faces.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const RIGHTS = ['employee:read', 'employee:write', 'attendance:private'];
/** 08:58 in India on Thursday, 24 December 2026. */
const MORNING = '2026-12-24T03:28:08.000Z';

/** The face check on a real database, with somebody in the place of Amazon and of Redis. */
(process.env.DATABASE_URL ? describe : describe.skip)('The face check (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const uploads = mkdtempSync(join(tmpdir(), 'hr-faces-'));
  const savedKeys = { SECRET_VAULT_KEYS: process.env.SECRET_VAULT_KEYS, SECRET_VAULT_ACTIVE_KEY: process.env.SECRET_VAULT_ACTIVE_KEY };
  const companies: string[] = [];
  const users: string[] = [];
  const switchedOff = new Set<string>();
  let prisma: PrismaService;
  let roles: Record<string, string>;
  let amazon: FakeFaceGateway;
  let mine: MyFaceService;
  let hrFaces: HrFacesService;
  let states: FaceStates;
  let pictures: FacePictures;
  let attendance: AttendanceService;
  let punchFaces: PunchFaces;
  let photos: PunchPhotosService;
  let punches: PunchesService;
  let opener: OpenPunchService;
  let changes: AttendanceChangesService;
  let upkeep: FaceUpkeep;
  let jpeg: Buffer;
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; shopId: string; owner: RequestUser };
  type Worker = { of: Company; id: string; userId: string; device: string };

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hf-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }

  async function company(rule: 'MARK' | 'HOLD' | null = 'HOLD', from = '2026-12-01'): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HF${tag}${n}`, companyName: `Faces ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date('2030-01-01') } });
    companies.push(companyId);
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `HF-${tag}-${n}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hf-${tag.toLowerCase()}-${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { companyId, shopId, attendanceFrom: new Date('2026-12-01') } });
    const id = await account(`Owner ${n}`, RoleName.OWNER, companyId);
    if (rule) await prisma.hrCompanyRule.create({ data: { companyId, key: 'FACE_CHECK', value: rule, validFrom: new Date(from), reason: 'x', setById: id } });
    return { companyId, shopId, owner: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shopId], permissions: RIGHTS } as RequestUser };
  }

  async function worker(of: Company, more: object = {}): Promise<Worker> {
    const userId = await account('Asha', RoleName.STAFF, of.companyId);
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, name: 'Asha', employeeCode: `E${++seq}`, shopId: of.shopId, userId, joiningDate: new Date('2026-01-01'), homeShops: { create: { companyId: of.companyId, shopId: of.shopId } }, ...more } as never });
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, userId, device };
  }

  const as = <T>({ companyId }: Company, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const caller = ({ of, userId, device }: Worker) => [{ ...of.owner, id: userId, role: RoleName.STAFF, permissions: [] as string[], appDeviceId: device } as RequestUser, { 'x-client': 'hr-app', 'x-device-id': device }] as const;
  /** A little later: the clock stands still, and of two steps at one instant either can count as the latest. */
  const later = () => jest.setSystemTime(Date.now() + 1000);
  const say = (who: Worker, agreed: boolean, notice = '1') => (later(), as(who.of, () => mine.consent(...caller(who), { agreed, notice })));
  const stateOf = (who: Worker) => as(who.of, async () => (await states.of({ companyId: who.of.companyId, employeeId: who.id, timeZone: 'Asia/Kolkata' }))?.state ?? null);
  async function register(who: Worker) {
    await say(who, true);
    const { sessionId } = await as(who.of, () => mine.session(...caller(who)));
    later();
    return as(who.of, () => mine.result(...caller(who), sessionId));
  }
  /** A little later, so that one step comes after the other. */
  const later = (milliseconds = 1000) => jest.setSystemTime(Date.now() + milliseconds);
  /** HR asks for a new picture. */
  async function askAgain(who: Worker) {
    later();
    const { id } = await pictureOf(who);
    await as(who.of, () => hrFaces.askAgain(who.of.owner, who.id, id, 'Too dark'));
    later();
  }
  const actionsOf = async ({ id }: Worker) => (await prisma.hrHistory.findMany({ where: { employeeId: id, action: { not: 'PHONE_NEW' } }, orderBy: { createdAt: 'asc' } })).map(({ action }) => action);
  /** A check-in as the app sends it, a moment ago. */
  async function arrive(who: Worker, photo = true, { secondsAgo = 5, timeSure = true, phoneTime = '2026-12-24T08:58:03.120+05:30' } = {}) {
    const { punch } = await as(who.of, () => punches.receive(...caller(who), { key: randomUUID(), kind: 'IN', secondsAgo, timeSure, phoneTime, location: null, noLocation: 'DENIED', photo }));
    return { id: punch.id, state: punch.state, face: punch.marks.filter((mark) => mark.startsWith('FACE')).join(' ') };
  }
  const pictureOf = ({ id }: Worker) => prisma.hrFace.findFirstOrThrow({ where: { employeeId: id, kept: true } });
  /** A check-in whose photo is announced. */
  async function tap({ of, id: employeeId, device }: Worker, time = new Date(MORNING)): Promise<string> {
    const { id } = await prisma.hrPunch.create({ data: { companyId: of.companyId, employeeId, key: randomUUID(), kind: 'IN', secondsAgo: 5, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', deviceId: device, time, receivedAt: time, refused: false, marks: [], place: 'UNKNOWN', photo: 'WAITING' } });
    return id;
  }
  const sendPhoto = (who: Worker, punchId: string) => as(who.of, () => photos.receive(...caller(who), punchId, jpeg));
  const verdict = async (id: string) => { const { marks, refused } = await prisma.hrPunch.findUniqueOrThrow({ where: { id } }); return [...marks, ...(refused ? ['refused'] : [])].join(' '); };
  const files = ({ companyId }: Company) => { const folder = join(uploads, `tenant-${companyId}`, 'hr-faces'); return existsSync(folder) ? readdirSync(folder) : []; };
  const asJob = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);
  const waits = (punchId: string) => prisma.hrFaceCheck.count({ where: { punchId } });
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code } = error.getResponse() as { code?: string };
    return [error.getStatus(), code].filter(Boolean).join(' ');
  });

  beforeAll(async () => {
    process.env.SECRET_VAULT_KEYS = `hf:${Buffer.alloc(32, 9).toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
    jpeg = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#804020' } }).jpeg().toBuffer();
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(MORNING), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (companyId: string, feature: string) => feature !== 'hr-office' && !switchedOff.has(companyId) } as unknown as FeatureFlagsService;
    const office = new HrOffice(flags);
    const config = { get: (key: string, otherwise?: string) => (key === 'UPLOAD_STORAGE_DIR' ? uploads : otherwise) } as unknown as ConfigService;
    const storage = new StorageService(new StorageProviderFactory(config, new LocalStorageProvider(config), {} as never, {} as never), new TenantStorageService(prisma, new TenantUsageService(prisma, config, audit), audit));
    const me = new MeService(prisma, new StaffPhonesService(prisma, audit));
    amazon = new FakeFaceGateway();
    const memory = new FaceMemory(new FakeRedis().asRedis);
    pictures = new FacePictures(prisma, storage, amazon, memory);
    states = new FaceStates(prisma, flags, pictures);
    punchFaces = new PunchFaces(prisma, storage, states, pictures);
    mine = new MyFaceService(prisma, me, states, pictures, amazon, memory);
    hrFaces = new HrFacesService(prisma, audit, office, states, pictures);
    punches = new PunchesService(prisma, flags, me, states);
    photos = new PunchPhotosService(prisma, me, storage, punchFaces);
    opener = new OpenPunchService(prisma, audit, office, storage, hrFaces);
    changes = new AttendanceChangesService(prisma, audit, office);
    attendance = new AttendanceService(prisma, audit, office);
    upkeep = new FaceUpkeep(prisma, states, pictures, punchFaces);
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
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('the database hides the rows of another company, and refuses new ones', async () => {
    const [a, b] = [await company(), await company()];
    const who = await worker(b);
    await register(who);
    const punchId = await tap(who);
    await prisma.hrFaceCheck.create({ data: { punchId, companyId: b.companyId, since: new Date() } });
    await prisma.hrFaceMiss.create({ data: { companyId: b.companyId, employeeId: who.id, day: new Date('2026-12-24') } });
    const count = (of: Company) => as(of, () => Promise.all([prisma.hrFaceStep.count(), prisma.hrFace.count(), prisma.hrFaceCheck.count(), prisma.hrFaceMiss.count()]));
    expect([await count(b), await count(a)]).toEqual([[1, 1, 1, 1], [0, 0, 0, 0]]);
    expect(await as(a, () => prisma.hrFace.updateMany({ where: { employeeId: who.id }, data: { kept: false } }))).toEqual({ count: 0 });
    const file = { registeredAt: new Date(), storageKey: 'x', sizeBytes: 1, kekId: 'k', wrappedKey: 'x', ciphertext: 'x' };
    for (const write of [
      () => prisma.hrFaceStep.create({ data: { companyId: b.companyId, employeeId: who.id, kind: 'AGREED', at: new Date() } }),
      () => prisma.hrFace.create({ data: { id: randomUUID(), companyId: b.companyId, employeeId: who.id, ...file } }),
      () => prisma.hrFaceCheck.create({ data: { punchId: randomUUID(), companyId: b.companyId, since: new Date() } }),
      () => prisma.hrFaceMiss.create({ data: { companyId: b.companyId, employeeId: who.id, day: new Date('2026-12-25') } }),
    ]) await expect(as(a, async () => await write())).rejects.toThrow(/row-level security/);
    // And through the pages: like somebody who does not exist.
    expect(await refusal(as(a, () => hrFaces.of(a.owner, who.id)))).toBe('404');
    expect(await refusal(as(a, () => hrFaces.openPicture(a.owner, who.id)))).toBe('404');
  });

  describe('the registration', () => {
    it('needs a yes, keeps one encrypted picture, and waits for HR', async () => {
      const who = await worker(await company());
      expect(await stateOf(who)).toBe('ASK');
      expect(await refusal(as(who.of, () => mine.session(...caller(who))))).toBe('409 FACE_CONSENT_NEEDED');
      expect(await register(who)).toEqual({ result: 'REGISTERED', face: { state: 'WAITS_FOR_HR', from: '2026-12-01', holds: true } });
      expect(files(who.of)).toEqual([(await pictureOf(who)).id]);
      expect(await actionsOf(who)).toEqual(['FACE_REGISTERED']);
      expect(await prisma.hrFaceStep.findMany({ where: { employeeId: who.id }, select: { kind: true, notice: true } })).toEqual([{ kind: 'AGREED', notice: '1' }]);
    });

    it('cannot be replaced by the person, confirmed or not, until HR asks for a new picture', async () => {
      const who = await worker(await company());
      await say(who, true);
      const session = () => as(who.of, () => mine.session(...caller(who)));
      const result = (id: string) => as(who.of, () => mine.result(...caller(who), id));
      const [first, second] = [await session(), await session()];
      await result(first.sessionId);
      const { id } = await pictureOf(who);
      // Also not with a session from before the registration, and not by two at once.
      expect(await refusal(result(second.sessionId))).toBe('409 FACE_ALREADY_REGISTERED');
      expect(await refusal(session())).toBe('409 FACE_ALREADY_REGISTERED');
      later();
      await as(who.of, () => hrFaces.confirm(who.of.owner, who.id, id));
      expect(await refusal(session())).toBe('409 FACE_ALREADY_REGISTERED');
      expect((await pictureOf(who)).id).toBe(id);

      await askAgain(who);
      // What was opened before HR asked is over, also one that has registered already.
      expect([await refusal(result(first.sessionId)), await refusal(result(second.sessionId))]).toEqual(['404 FACE_SESSION_NOT_FOUND', '404 FACE_SESSION_NOT_FOUND']);
      expect((await register(who)).result).toBe('REGISTERED');
      expect(files(who.of)).toEqual([(await pictureOf(who)).id]);
      expect(await actionsOf(who)).toEqual(['FACE_REGISTERED', 'FACE_CONFIRMED', 'FACE_ASKED_AGAIN', 'FACE_REGISTERED']);
    });

    it('of two sessions that end at the same moment one counts', async () => {
      const who = await worker(await company());
      await say(who, true);
      const row = await prisma.employee.findUniqueOrThrow({ where: { id: who.id } });
      const me = { companyId: who.of.companyId, employeeId: row.id, userId: who.userId, deviceId: who.device, timeZone: 'Asia/Kolkata' };
      const answers = await Promise.all([1, 2].map((n) => refusal(as(who.of, () => pictures.register(caller(who)[0], me, Buffer.from(`face ${n}`), { voidedBy: null })))));
      expect(answers.sort()).toEqual(['409 FACE_ALREADY_REGISTERED', 'done']);
      expect(files(who.of)).toHaveLength(1);
      expect(await actionsOf(who)).toEqual(['FACE_REGISTERED']);
    });

    it('is over with a no; after a new yes HR sees that there was a confirmed picture before', async () => {
      const who = await worker(await company());
      await say(who, true);
      const old = await as(who.of, () => mine.session(...caller(who)));
      await register(who);
      await as(who.of, async () => hrFaces.confirm(who.of.owner, who.id, (await pictureOf(who)).id));
      const seen = () => as(who.of, () => hrFaces.of(who.of.owner, who.id));
      expect((await seen()).confirmedBefore).toBeNull();
      later();
      await say(who, false);
      later();
      await say(who, true);
      expect(await refusal(as(who.of, () => mine.result(...caller(who), old.sessionId)))).toBe('404 FACE_SESSION_NOT_FOUND');
      later();
      expect((await register(who)).face?.state).toBe('WAITS_FOR_HR');
      expect(await seen()).toMatchObject({ picture: { confirmedAt: null }, confirmedBefore: expect.any(String) });
    });

    it('takes no picture that Amazon cannot compare with', async () => {
      const who = await worker(await company());
      amazon.isUsable = false;
      expect(await register(who)).toEqual({ result: 'NOT_FINISHED', face: { state: 'ASK', from: '2026-12-01', holds: true } });
      expect([await prisma.hrFace.count({ where: { employeeId: who.id } }), files(who.of)]).toEqual([0, []]);
    });

    it('believes only Amazon, and only about a session of this person', async () => {
      const of = await company();
      const [who, other] = [await worker(of), await worker(of)];
      await say(who, true);
      await say(other, true);
      const { sessionId } = await as(of, () => mine.session(...caller(who)));
      const result = (by: Worker) => as(of, () => mine.result(...caller(by), sessionId));
      expect(await refusal(result(other))).toBe('404 FACE_SESSION_NOT_FOUND');
      amazon.live = { state: 'NOT_LIVE' };
      expect((await result(who)).result).toBe('NOT_LIVE');
      amazon.isAway = true;
      expect(await refusal(result(who))).toBe('503 FACE_SERVICE_AWAY');
      expect(await stateOf(who)).toBe('ASK');
      amazon.isAway = false;
      amazon.live = { state: 'LIVE', image: Buffer.from('face') };
      expect((await result(who)).result).toBe('REGISTERED');
      const { id } = await pictureOf(who);
      // Asked again, as after an answer that was lost.
      expect((await result(who)).result).toBe('REGISTERED');
      expect((await pictureOf(who)).id).toBe(id);
    });

    it('says whether the company holds check-ins back today, or on its first day when that is still to come', async () => {
      const holds = async (of: Company) => { const who = await worker(of); return as(of, async () => (await states.of({ companyId: of.companyId, employeeId: who.id, timeZone: 'Asia/Kolkata' }))?.holds); };
      const marksFirst = await company('MARK');
      await prisma.hrCompanyRule.create({ data: { companyId: marksFirst.companyId, key: 'FACE_CHECK', value: 'HOLD', validFrom: new Date('2026-12-25'), reason: 'x', setById: marksFirst.owner.id } });
      expect([await holds(await company('HOLD')), await holds(marksFirst), await holds(await company('HOLD', '2027-01-01'))]).toEqual([true, false, true]);
      later(DAY);
      expect(await holds(marksFirst)).toBe(true);
    });

    it('is not asked of somebody under 18, of whoever HR marks, and without the switch or the setting', async () => {
      const of = await company();
      const young = await worker(of, { dateOfBirth: new Date('2010-01-01') });
      const marked = await worker(of);
      await prisma.hrPersonCheckInRule.create({ data: { companyId: of.companyId, employeeId: marked.id, validFrom: new Date('2026-12-01'), way: 'HR_MARKS', outside: false, reason: 'x' } });
      expect([await stateOf(young), await stateOf(marked), await stateOf(await worker(await company(null)))]).toEqual([null, null, null]);
      expect(await refusal(say(young, true))).toBe('403 FACE_OFF');
      const off = await worker(await company());
      switchedOff.add(off.of.companyId);
      expect(await stateOf(off)).toBeNull();
      expect(await refusal(as(off.of, () => hrFaces.toConfirm(off.of.owner)))).toBe('403 NOT_SWITCHED_ON');
    });
  });

  describe('a no', () => {
    const rules = ({ id }: Worker) => prisma.hrPersonCheckInRule.findMany({ where: { employeeId: id }, select: { way: true, validFrom: true, outside: true }, orderBy: { validFrom: 'asc' } });

    it('deletes the picture and lets HR mark the days; a later yes brings the way before back', async () => {
      const who = await worker(await company());
      await prisma.hrPersonCheckInRule.create({ data: { companyId: who.of.companyId, employeeId: who.id, validFrom: new Date('2026-12-01'), way: 'PHONE', outside: true, reason: 'x' } });
      await register(who);
      later();
      expect(await say(who, false)).toEqual({ state: 'REFUSED', from: '2026-12-01', holds: true });
      expect(files(who.of)).toEqual([]);
      expect(await prisma.hrFace.count({ where: { employeeId: who.id } })).toBe(0);
      expect((await rules(who)).map(({ way, validFrom }) => [way, validFrom.toISOString().slice(0, 10)])).toEqual([['PHONE', '2026-12-01'], ['HR_MARKS', '2026-12-24']]);
      // Three days later they change their mind.
      jest.setSystemTime(new Date(MORNING).getTime() + 3 * DAY);
      expect(await say(who, true)).toEqual({ state: 'ASK', from: '2026-12-01', holds: true });
      expect((await rules(who)).at(-1)).toEqual({ way: 'PHONE', outside: true, validFrom: new Date('2026-12-27') });
      expect((await prisma.hrFaceStep.findMany({ where: { employeeId: who.id }, orderBy: { at: 'asc' } })).map(({ kind }) => kind)).toEqual(['AGREED', 'REFUSED', 'AGREED']);
      const lines = await prisma.hrHistory.findMany({ where: { employeeId: who.id, action: { not: 'PHONE_NEW' } }, orderBy: { createdAt: 'asc' } });
      expect(lines.map(({ action }) => action)).toEqual(['FACE_REGISTERED', 'CHECK_IN_RULE_SET', 'CHECK_IN_RULE_SET']);
    });

    it('begins on the next day when somebody has checked in already, and is taken back the same day', async () => {
      const who = await worker(await company());
      await tap(who);
      await say(who, false);
      expect((await rules(who)).map(({ validFrom }) => validFrom)).toEqual([new Date('2026-12-25')]);
      expect(await stateOf(who)).toBe('REFUSED');
      later();
      await say(who, true);
      expect(await rules(who)).toEqual([]);
    });

    it('is taken while the face check is off too, and then only the picture goes', async () => {
      const who = await worker(await company());
      await register(who);
      switchedOff.add(who.of.companyId);
      later();
      expect(await say(who, false)).toBeNull();
      expect(files(who.of)).toEqual([]);
      expect(await rules(who)).toEqual([]);
      // Once it is on they are asked again, and the same no lets HR mark the days.
      switchedOff.delete(who.of.companyId);
      expect(await stateOf(who)).toBe('ASK');
      expect((await say(who, false))?.state).toBe('REFUSED');
      expect((await rules(who)).map(({ way }) => way)).toEqual(['HR_MARKS']);
    });
  });

  describe('the photo of a check-in', () => {
    for (const [match, rule, expected] of [['SAME', 'HOLD', ''], ['DIFFERENT', 'MARK', 'FACE_DIFFERENT'], ['DIFFERENT', 'HOLD', 'FACE_DIFFERENT refused'], ['NO_FACE', 'HOLD', 'FACE_DIFFERENT refused']] as const) {
      it(`${match} in a company that says ${rule}: "${expected}"`, async () => {
        const who = await worker(await company(rule));
        await register(who);
        amazon.match = match;
        const id = await tap(who);
        expect(await sendPhoto(who, id)).toEqual({ photo: 'HERE' });
        expect([await verdict(id), await waits(id)]).toEqual([expected, 0]);
      });
    }

    it('counts again once HR accepts it', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.match = 'DIFFERENT';
      const id = await tap(who);
      await sendPhoto(who, id);
      const { results } = await as(who.of, () => changes.decide(who.of.owner, { ids: [id], verdict: 'ACCEPTED', undecided: true, reason: 'New glasses' }));
      expect(results).toEqual([expect.objectContaining({ ok: true })]);
    });

    it('that was looked at a moment before is not paid for twice', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.match = 'DIFFERENT';
      expect(await as(who.of, () => mine.compare(...caller(who), jpeg))).toEqual({ match: 'DIFFERENT' });
      const id = await tap(who);
      await sendPhoto(who, id);
      expect([await verdict(id), amazon.compared]).toEqual(['FACE_DIFFERENT refused', 1]);
    });

    it('puts one that HR had accepted already back to HR, and leaves one that HR rejected', async () => {
      for (const [rule, verdict_, expected] of [['MARK', 'ACCEPTED', 'TO_CHECK'], ['HOLD', 'ACCEPTED', 'REFUSED'], ['MARK', 'REJECTED', 'REJECTED']] as const) {
        const who = await worker(await company(rule));
        await register(who);
        amazon.isAway = true;
        const id = await tap(who);
        await sendPhoto(who, id);
        later();
        const decide = () => as(who.of, () => changes.decide(who.of.owner, { ids: [id], verdict: verdict_, undecided: true, reason: 'Known' }));
        expect((await decide()).done).toBe(1);
        amazon.isAway = false;
        amazon.match = 'DIFFERENT';
        later(HOUR);
        await asJob(() => upkeep.compareAgain());
        const shown = async () => (await as(who.of, () => attendance.ofDay(who.of.owner, { date: '2026-12-24' }))).flatMap(({ day }) => day.punches).find((punch) => punch.id === id)!;
        expect([rule, await shown()]).toEqual([rule, expect.objectContaining({ state: expected, marks: expect.arrayContaining(['FACE_DIFFERENT']) })]);
        if (expected === 'REJECTED') continue;
        // Nobody has decided about it as it is now.
        later();
        expect((await decide()).done).toBe(1);
        expect((await shown()).state).toBe('ACCEPTED');
      }
    });

    it('that cannot be read is said not to be compared, and does not keep the others waiting', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.isAway = true;
      const ids: string[] = [];
      for (let n = 0; n < 5; n += 1) {
        ids.push(await tap(who, new Date(new Date(MORNING).getTime() + n * 1000)));
        await sendPhoto(who, ids[n]);
      }
      // The files of the first four are gone.
      for (const punchId of ids.slice(0, 4)) await prisma.hrPunchPhoto.updateMany({ where: { punchId }, data: { storageKey: 'not/there' } });
      amazon.isAway = false;
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + HOUR)));
      expect(await Promise.all(ids.map(waits))).toEqual([1, 1, 1, 1, 0]);
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + 6 * HOUR)));
      expect(await Promise.all(ids.map(verdict))).toEqual(['FACE_NOT_CHECKED', 'FACE_NOT_CHECKED', 'FACE_NOT_CHECKED', 'FACE_NOT_CHECKED', '']);

      amazon.isBroken = () => true;
      const unreadable = await tap(who, new Date(new Date(MORNING).getTime() + 9000));
      await sendPhoto(who, unreadable);
      expect([await verdict(unreadable), await waits(unreadable)]).toEqual(['FACE_NOT_CHECKED', 0]);
    });

    it('is not given up without a try while Amazon is away', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.isAway = true;
      const ids: string[] = [];
      for (let n = 0; n < 5; n += 1) {
        ids.push(await tap(who, new Date(new Date(MORNING).getTime() + n * 1000)));
        later(1);
        await sendPhoto(who, ids[n]);
      }
      // Left over from the tests before.
      await prisma.hrFaceCheck.deleteMany({ where: { companyId: { in: companies.filter((id) => id !== who.of.companyId) } } });
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + 7 * HOUR)));
      expect(await Promise.all(ids.map(waits))).toEqual([0, 0, 0, 1, 1]);
    });

    it('without a registered picture, on a check-in from before the face was asked for, counts with a note', async () => {
      const who = await worker(await company());
      const id = await tap(who);
      await sendPhoto(who, id);
      expect([await verdict(id), amazon.compared]).toEqual(['FACE_NOT_CHECKED', 0]);
      expect(await as(who.of, () => mine.compare(...caller(who), jpeg))).toEqual({ match: 'NOT_CHECKED' });
    });

    it('is compared later when Amazon was away, and after six hours is said not to be compared', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.isAway = true;
      const [first, second] = [await tap(who), await tap(who, new Date(new Date(MORNING).getTime() + 1000))];
      expect(await sendPhoto(who, first)).toEqual({ photo: 'HERE' });
      expect([await verdict(first), await waits(first)]).toEqual(['', 1]);
      amazon.isAway = false;
      amazon.match = 'DIFFERENT';
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + HOUR)));
      expect([await verdict(first), await waits(first)]).toEqual(['FACE_DIFFERENT refused', 0]);

      amazon.isAway = true;
      await sendPhoto(who, second);
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + 5 * HOUR)));
      expect([await verdict(second), await waits(second)]).toEqual(['', 1]);
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + 6 * HOUR)));
      expect([await verdict(second), await waits(second)]).toEqual(['FACE_NOT_CHECKED', 0]);
    });

    it('is not sent to Amazon before the first day, or with the switch off', async () => {
      const early = await worker(await company('HOLD', '2027-01-01'));
      await register(early);
      const id = await tap(early);
      await sendPhoto(early, id);
      expect([await verdict(id), amazon.compared]).toEqual(['', 0]);
    });

    it('changes nothing any more in a month that is closed', async () => {
      const who = await worker(await company());
      await register(who);
      amazon.isAway = true;
      const id = await tap(who);
      await sendPhoto(who, id);
      const { companyId, owner } = who.of;
      const lock = await prisma.hrMonthLock.create({ data: { companyId, month: new Date('2026-12-01'), key: randomUUID(), lockedAt: new Date(), lockedById: owner.id } });
      await prisma.hrLockedDay.create({ data: { companyId, lockId: lock.id, employeeId: who.id, date: new Date('2026-12-24'), day: {}, pay: {} } });
      amazon.isAway = false;
      amazon.match = 'DIFFERENT';
      await asJob(() => upkeep.compareAgain(new Date(Date.now() + HOUR)));
      expect([await verdict(id), await waits(id)]).toEqual(['', 0]);
    });
  });

  describe('a check-in of somebody without a registered picture', () => {
    for (const [rule, state] of [['HOLD', 'REFUSED'], ['MARK', 'TO_CHECK']] as const) {
      it(`goes to HR where the company says ${rule}, also without a photo`, async () => {
        const who = await worker(await company(rule));
        const first = await arrive(who);
        expect(first).toMatchObject({ state, face: 'FACE_NOT_REGISTERED' });
        expect(await arrive(who, false)).toMatchObject({ state, face: 'FACE_NOT_REGISTERED' });
        // The photo changes nothing about it: HR decides.
        await sendPhoto(who, first.id);
        expect([await waits(first.id), (await verdict(first.id)).includes('FACE_NOT_CHECKED'), amazon.compared]).toEqual([0, false, 0]);
        // Somebody who agreed and stopped there is still asked.
        await say(who, true);
        expect(await arrive(who)).toMatchObject({ state, face: 'FACE_NOT_REGISTERED' });
        await register(who);
        expect((await arrive(who)).face).toBe('');
        await askAgain(who);
        later(60_000);
        expect(await arrive(who)).toMatchObject({ state, face: 'FACE_NOT_REGISTERED' });
      });
    }

    it('is not held back when it was tapped without internet before HR asked for a new picture', async () => {
      const who = await worker(await company());
      await register(who);
      // Registered at 08:58, tapped at 09:58, asked by HR at 10:58, and here at 11:58.
      later(2 * HOUR);
      await askAgain(who);
      later(HOUR);
      const { id, state, face } = await arrive(who, true, { secondsAgo: 2 * 3600 });
      expect([state, face]).toEqual(['TO_CHECK', '']);
      await sendPhoto(who, id);
      expect(await verdict(id)).toContain('FACE_NOT_CHECKED');
      expect(await verdict(id)).not.toMatch(/refused|FACE_NOT_REGISTERED/);
      // Tapped after HR asked, before the registration, or at a time that only the clock of the phone says.
      const held = { state: 'REFUSED', face: 'FACE_NOT_REGISTERED' };
      expect(await arrive(who, true, { secondsAgo: 1800 })).toMatchObject(held);
      expect(await arrive(who, true, { secondsAgo: 4 * 3600 })).toMatchObject(held);
      expect(await arrive(who, true, { secondsAgo: 0, timeSure: false, phoneTime: '2026-12-24T09:58:03.120+05:30' })).toMatchObject(held);
    });

    it('counts on a day on which we could not serve them, and not on the next one', async () => {
      const who = await worker(await company());
      await say(who, true);
      const { sessionId } = await as(who.of, () => mine.session(...caller(who)));
      amazon.isAway = true;
      expect(await refusal(as(who.of, () => mine.result(...caller(who), sessionId)))).toBe('503 FACE_SERVICE_AWAY');
      const { id, state, face } = await arrive(who);
      expect([state, face]).toEqual(['TO_CHECK', '']);
      await sendPhoto(who, id);
      expect(await verdict(id)).toContain('FACE_NOT_CHECKED');
      expect(await verdict(id)).not.toContain('refused');
      later(DAY);
      expect(await arrive(who)).toMatchObject({ state: 'REFUSED', face: 'FACE_NOT_REGISTERED' });
    });

    it('is as before for whoever is not asked: after a no, with HR marking the days, under 18, before the first day, and without the switch', async () => {
      const of = await company();
      const no = await worker(of);
      await tap(no);
      await say(no, false);
      const marked = await worker(of);
      await prisma.hrPersonCheckInRule.create({ data: { companyId: of.companyId, employeeId: marked.id, validFrom: new Date('2026-12-01'), way: 'HR_MARKS', outside: false, reason: 'x' } });
      const young = await worker(of, { dateOfBirth: new Date('2010-01-01') });
      const early = await worker(await company('HOLD', '2027-01-01'));
      const off = await worker(await company());
      switchedOff.add(off.of.companyId);
      expect(await refusal(arrive(off))).toBe('403 ATTENDANCE_OFF');
      for (const who of [no, marked, young, early]) expect((await arrive(who)).face).toBe('');
    });
  });

  describe('HR', () => {
    it('confirms the picture that it has seen, once, and each viewing is recorded', async () => {
      const who = await worker(await company());
      await register(who);
      const { owner } = who.of;
      expect((await as(who.of, () => hrFaces.toConfirm(owner))).map(({ employeeId }) => employeeId)).toEqual([who.id]);
      const { id, photo } = await as(who.of, () => hrFaces.openPicture(owner, who.id));
      expect(Buffer.from(photo, 'base64').toString()).toBe('a face');
      expect(await prisma.auditLog.findMany({ where: { companyId: who.of.companyId, entityType: 'HR_FACE' }, select: { action: true, entityId: true, newValues: true } })).toEqual([{ action: 'SECRET_ACCESSED', entityId: id, newValues: { employeeId: who.id } }]);
      const confirm = (picture: string) => refusal(as(who.of, () => hrFaces.confirm(owner, who.id, picture)));
      expect([await confirm(randomUUID()), await confirm(id), await confirm(id)]).toEqual(['409 CHANGED_MEANWHILE', 'done', '409 CHANGED_MEANWHILE']);
      expect(await stateOf(who)).toBe('REGISTERED');
      expect(await as(who.of, () => hrFaces.toConfirm(owner))).toEqual([]);
    });

    it('asks for a new picture, and the old one is gone', async () => {
      const who = await worker(await company());
      await register(who);
      const { id } = await pictureOf(who);
      later();
      await as(who.of, () => hrFaces.askAgain(who.of.owner, who.id, id, 'Too dark'));
      expect([await stateOf(who), files(who.of)]).toEqual(['AGAIN', []]);
      expect(await prisma.hrHistory.findMany({ where: { employeeId: who.id, action: { not: 'PHONE_NEW' } }, select: { action: true, reason: true }, orderBy: { createdAt: 'asc' } })).toEqual([{ action: 'FACE_REGISTERED', reason: null }, { action: 'FACE_ASKED_AGAIN', reason: 'Too dark' }]);
      later();
      expect((await register(who)).face?.state).toBe('WAITS_FOR_HR');
    });

    it('does not decide about the own picture or that of the Owner; the Owner does', async () => {
      const of = await company();
      const hr = await worker(of);
      await register(hr);
      const owners = await worker(of);
      await register(owners);
      await prisma.employee.update({ where: { id: owners.id }, data: { userId: of.owner.id } });
      const user = { ...of.owner, id: hr.userId, role: RoleName.INVENTORY_MANAGER, isHr: true } as RequestUser;
      const open = (by: RequestUser, { id }: Worker) => refusal(as(of, () => hrFaces.openPicture(by, id)));
      expect([await open(user, hr), await open(user, owners), await open(of.owner, hr), await open(of.owner, owners)]).toEqual(['403 OWN_RECORD', '403 OWNER_ONLY', 'done', 'done']);
      expect(await as(of, () => hrFaces.toConfirm(user))).toEqual([]);
    });

    it('sees both pictures beside a mark about the face, and only there', async () => {
      const who = await worker(await company('MARK'));
      await register(who);
      const [plain, marked] = [await tap(who), await tap(who, new Date(new Date(MORNING).getTime() + 1000))];
      await sendPhoto(who, plain);
      await prisma.hrPunch.update({ where: { id: marked }, data: { marks: ['FACE_DIFFERENT'], photo: 'HERE' } });
      const row = await prisma.hrPunchPhoto.findFirstOrThrow({ where: { punchId: plain } });
      const open = (id: string) => as(who.of, () => opener.open(who.of.owner, id));
      expect(await open(plain)).toMatchObject({ photo: expect.any(String), face: null });
      later();
      await prisma.hrPunchPhoto.update({ where: { id: row.id }, data: { punchId: marked } });
      expect(Buffer.from((await open(marked)).face!, 'base64').toString()).toBe('a face');
      const lines = await prisma.auditLog.findMany({ where: { companyId: who.of.companyId, entityType: 'HR_PUNCH' }, orderBy: { createdAt: 'asc' } });
      expect(lines.map(({ newValues }) => newValues)).toContainEqual(expect.objectContaining({ employeeId: who.id, face: true }));
    });
  });

  it('the picture of somebody who turns out to be under 18 goes with the daily deletion', async () => {
    const of = await company();
    const [young, grown] = [await worker(of), await worker(of)];
    for (const who of [young, grown]) await register(who);
    await prisma.employee.update({ where: { id: young.id }, data: { dateOfBirth: new Date('2008-12-25') } });
    await prisma.employee.update({ where: { id: grown.id }, data: { dateOfBirth: new Date('2008-12-24') } });
    await asJob(() => upkeep.cleanUp());
    expect((await prisma.hrFace.findMany({ where: { companyId: of.companyId } })).map(({ employeeId }) => employeeId)).toEqual([grown.id]);
    expect(files(of)).toHaveLength(1);
  });

  it('the picture of somebody who left goes once their last month is done', async () => {
    const who = await worker(await company());
    await register(who);
    await prisma.employee.update({ where: { id: who.id }, data: { exitDate: new Date('2026-12-20') } });
    // Nobody closes months here: a day can change until the end of the month after it.
    await asJob(() => upkeep.cleanUp(new Date()));
    expect(files(who.of)).toHaveLength(1);
    jest.setSystemTime(new Date('2027-02-01T06:00:00Z'));
    await asJob(() => upkeep.cleanUp(new Date()));
    expect(files(who.of)).toEqual([]);
    expect(await prisma.hrFace.count({ where: { employeeId: who.id } })).toBe(0);
  });
});
