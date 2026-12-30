import { generateKeyPairSync, randomUUID } from 'crypto';
import { type HttpException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, MembershipStatus, RoleName, StaffPhoneState, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { MeService } from '../src/modules/attendance/me.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { MyCorrectionsService } from '../src/modules/attendance/my-corrections.service';
import { PunchesService } from '../src/modules/attendance/punches.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { recordHrChange, type HrAction, type HrChange } from '../src/modules/employees/hr-history';
import { HrPushSwitch } from '../src/modules/hr-messages/hr-push-switch.service';
import { HrPushService } from '../src/modules/hr-messages/hr-push.service';
import { MyNoticesService } from '../src/modules/hr-messages/my-notices.service';
import { PushTokenService } from '../src/modules/hr-messages/push-token.service';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const PLACE = { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: '2026-12-20' } as const;
const AT_SHOP = { latitude: 13.0827, longitude: 80.2707, accuracy: 12.5, ageSeconds: 3, mock: false };
/** An instant of December 2026 by the clocks in India: "24 08:58". */
const india = (text: string) => new Date(`2026-12-${text.replace(' ', 'T')}:00+05:30`);
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const KEY = JSON.stringify({ project_id: 'hr-test', client_email: 'push@hr-test.example', private_key: privateKey });

const UPI: HrChange[] = [{ field: 'upiId', from: null, to: 'asha@upi' }];
const JOB: HrChange[] = [{ field: 'designation', from: null, to: 'Cashier' }];

/** Pushes to the HR app, on a real database. Firebase is made up: nothing leaves this computer. */
(process.env.DATABASE_URL ? describe : describe.skip)('Pushes to the HR app (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let pushes: HrPushService;
  let tokens: PushTokenService;
  let notices: MyNoticesService;
  let phones: StaffPhonesService;
  let punches: PunchesService;
  let mine: MyCorrectionsService;
  let changes: AttendanceChangesService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let roster: RosterService;
  let employees: EmployeesService;
  let roles: Record<string, string>;
  let seq = 0;
  const off = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  jest.setTimeout(180_000);

  type Message = { token: string; notification: { title: string; body: string }; data: Record<string, string>; android: { notification: { tag: string } } };
  const sent: Message[] = [];
  /** What Firebase answers about a token instead of yes. */
  const answers = new Map<string, { status: number; errorCode?: string }>();
  const realFetch = globalThis.fetch;
  const firebase = async (url: string, { body }: { body: string }) => {
    const answer = (status: number, json: object) => ({ ok: status === 200, status, json: async () => json });
    if (url === 'https://oauth2.googleapis.com/token') return answer(200, { access_token: 'access', expires_in: 3600 });
    if (url !== 'https://fcm.googleapis.com/v1/projects/hr-test/messages:send') throw new Error(`Not an address of Firebase: ${url}`);
    const { message } = JSON.parse(body) as { message: Message };
    const refusal = answers.get(message.token);
    if (refusal) return answer(refusal.status, { error: { details: [{ errorCode: refusal.errorCode }] } });
    sent.push(message);
    return answer(200, { name: 'm' });
  };

  type Company = { owner: RequestUser; companyId: string; shop: string; day: string };
  type Worker = { of: Company; id: string; userId: string; device: string; token: string };

  const clock = (text: string) => jest.useFakeTimers({ now: india(text), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const as = <T>(of: Company, fn: (user: RequestUser) => Promise<T>) => TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.owner));

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hp-${tag.toLowerCase()}-${++seq}@example.com`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `PU${tag}${n}`, companyName: `Pushes ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `PU-${tag}-${n}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pu-${tag.toLowerCase()}-s${n}@example.com` } });
    const id = await account('The Owner', RoleName.OWNER, companyId);
    const of: Company = { companyId, shop, day: '', owner: { id, email: 'owner@example.com', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: ['employee:read', 'employee:write'] } };
    await as(of, (owner) => shops.save(owner, shop, PLACE));
    of.day = (await as(of, (owner) => shifts.add(owner, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    return of;
  }
  const signIn = (userId: string, device: string, companyId: string) =>
    prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: companyId, createdAt: new Date(), expiresAt: new Date('2030-01-01') } });
  /** Somebody with the day shift, signed in on their phone, which has given its address. */
  async function worker(of: Company, name = 'Asha', { registers = true, joiningDate = '2026-12-23' } = {}): Promise<Worker> {
    const userId = await account(name, RoleName.STAFF, of.companyId);
    const { id } = await as(of, (owner) => employees.create(owner, { name, employeeCode: `E${++seq}`, shopId: of.shop, userId, joiningDate }));
    await as(of, (owner) => roster.giveUsual(owner, { employeeIds: [id], shiftId: of.day, weeklyOffs: [], from: '2026-12-20', reason: 'Entered late' }));
    const device = `phone-${tag}-${++seq}`;
    await signIn(userId, device, of.companyId);
    const who = { of, id, userId, device, token: `token-${device}` };
    if (registers) await registerPhone(who);
    return who;
  }
  const appOf = ({ of, userId, device }: Worker): [RequestUser, Record<string, string>] => [{ ...of.owner, id: userId, role: RoleName.STAFF, permissions: [], appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device, 'x-device-name': 'Vivo Y18' }];
  const registerPhone = (who: Worker, token = who.token) => as(who.of, () => tokens.keep(...appOf(who), token));
  const rowsOf = ({ id }: Worker) => prisma.hrPushPhone.findMany({ where: { employeeId: id } });

  const wrote = (who: Worker, action: HrAction, lines: HrChange[]) =>
    prisma.$transaction((tx) => recordHrChange(tx, { id: who.of.owner.id, companyId: who.of.companyId }, { action, employeeId: who.id, changes: lines }));
  async function tap(who: Worker, time: string): Promise<void> {
    clock(time);
    await as(who.of, () => punches.receive(...appOf(who), { key: randomUUID(), kind: 'IN', secondsAgo: 0, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: AT_SHOP, noLocation: null, photo: true }));
  }

  /** One minute of the job. What went out since the last time, as the phone and the phrase. */
  async function run(time: string, by = pushes): Promise<string[]> {
    clock(time);
    await TenantContext.runWithSystemAccess(() => by.run());
    return rang();
  }
  const rang = () => sent.splice(0).map(({ token, notification }) => `${token.split('-').pop()} ${notification.title}`);
  const says = ({ token }: Worker, ...titles: string[]) => titles.map((title) => `${token.split('-').pop()} ${title}`);

  const BANK = 'Your bank details were changed';
  const WORK = 'Your work details were changed';

  let flags: FeatureFlagsService;
  const newJob = (key: string | undefined = KEY) => new HrPushService(prisma, new HrPushSwitch(prisma, flags, { get: () => key } as unknown as ConfigService), notices);

  beforeAll(async () => {
    globalThis.fetch = firebase as unknown as typeof fetch;
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    flags = { isEnabled: async (companyId: string, feature: string) => !off.has(`${companyId} ${feature}`) } as unknown as FeatureFlagsService;
    const audit = new AuditService(prisma);
    const hrOffice = new HrOffice(flags);
    phones = new StaffPhonesService(prisma, audit);
    const me = new MeService(prisma, phones);
    punches = new PunchesService(prisma, flags, me, { isOn: async () => false } as never);
    mine = new MyCorrectionsService(prisma, flags, me);
    changes = new AttendanceChangesService(prisma, audit, hrOffice);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    roster = new RosterService(prisma, audit, hrOffice);
    employees = new EmployeesService(prisma, {} as never, audit, hrOffice, { isNeeded: async () => false } as never);
    notices = new MyNoticesService(prisma, flags, me, new MyAttendanceService(prisma, flags, me));
    tokens = new PushTokenService(prisma, me);
  });
  beforeEach(async () => {
    // The job works for every company, so the phones of the test before are taken away.
    await prisma.hrPushPhone.deleteMany({ where: { companyId: { in: companies } } });
    sent.length = 0;
    answers.clear();
    clock('23 10:00');
    pushes = newJob();
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });
  afterAll(async () => {
    globalThis.fetch = realFetch;
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('the address of a phone', () => {
    it('is kept once, also when it is sent twice at once, and stays as it was when it is sent again', async () => {
      const asha = await worker(await company(), 'Asha', { registers: false });
      await Promise.all([registerPhone(asha), registerPhone(asha)]);
      const [first, ...others] = await rowsOf(asha);
      expect(others).toEqual([]);
      clock('23 11:00');
      await registerPhone(asha);
      expect(await rowsOf(asha)).toEqual([first]);
      await registerPhone(asha, 'another-token-of-the-phone');
      expect(await rowsOf(asha)).toEqual([{ ...first, token: 'another-token-of-the-phone' }]);
    });

    it('goes over to whoever signs in on the phone after that, also in another company', async () => {
      const [of, other] = [await company(), await company()];
      const asha = await worker(of);
      const [bala, chitra] = [await worker(of, 'Bala', { registers: false }), await worker(other, 'Chitra', { registers: false })];
      for (const next of [bala, chitra]) {
        await registerPhone(next, asha.token);
        expect((await prisma.hrPushPhone.findMany({ where: { token: asha.token } })).map(({ employeeId }) => employeeId)).toEqual([next.id]);
      }
      clock('23 10:10');
      for (const who of [asha, bala, chitra]) await wrote(who, 'EMPLOYEE_CHANGED', UPI);
      expect(await run('23 10:11')).toEqual(says(asha, BANK));
      expect(await rowsOf(asha)).toEqual([]);
    });

    it('is taken back when the app asks, as often as it likes', async () => {
      const asha = await worker(await company());
      for (let i = 0; i < 2; i += 1) await as(asha.of, () => tokens.forget(...appOf(asha)));
      expect(await rowsOf(asha)).toEqual([]);
    });

    it('needs a sign-in that still stands, also while the access token does', async () => {
      const asha = await worker(await company());
      await prisma.session.updateMany({ where: { userId: asha.userId }, data: { revokedAt: new Date() } });
      const code = await registerPhone(asha).then(() => 'done', (error: HttpException) => (error.getResponse() as { code: string }).code);
      expect(code).toBe('SIGNED_OUT');
    });

    it('is seen by its own company alone, and goes with the sign-in', async () => {
      const [asha, bala] = [await worker(await company()), await worker(await company(), 'Bala')];
      expect(await as(asha.of, async () => (await prisma.hrPushPhone.findMany()).map(({ employeeId }) => employeeId))).toEqual([asha.id]);
      await prisma.session.deleteMany({ where: { userId: bala.userId } });
      expect(await rowsOf(bala)).toEqual([]);
    });
  });

  describe('what is new', () => {
    it('rings within a minute, once, with a phrase and with what the list gives the app', async () => {
      const asha = await worker(await company());
      expect(await run('23 10:01')).toEqual([]);
      clock('23 10:05');
      await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
      clock('23 10:06');
      await TenantContext.runWithSystemAccess(() => pushes.run());
      const [listed] = await as(asha.of, () => notices.list(...appOf(asha)));
      expect(sent).toEqual([{
        token: asha.token, notification: { title: WORK, body: 'Open the HR app to see it.' }, data: { type: listed.kind, place: listed.target.place },
        android: { priority: 'HIGH', ttl: '86400s', notification: { tag: listed.id } },
      }]);
      rang();
      for (const time of ['23 10:07', '23 10:30', '24 08:00', '24 09:00']) expect(await run(time)).toEqual([]);
    });

    it('is only what came after the phone was added, not what the list has already', async () => {
      const asha = await worker(await company(), 'Asha', { registers: false });
      await wrote(asha, 'EMPLOYEE_CHANGED', UPI);
      clock('23 10:02');
      expect(await as(asha.of, () => notices.list(...appOf(asha)))).toHaveLength(2);
      await registerPhone(asha);
      expect(await run('23 10:03')).toEqual([]);
      expect(await run('24 08:00')).toEqual([]);
      clock('24 09:00');
      await wrote(asha, 'LOGIN_CODE_SHOWN', []);
      expect(await run('24 09:01')).toEqual(says(asha, 'A sign-in code was made for you'));
    });

    it('also of an answer, a late check-in, a request that waits for a manager, and a shift that changed for all', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-22' }), await worker(of, 'Bala')];
      const { id } = await as(of, () => mine.ask(...appOf(asha), { key: randomUUID(), date: '2026-12-22', reason: 'The phone was empty', checkIn: '09:00', checkOut: '19:05' }));
      expect(await run('23 10:01')).toEqual([]);
      clock('23 10:02');
      await as(of, (owner) => changes.decideRequests(owner, { ids: [id], decision: 'REJECTED', comment: 'Not on the list' }));
      expect(await run('23 10:03')).toEqual(says(asha, 'Your correction was rejected'));

      await tap(bala, '23 10:10');
      expect(await run('23 10:11')).toEqual(says(bala, 'You checked in late'));

      clock('23 10:20');
      await as(of, (owner) => shifts.addVersion(owner, of.day, { starts: '10:00', ends: '19:00', restFrom: null, restTo: null, graceMinutes: 0, validFrom: '2026-12-28' }));
      expect((await run('23 10:21')).sort()).toEqual([...says(asha, 'Your shift or weekly off was changed'), ...says(bala, 'Your shift or weekly off was changed')].sort());

      clock('23 10:30');
      const waits = { key: randomUUID(), kind: 'LEAVE', status: 'WAITING', path: 'MANAGER', reason: 'My sister marries', askedAt: new Date(), receivedAt: new Date(), waitingAs: 'MANAGER', waitingSince: new Date(), approverId: bala.userId } as const;
      await prisma.hrRequest.create({ data: { ...waits, companyId: of.companyId, employeeId: asha.id } });
      expect(await run('23 10:31')).toEqual(says(bala, 'A request waits for you'));
    });

    it('is worked out only after something happened, and once in the morning for what the clock brings', async () => {
      const of = await company();
      const [asha] = [await worker(of), await worker(of, 'Bala')];
      // The first look still reaches back to the shift they got a moment before.
      await run('23 10:02');
      const worked = jest.spyOn(notices, 'of');
      for (const time of ['23 10:03', '23 15:00', '23 23:00', '24 07:59']) await run(time);
      expect(worked).toHaveBeenCalledTimes(0);
      clock('24 07:59');
      await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
      await run('24 07:59');
      expect(worked).toHaveBeenCalledTimes(1);
      await run('24 08:00');
      expect(worked).toHaveBeenCalledTimes(3);
      for (const time of ['24 08:02', '24 08:03', '24 12:00']) await run(time);
      expect(worked).toHaveBeenCalledTimes(3);
    });

    it('comes in the morning when a day was closed, and not when it was opened in the app before', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, 'Bala')];
      await tap(asha, '23 10:10');
      await tap(bala, '23 10:10');
      expect(await run('23 10:11')).toHaveLength(2);
      clock('24 08:00');
      const closed = (await as(of, () => notices.list(...appOf(bala)))).find(({ kind }) => kind === 'DAY_CLOSED')!;
      await as(of, () => notices.markOpened(...appOf(bala), closed.id));
      expect(await run('24 08:00')).toEqual(says(asha, 'A day of yours was closed automatically'));
    });

    it('comes as one when there is much of it', async () => {
      const asha = await worker(await company());
      clock('23 10:05');
      for (let i = 0; i < 5; i += 1) await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
      await wrote(asha, 'EMPLOYEE_CHANGED', UPI);
      expect(await run('23 10:06')).toEqual(says(asha, BANK, 'You have new notices'));
      expect(await run('23 10:07')).toEqual([]);
    });
  });

  it('what somebody has switched off does not ring, also not after it is on again; what has no switch does', async () => {
    const [asha, ravi] = [await worker(await company()), await worker(await company(), 'Ravi')];
    await prisma.hrSilentTopic.create({ data: { companyId: asha.of.companyId, employeeId: asha.id, topic: 'GENERAL' } });
    clock('23 11:00');
    for (const who of [asha, ravi]) {
      await wrote(who, 'EMPLOYEE_CHANGED', JOB);
      await wrote(who, 'EMPLOYEE_CHANGED', UPI);
    }
    expect((await run('23 11:01')).sort()).toEqual([...says(asha, BANK), ...says(ravi, BANK, WORK)].sort());
    await prisma.hrSilentTopic.deleteMany({ where: { employeeId: asha.id } });
    expect(await run('24 09:00')).toEqual([]);
    clock('24 10:00');
    await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
    expect(await run('24 10:01')).toEqual(says(asha, WORK));
  });

  it('two servers at the same moment, or one shortly after the other, tell it once', async () => {
    const asha = await worker(await company());
    const other = newJob();
    for (const [i, action] of (['EMPLOYEE_CHANGED', 'LOGIN_CODE_SHOWN', 'EMPLOYEE_CHANGED'] as const).entries()) {
      clock(`23 10:1${i}`);
      await wrote(asha, action, action === 'EMPLOYEE_CHANGED' ? UPI : []);
      await TenantContext.runWithSystemAccess(() => Promise.all([pushes.run(), other.run(), pushes.run(), other.run()]));
      expect(rang()).toHaveLength(1);
      expect(await run(`23 10:1${i}`, other)).toEqual([]);
    }
  });

  describe('at night', () => {
    it('only the own request, the own shift and the login; the rest comes at seven', async () => {
      const asha = await worker(await company());
      clock('23 21:00');
      await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
      expect(await run('23 21:01')).toEqual([]);
      clock('23 21:02');
      await wrote(asha, 'EMPLOYEE_CHANGED', UPI);
      await wrote(asha, 'USUAL_SHIFT_SET', [{ field: 'shift', from: null, to: 'Night' }]);
      expect((await run('23 21:03')).sort()).toEqual(says(asha, BANK, 'Your shift or weekly off was changed').sort());
      for (const time of ['23 23:59', '24 06:59']) expect(await run(time)).toEqual([]);
      expect(await run('24 07:00')).toEqual(says(asha, WORK));
      expect(await run('24 08:00')).toEqual([]);
    });

    it('nothing in the morning of what is not true any more, or was read at night', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, 'Bala')];
      const waits = { kind: 'LEAVE', status: 'WAITING', path: 'MANAGER', reason: 'x', askedAt: india('23 22:00'), receivedAt: india('23 22:00'), waitingAs: 'MANAGER', waitingSince: india('23 22:00'), approverId: bala.userId } as const;
      clock('23 22:00');
      const { id } = await prisma.hrRequest.create({ data: { ...waits, key: randomUUID(), companyId: of.companyId, employeeId: asha.id } });
      await wrote(bala, 'EMPLOYEE_CHANGED', JOB);
      expect(await run('23 22:01')).toEqual([]);
      await prisma.hrRequest.update({ where: { id }, data: { status: 'CANCELLED', decidedAt: india('23 23:00'), waitingAs: null, waitingSince: null, approverId: null } });
      const [work] = await as(of, () => notices.list(...appOf(bala)));
      await as(of, () => notices.markOpened(...appOf(bala), work.id));
      expect(await run('24 07:00')).toEqual([]);
    });
  });

  describe('nothing goes to', () => {
    const ends: [string, (who: Worker) => Promise<unknown>][] = [
      ['a phone that was signed out', ({ userId }) => prisma.session.updateMany({ where: { userId }, data: { revokedAt: new Date() } })],
      ['a sign-in that has run out', ({ userId }) => prisma.session.updateMany({ where: { userId }, data: { expiresAt: new Date() } })],
      ['a phone that HR took away', async ({ of, id }) => {
        const [phone] = await prisma.staffPhone.findMany({ where: { employeeId: id } });
        await as(of, (owner) => phones.signOut(owner, id, phone.id));
      }],
      ['a phone that is marked as taken away, whatever its sign-in says', ({ id }) => prisma.staffPhone.updateMany({ where: { employeeId: id }, data: { state: StaffPhoneState.REMOVED, removedAt: new Date() } })],
      ['a blocked login', ({ userId }) => prisma.companyMembership.updateMany({ where: { userId }, data: { status: MembershipStatus.SUSPENDED } })],
      ['a login that is closed everywhere', ({ userId }) => prisma.user.update({ where: { id: userId }, data: { isActive: false } })],
      ['somebody whose work has ended', ({ userId }) => prisma.companyMembership.updateMany({ where: { userId }, data: { workEndedAt: new Date(), sendsUntil: india('25 00:00') } })],
      ['a login that is not theirs any more', ({ id }) => prisma.employee.update({ where: { id }, data: { userId: null } })],
      ['a sign-in that works in another company now', async ({ userId }) => prisma.session.updateMany({ where: { userId }, data: { activeCompanyId: (await company()).companyId } })],
      ['a company with the switch off', async ({ of }) => off.add(`${of.companyId} hr-messages`)],
      ['a company on an ended plan', ({ of }) => prisma.company.update({ where: { id: of.companyId }, data: { subscriptionStatus: SubscriptionStatus.EXPIRED } })],
    ];
    for (const [who, end] of ends) it(who, async () => {
      const [asha, bala] = [await worker(await company()), await worker(await company(), 'Bala')];
      clock('23 10:05');
      for (const who of [asha, bala]) await wrote(who, 'EMPLOYEE_CHANGED', UPI);
      await end(asha);
      expect(await run('23 10:06')).toEqual(says(bala, BANK));
      expect(await run('24 08:00')).toEqual([]);
    });

    it('anybody without a key, and then nothing is worked out either', async () => {
      const asha = await worker(await company());
      const worked = jest.spyOn(notices, 'of');
      clock('23 10:05');
      await wrote(asha, 'EMPLOYEE_CHANGED', UPI);
      expect(await run('23 10:06', newJob(''))).toEqual([]);
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      expect(await run('23 10:06', newJob('{broken'))).toEqual([]);
      expect(worked).not.toHaveBeenCalled();
      expect(await rowsOf(asha)).toHaveLength(1);
    });
  });

  it('starts again after the phone was signed in anew, with what is new from then on', async () => {
    const asha = await worker(await company());
    await prisma.session.updateMany({ where: { userId: asha.userId }, data: { revokedAt: new Date() } });
    clock('23 10:05');
    await wrote(asha, 'EMPLOYEE_CHANGED', UPI);
    clock('23 10:06');
    await signIn(asha.userId, asha.device, asha.of.companyId);
    // Signed in, but the app has not given the address again.
    expect(await run('23 10:07')).toEqual([]);
    await registerPhone(asha);
    expect(await rowsOf(asha)).toHaveLength(1);
    expect(await run('23 10:08')).toEqual([]);
    await wrote(asha, 'EMPLOYEE_CHANGED', JOB);
    expect(await run('23 10:09')).toEqual(says(asha, WORK));
  });

  describe('when Firebase refuses', () => {
    it('a phone without the app is forgotten, and one message that is wrong is not sent again', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, 'Bala')];
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      answers.set(asha.token, { status: 404, errorCode: 'UNREGISTERED' });
      answers.set(bala.token, { status: 400, errorCode: 'INVALID_ARGUMENT' });
      clock('23 10:05');
      for (const who of [asha, bala]) await wrote(who, 'EMPLOYEE_CHANGED', UPI);
      await run('23 10:06');
      expect([await rowsOf(asha), (await rowsOf(bala)).length]).toEqual([[], 1]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(warn.mock.calls)).not.toContain(bala.token);
      answers.clear();
      expect(await run('23 10:20')).toEqual([]);
    });

    it('everything, it waits five minutes, and then sends what did not go out', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of), await worker(of, 'Bala')];
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const worked = jest.spyOn(notices, 'of');
      for (const { token } of [asha, bala]) answers.set(token, { status: 503, errorCode: 'UNAVAILABLE' });
      clock('23 10:05');
      for (const who of [asha, bala]) await wrote(who, 'EMPLOYEE_CHANGED', UPI);
      for (const time of ['23 10:06', '23 10:07', '23 10:10']) expect(await run(time)).toEqual([]);
      expect([warn.mock.calls.length, worked.mock.calls.length]).toEqual([1, 1]);
      answers.clear();
      const later = [...(await run('23 10:11')), ...(await run('23 10:12'))];
      expect(later.sort()).toEqual([...says(asha, BANK), ...says(bala, BANK)].sort());
      expect(await run('24 08:00')).toEqual([]);
    });
  });
});
