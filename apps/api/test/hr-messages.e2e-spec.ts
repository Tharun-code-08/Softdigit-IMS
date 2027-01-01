import { randomUUID } from 'crypto';
import { type HttpException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import type { MailService, PlatformMailArgs } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { ApprovalsService } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { MeService } from '../src/modules/attendance/me.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { MyCorrectionsService } from '../src/modules/attendance/my-corrections.service';
import type { PunchBodyDto } from '../src/modules/attendance/punches.dto';
import { PunchesService } from '../src/modules/attendance/punches.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { recordHrChange, type HrAction, type HrChange } from '../src/modules/employees/hr-history';
import { HrWaitingService } from '../src/modules/hr-messages/hr-waiting.service';
import { MyNoticesService } from '../src/modules/hr-messages/my-notices.service';
import { NotificationChoicesService } from '../src/modules/hr-messages/notification-choices.service';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { HrShopsService } from '../src/modules/hr-setup/hr-shops.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { ShiftsService } from '../src/modules/hr-setup/shifts.service';
import type { PushService } from '../src/modules/notifications/push/push.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const PLACE = { latitude: 13.0827, longitude: 80.2707, radius: 100, outside: 'FLAG', noLocation: 'FLAG', attendanceFrom: '2026-12-20' } as const;
const AT_SHOP = { latitude: 13.0827, longitude: 80.2707, accuracy: 12.5, ageSeconds: 3, mock: false };
const AWAY = { ...AT_SHOP, latitude: 13.0854 };
/** An instant of December 2026 by the clocks in India: "24 08:58". */
const india = (text: string) => new Date(`2026-12-${text.replace(' ', 'T')}:00+05:30`);
const RIGHTS = ['employee:read', 'employee:write'];

/** What HR and the Owner are told of what waits, and what staff are told in the HR app, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Messages of HR (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let waiting: HrWaitingService;
  let notices: MyNoticesService;
  let punches: PunchesService;
  let mine: MyCorrectionsService;
  let changes: AttendanceChangesService;
  let shops: HrShopsService;
  let shifts: ShiftsService;
  let roster: RosterService;
  let employees: EmployeesService;
  let roles: Record<string, string>;
  let seq = 0;
  /** Switches that are off, as "company feature". */
  const off = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  const mails: PlatformMailArgs[] = [];
  /** The notices that were given to the phones, as one list for each time. */
  const rings: string[][] = [];
  let isMailBroken = false;
  jest.setTimeout(180_000);

  type Company = { owner: RequestUser; companyId: string; shop: string; day: string };
  type Worker = { of: Company; id: string; userId: string; device: string };

  const at = (instant: Date) => jest.useFakeTimers({ now: instant, doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const clock = (text: string) => at(india(text));
  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>(of: Company, fn: (user: RequestUser) => Promise<T>, more: Partial<RequestUser> = {}) =>
    TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn({ ...of.owner, ...more }));

  async function account(name: string, role: RoleName, companyId: string, more: Partial<Prisma.CompanyMembershipUncheckedCreateInput> = {}): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hm-${tag.toLowerCase()}-${++seq}@example.com`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role], ...more } });
    return id;
  }

  /** One shop with attendance from 20 December, and a day shift. */
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HM${tag}${n}`, companyName: `Messages ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `HM-${tag}-${n}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hm-${tag.toLowerCase()}-s${n}@example.com` } });
    const id = await account('The Owner', RoleName.OWNER, companyId);
    const of: Company = { companyId, shop, day: '', owner: { id, email: 'owner@example.com', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: RIGHTS } };
    await as(of, (owner) => shops.save(owner, shop, PLACE));
    of.day = (await as(of, (owner) => shifts.add(owner, { name: 'Day', starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0 }))).id;
    return of;
  }

  /** Somebody with the day shift from 20 December, signed in on their phone. */
  async function worker(of: Company, name: string, { isHr = false, ...more }: Partial<CreateEmployeeDto> & { isHr?: boolean } = {}): Promise<Worker> {
    const userId = await account(name, RoleName.STAFF, of.companyId, { isHr });
    const { id } = await as(of, (owner) => employees.create(owner, { name, employeeCode: `E${++seq}`, shopId: of.shop, userId, ...more }));
    await as(of, (owner) => roster.giveUsual(owner, { employeeIds: [id], shiftId: of.day, weeklyOffs: [], from: '2026-12-20', reason: 'Entered late' }));
    const device = `phone-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, userId, device };
  }
  const appOf = ({ of, userId, device }: Worker): [RequestUser, Record<string, string>] => [{ ...of.owner, id: userId, role: RoleName.STAFF, permissions: [], appDeviceId: device }, { 'x-client': 'hr-app', 'x-device-id': device, 'x-device-name': 'Vivo Y18' }];
  async function tap(who: Worker, time: string, more: Partial<PunchBodyDto> = {}): Promise<string> {
    clock(time);
    const body: PunchBodyDto = { key: randomUUID(), kind: 'IN', secondsAgo: 0, timeSure: true, phoneTime: '2026-12-24T08:58:03.120+05:30', location: AT_SHOP, noLocation: null, photo: true, ...more };
    const { punch } = await as(who.of, () => punches.receive(...appOf(who), body));
    await prisma.hrPunch.update({ where: { id: punch.id }, data: { photo: 'HERE' } });
    return punch.id;
  }
  /** Came and went on these days. After it, it is 20:00 on the last one. */
  async function works(who: Worker, days: string[]): Promise<void> {
    for (const day of days) {
      await tap(who, `${day} 08:55`);
      await tap(who, `${day} 18:05`, { kind: 'OUT' });
      clock(`${day} 20:00`);
    }
  }
  const ask = (who: Worker, day: string) => as(who.of, () => mine.ask(...appOf(who), { key: randomUUID(), date: `2026-12-${day}`, reason: 'The phone was empty', checkIn: '09:00', checkOut: '19:05' }));
  const say = (of: Company, id: string, decision: 'APPROVED' | 'REJECTED', by?: Partial<RequestUser>) => as(of, (user) => changes.decideRequests(user, { ids: [id], decision, comment: 'Not on the list' }), by);
  const wrote = (who: Worker, action: HrAction, lines: HrChange[], actorId = who.of.owner.id) =>
    prisma.$transaction((tx) => recordHrChange(tx, { id: actorId, companyId: who.of.companyId }, { action, employeeId: who.id, changes: lines }));

  /** Who stands for HR. Until somebody is named it is the Owner. */
  const standsForHr = ({ of, userId }: Worker) =>
    prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key: 'HR_CONTACT', value: userId, validFrom: parseDay('2026-12-01'), reason: 'Named', setById: of.owner.id } });

  const run = async (time: string) => {
    clock(time);
    await TenantContext.runWithSystemAccess(() => waiting.run());
  };
  const bell = async (userId: string) => (await prisma.notification.findMany({ where: { userId, type: 'HR_WAITING' }, orderBy: { createdAt: 'asc' } })).map(({ message, deepLink, isRead }) => [message, deepLink, isRead]);
  /** Who was rung since the last time, with what their notice says now. */
  const rung = async () => {
    const ids = rings.splice(0);
    const rows = new Map((await prisma.notification.findMany({ where: { id: { in: ids.flat() } }, select: { id: true, userId: true, type: true, message: true } })).map((row) => [row.id, row]));
    return ids.map((of) => of.map((id) => rows.get(id)).map((row) => [row?.userId, row?.type, row?.message]));
  };
  const mailed = async () => {
    const sent = mails.splice(0);
    const names = new Map((await prisma.user.findMany({ where: { id: { in: users } } })).map(({ email, name }) => [email, name]));
    return sent.map(({ to, subject }) => [names.get(to), subject.split(' – ')[0]]).sort();
  };
  const listOf = (who: Worker) => as(who.of, () => notices.list(...appOf(who)));
  /** Everybody here got their shift at the start, and is told of it. */
  const withoutShift = async (who: Worker) => (await listOf(who)).filter(({ kind }) => kind !== 'SHIFT_CHANGED');
  const seen = async (who: Worker) => (await listOf(who)).map(({ title, about }) => (about ? `${title} | ${about}` : title));
  const opens = (who: Worker, id: string) => as(who.of, () => notices.markOpened(...appOf(who), id));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const isEnabled = async (companyId: string, feature: string) => !off.has(`${companyId} ${feature}`);
    const flags = { isEnabled, companyFilter: async () => ({ in: companies.filter((id) => !off.has(`${id} hr-messages`)) }) } as unknown as FeatureFlagsService;
    const mailer = {
      isConfigured: () => true,
      sendPlatformMail: async (args: PlatformMailArgs) => {
        if (isMailBroken) throw new Error('the mail server is away');
        mails.push(args);
      },
    } as unknown as MailService;
    const audit = new AuditService(prisma);
    const hrOffice = new HrOffice(flags);
    const me = new MeService(prisma, new StaffPhonesService(prisma, audit));
    const approvals = new ApprovalsService(prisma, hrOffice, flags, new NoticePeopleService(prisma, audit, hrOffice));
    punches = new PunchesService(prisma, flags, me, { isOn: async () => false } as never);
    mine = new MyCorrectionsService(prisma, flags, me);
    changes = new AttendanceChangesService(prisma, audit, hrOffice);
    shops = new HrShopsService(prisma, audit);
    shifts = new ShiftsService(prisma, audit);
    roster = new RosterService(prisma, audit, hrOffice);
    employees = new EmployeesService(prisma, {} as never, audit, hrOffice, { isNeeded: async () => false } as never);
    const push = { queueFor: async (ids: string[]) => { rings.push(ids); } } as unknown as PushService;
    waiting = new HrWaitingService(prisma, flags, approvals, push, mailer, { get: () => undefined } as unknown as ConfigService);
    notices = new MyNoticesService(prisma, flags, me, new MyAttendanceService(prisma, flags, me));
  });
  beforeEach(() => {
    // The job works for every company, so the others of this file are switched off.
    companies.forEach((id) => off.add(`${id} hr-messages`));
    mails.length = 0;
    rings.length = 0;
    isMailBroken = false;
    clock('23 08:00');
  });
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('what waits', () => {
    it('tells HR within a minute of a request, behind the bell once, and by email in the morning', async () => {
      const of = await company();
      const [meena, asha] = [await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-23' }), await worker(of, 'Asha', { joiningDate: '2026-12-22' })];
      await standsForHr(meena);
      await works(asha, ['22']);
      await run('23 08:10');
      expect([await bell(meena.userId), await bell(of.owner.id), await mailed()]).toEqual([[], [], []]);

      clock('23 08:11');
      await ask(asha, '22');
      await run('23 08:12');
      expect(await bell(meena.userId)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);
      // It waits for HR, so the Owner is not asked.
      expect(await bell(of.owner.id)).toEqual([]);
      expect(await mailed()).toEqual([]);

      await run('23 08:13');
      await run('23 09:01');
      await run('23 09:20');
      expect(await bell(meena.userId)).toHaveLength(1);
      expect(await mailed()).toEqual([['Meena', 'This waits for you in HR']]);
    });

    it('tells the Owner too while nobody is named for HR, because the request waits for them; without leave nobody has it alone', async () => {
      const told = async ({ hasLeave }: { hasLeave: boolean }) => {
        const of = await company();
        if (!hasLeave) off.add(`${of.companyId} hr-leave`);
        const meena = await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-23' });
        const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
        await works(asha, ['22']);
        clock('23 08:30');
        await ask(asha, '22');
        await run('23 08:31');
        off.add(`${of.companyId} hr-messages`);
        return [(await bell(meena.userId)).length, (await bell(of.owner.id)).length];
      };
      expect(await told({ hasLeave: true })).toEqual([1, 1]);
      expect(await told({ hasLeave: false })).toEqual([1, 0]);
    });

    it('has no name in the email, and sends it as private mail', async () => {
      const of = await company();
      await standsForHr(await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-23' }));
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      clock('23 08:30');
      await ask(asha, '22');
      await run('23 09:00');
      expect(mails).toHaveLength(1);
      expect(mails[0]).toMatchObject({ template: 'hr_waiting', sensitive: true, companyId: of.companyId });
      expect(mails[0].text).toContain('1 request for a correction');
      expect(`${mails[0].text}${mails[0].html}`).not.toMatch(/Asha|empty/);
    });

    it('asks the Owner at once about a request of HR itself, which HR does not see as theirs', async () => {
      const of = await company();
      const meena = await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-22' });
      await works(meena, ['22']);
      await run('22 19:00');
      clock('22 20:00');
      await ask(meena, '22');
      await run('22 20:01');
      expect(await bell(of.owner.id)).toEqual([['1 request for a correction.', '/hr/approvals?for=owner', false]]);
      expect(await bell(meena.userId)).toEqual([]);
      expect(await mailed()).toEqual([['The Owner', 'A request in HR waits for you']]);
      await run('22 20:20');
      expect(await mailed()).toEqual([]);
      await run('23 09:00');
      expect(await mailed()).toEqual([['The Owner', 'Only you can decide this in HR']]);
    });

    it('tells the Owner of everything while nobody works for HR', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      clock('22 20:00');
      await ask(asha, '22');
      await run('22 20:01');
      expect(await bell(of.owner.id)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);
      expect(await mailed()).toEqual([]);
    });

    it('tells of a missed half when the shift is over, also after something that came later than the check-out', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-21' }), await worker(of, 'Bala', { joiningDate: '2026-12-22' })];
      await works(asha, ['21']);
      await tap(bala, '22 08:55');
      await tap(bala, '22 13:30', { kind: 'OUT' });
      clock('22 15:00');
      await ask(asha, '21');
      await run('22 15:01');
      await prisma.notification.updateMany({ where: { userId: of.owner.id, type: 'HR_WAITING' }, data: { isRead: true } });
      await run('22 17:50');
      expect(await bell(of.owner.id)).toHaveLength(1);
      await run('22 18:20');
      expect(await bell(of.owner.id)).toEqual([['1 request for a correction.', '/hr/approvals', true], [expect.stringMatching(/1 request for a correction and 1 /), '/hr/approvals', false]]);
    });

    it('keeps one unread notice with everything, and takes it away when nothing waits any more', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await works(asha, ['21', '22']);
      clock('23 08:01');
      const first = await ask(asha, '21');
      await run('23 08:02');
      clock('23 08:03');
      const second = await ask(asha, '22');
      await run('23 08:04');
      expect(await bell(of.owner.id)).toEqual([['2 requests for a correction.', '/hr/approvals', false]]);

      await say(of, first.id, 'REJECTED');
      await run('23 08:20');
      expect(await bell(of.owner.id)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);
      await say(of, second.id, 'REJECTED');
      await run('23 08:40');
      expect(await bell(of.owner.id)).toEqual([]);
      await run('23 09:05');
      expect(await mailed()).toEqual([]);
    });

    it('rings once for each new thing, with a notice that is there, and not when one is only rewritten or taken away', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await works(asha, ['21', '22']);
      const notice = (message: string) => [[of.owner.id, 'HR_WAITING', message]];
      clock('23 08:01');
      const first = await ask(asha, '21');
      await run('23 08:02');
      expect(await rung()).toEqual([notice('1 request for a correction.')]);
      // Nothing new.
      await run('23 08:20');
      expect(await rung()).toEqual([]);

      clock('23 08:21');
      const second = await ask(asha, '22');
      await run('23 08:22');
      expect(await rung()).toEqual([notice('2 requests for a correction.')]);

      await say(of, first.id, 'REJECTED');
      await run('23 08:40');
      expect(await bell(of.owner.id)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);
      await say(of, second.id, 'REJECTED');
      await run('23 08:56');
      expect(await bell(of.owner.id)).toEqual([]);
      expect(await rung()).toEqual([]);
    });

    it('looks once more before the phones ring in the morning, and takes away what was decided in the night', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      clock('22 22:00');
      const { id } = await ask(asha, '22');
      await run('22 22:01');
      await run('23 06:50');
      clock('23 06:51');
      await say(of, id, 'REJECTED');
      await run('23 06:52');
      expect(await bell(of.owner.id)).toHaveLength(1);
      await run('23 06:59');
      expect(await bell(of.owner.id)).toEqual([]);
    });

    it('rings only for the one who is told behind the bell', async () => {
      const of = await company();
      const [meena, asha] = [await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-22' }), await worker(of, 'Asha', { joiningDate: '2026-12-22' })];
      await standsForHr(meena);
      await works(asha, ['22']);
      await works(meena, ['22']);
      clock('23 08:11');
      await ask(asha, '22');
      await run('23 08:12');
      expect((await rung()).flat().map(([userId]) => userId)).toEqual([meena.userId]);
      clock('23 08:13');
      await ask(meena, '22');
      await run('23 08:14');
      expect((await rung()).flat().map(([userId]) => userId)).toEqual([of.owner.id]);
    });

    it('leaves what was read, and puts a new one beside it', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await works(asha, ['21', '22']);
      clock('23 08:01');
      await ask(asha, '21');
      await run('23 08:02');
      await prisma.notification.updateMany({ where: { userId: of.owner.id, type: 'HR_WAITING' }, data: { isRead: true } });
      await run('23 08:20');
      expect(await bell(of.owner.id)).toHaveLength(1);
      clock('23 08:21');
      await ask(asha, '22');
      await run('23 08:22');
      expect((await bell(of.owner.id)).map(([message, , isRead]) => [message, isRead])).toEqual([['1 request for a correction.', true], ['2 requests for a correction.', false]]);
    });

    it('takes the unread notice away from somebody who no longer works for HR, and tells them again when they are back', async () => {
      const of = await company();
      const meena = await worker(of, 'Meena', { isHr: true, joiningDate: '2026-12-23' });
      await standsForHr(meena);
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      clock('23 08:01');
      await ask(asha, '22');
      await run('23 08:02');
      expect(await bell(meena.userId)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);

      const worksForHr = (isHr: boolean) => prisma.companyMembership.updateMany({ where: { userId: meena.userId, companyId: of.companyId }, data: { isHr } });
      await worksForHr(false);
      await run('23 08:20');
      expect(await bell(meena.userId)).toEqual([]);
      // The Owner has it now.
      expect(await bell(of.owner.id)).toHaveLength(1);
      await worksForHr(true);
      await run('23 08:40');
      expect(await bell(meena.userId)).toEqual([['1 request for a correction.', '/hr/approvals', false]]);
    });

    it('takes every unread notice away while attendance is off, and leaves what was read', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await works(asha, ['21', '22']);
      clock('23 08:01');
      await ask(asha, '21');
      await run('23 08:02');
      await prisma.notification.updateMany({ where: { userId: of.owner.id, type: 'HR_WAITING' }, data: { isRead: true } });
      clock('23 08:03');
      await ask(asha, '22');
      await run('23 08:04');
      expect((await bell(of.owner.id)).map(([, , isRead]) => isRead)).toEqual([true, false]);

      off.add(`${of.companyId} hr-attendance`);
      await run('23 08:05');
      expect((await bell(of.owner.id)).map(([, , isRead]) => isRead)).toEqual([true]);
      off.delete(`${of.companyId} hr-attendance`);
      await run('23 08:20');
      expect((await bell(of.owner.id)).map(([message, , isRead]) => [message, isRead])).toEqual([['1 request for a correction.', true], ['2 requests for a correction.', false]]);
    });

    it('tries the email again at the next look when the mail server is away', async () => {
      const of = await company();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      await ask(asha, '22');
      isMailBroken = true;
      await run('23 09:00');
      // On a slow machine the database warns too, of a query that took long.
      expect(warn.mock.calls.filter(([said]) => !String(said).includes('[slow-query]'))).toHaveLength(1);
      isMailBroken = false;
      await run('23 09:15');
      expect(await mailed()).toEqual([['The Owner', 'This waits for you in HR']]);
    });

    it('two servers at the same moment tell it once', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
      await works(asha, ['22']);
      await ask(asha, '22');
      await Promise.all([run('23 09:00'), run('23 09:00')]);
      expect([(await bell(of.owner.id)).length, (await mailed()).length]).toEqual([1, 1]);
    });

    it('tells nobody with the switch off, without attendance, or on an ended plan, and goes on after a company that fails', async () => {
      const [silent, without, ended, broken, good] = [await company(), await company(), await company(), await company(), await company()];
      for (const of of [silent, without, ended, broken, good]) {
        const asha = await worker(of, 'Asha', { joiningDate: '2026-12-22' });
        await works(asha, ['22']);
        await ask(asha, '22');
      }
      off.add(`${silent.companyId} hr-messages`);
      off.add(`${without.companyId} hr-attendance`);
      await prisma.company.update({ where: { id: ended.companyId }, data: { subscriptionStatus: SubscriptionStatus.EXPIRED } });
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const original = ApprovalsService.prototype.waitingIn;
      jest.spyOn(ApprovalsService.prototype, 'waitingIn').mockImplementation(function guarded(this: ApprovalsService, companyId, given) {
        return companyId === broken.companyId ? Promise.reject(new Error('no answer')) : original.call(this, companyId, given);
      });
      await run('23 08:40');
      expect(error).toHaveBeenCalledTimes(1);
      const told = await Promise.all([silent, without, ended, broken, good].map(async ({ owner }) => (await bell(owner.id)).length));
      expect(told).toEqual([0, 0, 0, 0, 1]);
    });
  });

  describe('the list in the HR app', () => {
    it('tells of an answer, of a rejected check-in and of a corrected day, with the newest first', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await works(asha, ['21', '22']);
      const punch = await tap(asha, '23 08:55', { location: AWAY });
      const { id } = await ask(asha, '22');
      clock('23 10:00');
      await say(of, id, 'REJECTED');
      clock('23 10:05');
      await as(of, (owner) => changes.decide(owner, { ids: [punch], verdict: 'REJECTED', reason: 'Not at the shop' }));
      clock('23 10:10');
      await as(of, (owner) => changes.correct(owner, { days: [{ employeeId: asha.id, date: '2026-12-21' }], change: { kind: 'RESULT', first: 'PRESENT', second: 'ABSENT' }, reason: 'Left at noon', preview: false }));

      const list = await withoutShift(asha);
      expect(list.map(({ title, about, target }) => [title, about, target])).toEqual([
        ['Your day was changed', 'Mon 21 Dec', { place: 'ATTENDANCE_DAY', id: '2026-12-21' }],
        ['Your check-in was rejected', 'Wed 23 Dec. Open the day to see why', { place: 'ATTENDANCE_DAY', id: '2026-12-23' }],
        ['Your correction was rejected', 'Tue 22 Dec', { place: 'CORRECTION', id }],
      ]);
      // The reasons are on the pages, not in the list.
      expect(JSON.stringify(list)).not.toMatch(/Not at the shop|Left at noon|Not on the list/);
    });

    it('tells of a day that was closed and of an absent one in the morning, and leads to the way to ask', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      await tap(asha, '21 09:10');
      clock('22 07:59');
      expect((await withoutShift(asha)).map(({ title, about }) => [title, about])).toEqual([['You checked in late', 'Mon 21 Dec']]);
      clock('22 08:00');
      expect((await withoutShift(asha))[0]).toMatchObject({ kind: 'DAY_CLOSED', target: { place: 'NEW_CORRECTION', id: '2026-12-21' }, isNew: true });
      clock('24 08:00');
      expect((await withoutShift(asha)).map(({ title, about }) => [title, about])).toEqual([
        ['You were marked absent', 'Tue 22 Dec. Not right? Ask for a correction'], ['Your day was closed automatically', 'Mon 21 Dec. Not right? Ask for a correction'], ['You checked in late', 'Mon 21 Dec'],
      ]);
      // Asked: now it leads to the request.
      const { id } = await ask(asha, '21');
      expect((await listOf(asha)).find(({ kind }) => kind === 'DAY_CLOSED')).toMatchObject({ about: 'Mon 21 Dec', target: { place: 'CORRECTION', id } });
    });

    it('tells of the record, the login and the shift, but nobody of what they did themselves or of others', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-23' }), await worker(of, 'Bala', { joiningDate: '2026-12-23' })];
      const night = (await as(of, (owner) => shifts.add(owner, { name: 'Night', starts: '22:00', ends: '06:00', restFrom: null, restTo: null, graceMinutes: 0 }))).id;
      await prisma.hrHistory.deleteMany({ where: { companyId: of.companyId } });
      clock('23 08:10');
      await wrote(asha, 'EMPLOYEE_CHANGED', [{ field: 'upiId', from: null, to: 'a@b' }]);
      clock('23 08:11');
      await wrote(asha, 'EMPLOYEE_CHANGED', [{ field: 'upiId', from: 'a@b', to: 'c@d' }], asha.userId);
      await wrote(bala, 'EMPLOYEE_CHANGED', [{ field: 'phone', from: '1', to: '2' }]);
      clock('23 08:12');
      await wrote(asha, 'LOGIN_CODE_SHOWN', []);
      clock('23 08:13');
      const times = { starts: '10:00', ends: '19:00', restFrom: null, restTo: null, graceMinutes: 0 };
      await as(of, (owner) => shifts.addVersion(owner, of.day, { ...times, validFrom: '2026-12-28' }));
      await as(of, (owner) => shifts.addVersion(owner, night, { ...times, starts: '21:00', ends: '05:00', validFrom: '2026-12-28' }));
      expect(await seen(asha)).toEqual(['The times of your shift were changed | From Mon 28 Dec', 'HR made a sign-in code for you | Did you not ask for it? Tell HR now', 'Your bank details were changed | Not right? Tell HR now']);
      expect(await seen(bala)).toEqual(['The times of your shift were changed | From Mon 28 Dec', 'Your mobile number was changed | Not right? Tell HR now']);
    });

    it('tells of a second phone, not of the first', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-23' });
      expect(await seen(asha)).toEqual(['Your shift or weekly off was changed']);
      const other = { ...asha, device: `phone-${tag}-${++seq}` };
      await prisma.session.create({ data: { userId: asha.userId, refreshHash: 'x', client: 'hr-app', deviceId: other.device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
      clock('23 09:30');
      expect((await seen(other))[0]).toBe('Your login was used on a new phone | Was it not you? Tell HR now');
    });

    it('remembers what was opened, for this person only, and keeps nothing for an unknown one', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-23' }), await worker(of, 'Bala', { joiningDate: '2026-12-23' })];
      const [notice] = await listOf(asha);
      expect(notice.isNew).toBe(true);
      await opens(bala, notice.id);
      await opens(asha, 'x'.repeat(500));
      expect(await prisma.hrOpenedNotice.count({ where: { companyId: of.companyId } })).toBe(0);
      await Promise.all([opens(asha, notice.id), opens(asha, notice.id)]);
      expect((await listOf(asha)).map(({ isNew }) => isNew)).toEqual([false]);
      expect((await listOf(bala)).map(({ isNew }) => isNew)).toEqual([true]);
    });

    it('keeps the switches of each person, sent once or twice, and the list still shows everything', async () => {
      const of = await company();
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-23' }), await worker(of, 'Bala', { joiningDate: '2026-12-23' })];
      const choices = new NotificationChoicesService(prisma, new MeService(prisma, new StaffPhonesService(prisma, new AuditService(prisma))));
      const ofThem = async (who: Worker) => (await as(who.of, () => choices.get(...appOf(who)))).on;
      const turn = async (who: Worker, topic: string, on: boolean) => (await as(who.of, () => choices.choose(...appOf(who), topic, on))).on;
      expect(await ofThem(asha)).toEqual(['APPROVALS', 'ATTENDANCE', 'PAYSLIPS', 'GENERAL']);
      expect(await turn(asha, 'GENERAL', false)).toEqual(['APPROVALS', 'ATTENDANCE', 'PAYSLIPS']);
      expect(await turn(asha, 'GENERAL', false)).toEqual(['APPROVALS', 'ATTENDANCE', 'PAYSLIPS']);
      expect(await ofThem(asha)).toEqual(['APPROVALS', 'ATTENDANCE', 'PAYSLIPS']);
      expect(await ofThem(bala)).toHaveLength(4);
      clock('24 12:00');
      await wrote(asha, 'LEAVE_DAYS_ADJUSTED', [{ field: 'days', from: '10', to: '12' }]);
      expect((await listOf(asha)).map(({ kind }) => kind)).toContain('LEAVE_BALANCE');
      await expect(turn(asha, 'general', true)).rejects.toMatchObject({ response: { details: { field: 'topic' } } });
      expect(await turn(asha, 'GENERAL', true)).toHaveLength(4);
      expect(await turn(asha, 'GENERAL', true)).toHaveLength(4);
      expect(await prisma.hrSilentTopic.count({ where: { companyId: of.companyId } })).toBe(0);
      await turn(asha, 'PAYSLIPS', false);
      const other = await company();
      expect(await as(other, () => prisma.hrSilentTopic.count())).toBe(0);
    });

    it('keeps each company to itself', async () => {
      const [of, other] = [await company(), await company()];
      const [asha, bala] = [await worker(of, 'Asha', { joiningDate: '2026-12-22' }), await worker(other, 'Bala', { joiningDate: '2026-12-22' })];
      await works(asha, ['22']);
      await ask(asha, '22');
      await run('23 08:10');
      expect([(await bell(of.owner.id)).length, (await bell(other.owner.id)).length]).toEqual([1, 0]);

      const [notice] = await listOf(asha);
      await opens(bala, notice.id);
      await opens(asha, notice.id);
      expect((await listOf(bala)).map(({ id }) => id)).not.toContain(notice.id);
      const seenBy = (who: Company) => as(who, async () => [await prisma.hrOpenedNotice.count(), await prisma.hrWaitingMessage.findMany({ select: { companyId: true } })]);
      expect(await seenBy(of)).toEqual([1, [{ companyId: of.companyId }]]);
      expect(await seenBy(other)).toEqual([0, [{ companyId: other.companyId }]]);
    });

    it('goes 30 days back, and what was opened is forgotten later', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-23' });
      const [notice] = await listOf(asha);
      await opens(asha, notice.id);
      at(new Date('2027-01-21T12:00:00Z'));
      expect((await listOf(asha)).some(({ id }) => id === notice.id)).toBe(true);
      at(new Date('2027-01-23T12:00:00Z'));
      expect((await listOf(asha)).some(({ id }) => id === notice.id)).toBe(false);
      await prisma.hrOpenedNotice.updateMany({ where: { employeeId: asha.id }, data: { openedAt: new Date('2026-09-01') } });
      await run('24 08:00');
      expect(await prisma.hrOpenedNotice.count({ where: { employeeId: asha.id } })).toBe(0);
    });

    it('says when the company has it switched off, and leaves out the days without attendance', async () => {
      const of = await company();
      const asha = await worker(of, 'Asha', { joiningDate: '2026-12-21' });
      clock('24 08:00');
      expect((await seen(asha)).length).toBeGreaterThan(1);
      off.add(`${of.companyId} hr-attendance`);
      expect(await seen(asha)).toEqual(['Your shift or weekly off was changed']);
      off.add(`${of.companyId} hr-messages`);
      const code = await listOf(asha).then(() => 'done', (error: HttpException) => (error.getResponse() as { code: string }).code);
      expect(code).toBe('MESSAGES_OFF');
    });
  });
});
