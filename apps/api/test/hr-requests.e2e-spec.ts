import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { Client } from 'pg';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import type { DecidedDto, ListApprovalsDto } from '../src/modules/attendance/approvals.dto';
import { ApprovalsService, type Approval, type ApprovalsPage } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { MeService } from '../src/modules/attendance/me.service';
import { MyAttendanceService } from '../src/modules/attendance/my-attendance.service';
import { MyCorrectionsService } from '../src/modules/attendance/my-corrections.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import { DecideRequestsService } from '../src/modules/hr-leave/decide-requests.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveDecisionsService } from '../src/modules/hr-leave/leave-decisions.service';
import { LeaveListsService } from '../src/modules/hr-leave/leave-lists.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import type { SendLeaveDto } from '../src/modules/hr-leave/my-leave.dto';
import { MyLeaveService } from '../src/modules/hr-leave/my-leave.service';
import { pickAgain } from '../src/modules/hr-leave/request-moves';
import { RequestUpkeepService } from '../src/modules/hr-leave/request-upkeep.service';
import { teamApprovals } from '../src/modules/hr-leave/team-approvals';
import { TeamService } from '../src/modules/hr-leave/team.service';
import { HrWaitingService } from '../src/modules/hr-messages/hr-waiting.service';
import { MyNoticesService } from '../src/modules/hr-messages/my-notices.service';
import { PermissionDecisionsService } from '../src/modules/hr-permission/permission-decisions.service';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = join(__dirname, '../prisma/migrations');
const migration = (name: string) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8');

/** Requests of staff on a real database: who has them, who decides, and what becomes of them. Who comes next by which rule: request-turn.spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Requests of staff (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let mine: MyLeaveService;
  let corrections: MyCorrectionsService;
  let team: TeamService;
  let requests: LeaveRequestsService;
  let decideMany: DecideRequestsService;
  let lists: LeaveListsService;
  let approvals: ApprovalsService;
  let changes: AttendanceChangesService;
  let upkeep: RequestUpkeepService;
  let types: LeaveTypesService;
  let balances: LeaveBalancesService;
  let opening: LeaveOpeningService;
  let roster: RosterService;
  let jobs: HrJobService;
  let employees: EmployeesService;
  let history: HrHistoryService;
  let messages: HrWaitingService;
  let notices: MyNoticesService;
  /** The one company that the messages look at. */
  let told: string | null = null;
  /** The subjects of the emails that were sent. */
  const mails: string[] = [];
  let roles: Record<string, string>;
  /** Companies without the switch hr-leave. */
  const withoutLeave = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Person = { of: Company; id: string; userId: string; name: string; user: RequestUser; device: string };
  type Company = { companyId: string; shop: string; shift: string; owner: RequestUser };
  /** Arun reports to Ravi, who reports to Meena. Hema works for HR and stands for it. */
  type Office = { of: Company; arun: Person; ravi: Person; meena: Person; hema: Person };
  const RIGHTS = ['employee:read', 'employee:write'];

  async function login(name: string, companyId: string, role: RoleName, more: Partial<Prisma.CompanyMembershipUncheckedCreateInput> = {}): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `rq-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role], ...more } });
    return id;
  }
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `RQ${tag}${n}`, companyName: `Requests ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `RQ-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `rq-${tag.toLowerCase()}-s${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { shopId: shop, companyId, attendanceFrom: parseDay('2026-12-21') } as never });
    const { id: shift } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const owner = { id: await login('The Owner', companyId, RoleName.OWNER), email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: RIGHTS } as RequestUser;
    const of = { companyId, shop, shift, owner };
    await setting(of, 'LEAVE_FROM', '2026-11-01');
    return of;
  }
  const setting = (of: Company, key: string, value: Prisma.InputJsonValue) => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: parseDay('2026-01-01'), reason: 'Test', setById: of.owner.id } });
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the steps. */
  const as = <T>(of: { companyId: string }, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** Somebody with the shift on every day but Sunday, signed in on their phone, with so many days of casual leave left in 2026. */
  async function hire(of: Company, name: string, { manager, left = 4.5, role = RoleName.STAFF, membership, ...more }: { manager?: Person; left?: number; role?: RoleName; membership?: Partial<Prisma.CompanyMembershipUncheckedCreateInput> } & Partial<Prisma.EmployeeUncheckedCreateInput> = {}): Promise<Person> {
    const userId = await login(name, of.companyId, role, membership);
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name, designation: `${name}'s work`, shopId: of.shop, userId, joiningDate: parseDay('2020-01-01'), reportsToId: manager?.id, ...more } });
    await as(of, () => roster.giveUsual(of.owner, { employeeIds: [id], shiftId: of.shift, weeklyOffs: [0], from: '2026-11-01', reason: 'Start' } as never));
    await as(of, async () => opening.set(of.owner, id, { days: [{ typeId: await typeOf(of, 'CASUAL'), days: left, was: null }] } as never));
    const device = `rq-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    const user = { id: userId, email: 'x@e2e.local', role, shopId: null, companyId: of.companyId, tenantShopIds: [], permissions: [], appDeviceId: device, ...(membership?.isHr && { isHr: true }), ...(membership?.ownEmployeeId && { ownEmployeeId: membership.ownEmployeeId }) } as unknown as RequestUser;
    return { of, id, userId, name, user, device };
  }
  async function office(settings: Record<string, Prisma.InputJsonValue> = {}): Promise<Office> {
    const of = await company();
    for (const [key, value] of Object.entries(settings)) await setting(of, key, value);
    const meena = await hire(of, 'Meena');
    const ravi = await hire(of, 'Ravi', { manager: meena });
    const arun = await hire(of, 'Arun', { manager: ravi });
    const hema = await hire(of, 'Hema', { membership: { isHr: true } });
    await setting(of, 'HR_CONTACT', hema.userId);
    return { of, arun, ravi, meena, hema };
  }
  /** The same person on the website. */
  const web = ({ user }: Person): RequestUser => ({ ...user, permissions: RIGHTS });
  const headers = ({ device }: Pick<Person, 'device'>) => ({ 'x-client': 'hr-app', 'x-device-id': device, 'x-device-name': 'Vivo Y18' });
  /** An Owner has no employee record here, and looks at the app on a phone of their own. */
  const ownerApp = ({ owner }: Company): Pick<Person, 'user' | 'device'> => ({ user: { ...owner, appDeviceId: 'owner-phone' } as RequestUser, device: 'owner-phone' });

  const typeOf = async (of: Company, kind: string) => (await as(of, () => types.list(of.owner))).find((type) => type.kind === kind && !type.archived)!.id;
  type Asked = Partial<SendLeaveDto> & { kind?: string };
  /** What the app sends. */
  const body = async (of: Company, { kind = 'CASUAL', from = '2026-12-28', to = from, part = 'WHOLE', ...more }: Asked = {}): Promise<SendLeaveDto> =>
    ({ typeId: await typeOf(of, kind), from, to, part, key: randomUUID(), reason: 'My sister marries', phoneTime: new Date().toISOString(), ...more }) as SendLeaveDto;
  const ask = async (who: Person, asked: Asked = {}) => { const sent = await body(who.of, asked); return as(who.of, () => mine.ask(who.user, headers(who), sent)); };
  const preview = async (who: Person, asked: Asked = {}) => { const { typeId, from, to, part } = await body(who.of, asked); return as(who.of, () => mine.preview(who.user, headers(who), { typeId, from, to, part })); };
  const own = (who: Person) => as(who.of, () => mine.list(who.user, headers(who)));
  const one = (who: Person, id: string) => as(who.of, () => mine.one(who.user, headers(who), id));
  const cancel = (who: Person, id: string) => as(who.of, () => mine.cancel(who.user, headers(who), id));
  type App = Pick<Person, 'user' | 'device'>;
  const inbox = (of: Company, who: App, tab: 'waiting' | 'decided' = 'waiting') => as(of, () => team.list(who.user, headers(who), { tab })).then(({ data }) => data);
  const opened = (of: Company, who: App, id: string) => as(of, () => team.one(who.user, headers(who), id));
  /** Decides with what the page shows, or with what is given. */
  const decide = async (of: Company, who: App, id: string, decision: 'APPROVED' | 'REJECTED' = 'APPROVED', more: { comment?: string; seen?: { days: number; unpaidDays: number } } = {}) => {
    const { count } = more.seen || decision === 'REJECTED' ? { count: null } : await opened(of, who, id);
    return as(of, () => team.decide(who.user, headers(who), id, { decision, ...(count && { seen: { days: count.days, unpaidDays: count.unpaidDays } }), ...(decision === 'REJECTED' && { comment: 'We need you' }), ...more }));
  };
  const onWebsite = (user: RequestUser, asked: { id: string; seen?: { days: number; unpaidDays: number } }[], decision: 'APPROVED' | 'REJECTED' = 'APPROVED', comment?: string) =>
    as({ companyId: user.companyId! }, () => decideMany.decide(user, { requests: asked, decision, comment }));
  const correct = (who: Person, day = '23') => as(who.of, () => corrections.ask(who.user, headers(who), { key: randomUUID(), date: `2026-12-${day}`, checkIn: '10:02', checkOut: '19:05', reason: 'The phone was empty' }));
  const myCorrections = (who: Person) => as(who.of, () => corrections.list(who.user, headers(who))).then(({ data }) => data);
  const waiting = (user: RequestUser, query: ListApprovalsDto = {}) => as({ companyId: user.companyId! }, () => approvals.list(user, { take: 100, ...query })) as Promise<ApprovalsPage<Approval>>;
  const asked = async (user: RequestUser, query: ListApprovalsDto = {}) => (await waiting(user, query)).data.filter(({ kind }) => kind === 'LEAVE' || kind === 'CORRECTION').map(({ kind, name, waitingFor, onlyOwner }) => `${kind} ${name}: ${waitingFor?.as} ${waitingFor?.name}${onlyOwner ? ', only the Owner' : ''}`);
  const row = (id: string) => prisma.hrRequest.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: [{ at: 'asc' }, { id: 'asc' }] } } });
  const left = async (who: Person) => (await as(who.of, () => balances.ofPerson(who.of.owner, who.id))).balances.find(({ kind }) => kind === 'CASUAL')!.left;
  const actionsOf = async (who: Person) => (await as(who.of, () => history.list(who.of.owner, { employeeId: who.id, kind: 'leave', take: 100 } as never))).data.map(({ action }) => action).filter((action) => action !== 'LEAVE_OPENING_SET').reverse();
  const look = (now = new Date()) => TenantContext.runWithSystemAccess(() => upkeep.run(now));

  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** By the clocks in India. */
  const on = (day: string, time = '10:00') => at(`${day}T${time}:00+05:30`);
  type Refused = { code?: string; message: string; details?: Record<string, unknown> };
  const refused = (work: Promise<unknown>) => work.then((): Refused & { status: number } => ({ status: 200, message: 'done' }), (error: HttpException) => {
    if (!error.getStatus) throw error;
    return { status: error.getStatus(), ...(error.getResponse() as Refused) };
  });
  const refusal = async (work: Promise<unknown>) => { const { status, code, details, message } = await refused(work); return status === 200 ? message : [status, code ?? details?.field].filter(Boolean).join(' '); };

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const isEnabled = async (companyId: string, feature: string) => feature !== 'hr-notice' && (feature !== 'hr-leave' || !withoutLeave.has(companyId));
    const flags = { isEnabled } as unknown as FeatureFlagsService;
    const hrOffice = new HrOffice(flags);
    const me = new MeService(prisma, new StaffPhonesService(prisma, audit));
    types = new LeaveTypesService(prisma, audit);
    balances = new LeaveBalancesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, balances);
    roster = new RosterService(prisma, audit, hrOffice);
    requests = new LeaveRequestsService(prisma, audit);
    lists = new LeaveListsService(prisma);
    changes = new AttendanceChangesService(prisma, audit, hrOffice);
    const decisions = new LeaveDecisionsService(prisma, audit, hrOffice);
    decideMany = new DecideRequestsService(prisma, flags, decisions, new PermissionDecisionsService(prisma, audit, hrOffice), changes);
    mine = new MyLeaveService(prisma, flags, me, requests);
    corrections = new MyCorrectionsService(prisma, flags, me);
    team = new TeamService(prisma, flags, me, decisions, new PermissionDecisionsService(prisma, audit, hrOffice), changes);
    approvals = new ApprovalsService(prisma, hrOffice, flags, new NoticePeopleService(prisma, audit, hrOffice));
    upkeep = new RequestUpkeepService(prisma, flags);
    jobs = new HrJobService(prisma, audit, hrOffice);
    employees = new EmployeesService(prisma, {} as never, audit, hrOffice, { isNeeded: async () => false } as never);
    history = new HrHistoryService(prisma, hrOffice);
    const mailer = { isConfigured: () => true, sendPlatformMail: async ({ subject }: { subject: string }) => { mails.push(subject.split(' – ')[0]); } };
    messages = new HrWaitingService(prisma, { isEnabled, companyFilter: async () => ({ in: told ? [told] : [] }) } as never, approvals, { queueFor: async () => undefined } as never, mailer as never, { get: () => undefined } as never);
    notices = new MyNoticesService(prisma, flags, me, new MyAttendanceService(prisma, flags, me));
  });
  beforeEach(() => { on('2026-12-24'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('asking for leave', () => {
    it('says first what it takes and who decides, and saves nothing', async () => {
      const { arun } = await office();
      expect(await preview(arun, { from: '2026-12-25', to: '2026-12-31' })).toEqual({
        days: 6, unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, nextYear: null, notCounted: [{ date: '2026-12-27', why: 'OFF', name: null }],
        work: null, enough: true, decides: { as: 'MANAGER', name: 'Ravi', designation: "Ravi's work" },
      });
      // Next year has days of its own, and half a day leaves the other half to work.
      expect(await preview(arun, { from: '2027-01-04', to: '2027-01-05' })).toMatchObject({ days: 2, unpaidDays: 0, balance: { now: 12, after: 10 } });
      expect(await preview(arun, { part: 'FIRST' })).toMatchObject({ days: 0.5, work: { from: '15:00', to: '19:00' } });
      expect(await preview(arun, { part: 'SECOND' })).toMatchObject({ days: 0.5, work: { from: '10:00', to: '15:00' } });
      expect(await prisma.hrRequest.count({ where: { employeeId: arun.id } })).toBe(0);
    });

    it('waits, takes nothing from the balance, and stands in the list', async () => {
      const { arun } = await office();
      const sent = await ask(arun, { from: '2026-12-28', to: '2026-12-29' });
      expect(sent).toMatchObject({
        from: '2026-12-28', to: '2026-12-29', part: 'WHOLE', status: 'WAITING', reason: 'My sister marries', type: { name: 'Casual leave' }, cancel: 'HERE', monthClosed: false,
        waitingFor: { as: 'MANAGER', name: 'Ravi' }, count: { days: 2, unpaidDays: 0, balance: { now: 4.5, after: 2.5 }, decides: { name: 'Ravi' } },
      });
      expect(await left(arun)).toBe(4.5);
      const { balances: shown, leaveYear, requests: listed } = await own(arun);
      expect([leaveYear, listed]).toEqual([{ from: '2026-01-01', to: '2026-12-31' }, [sent]]);
      expect(shown.find(({ kind }) => kind === 'CASUAL')).toMatchObject({ left: 4.5, comingLeave: 0, ask: true });
      expect((await one(arun, sent.id)).steps).toEqual([{ kind: 'SENT', at: expect.any(String), by: null, as: null, inPlaceOf: null, comment: null, days: null, before: null }]);
      expect(await prisma.hrLeaveDay.count({ where: { employeeId: arun.id } })).toBe(0);
    });

    it('the same key gives the same request, also twice at once and after it was decided; with other content it is refused', async () => {
      const { of, arun, ravi } = await office();
      const sent = await body(of);
      const send = (more: Partial<SendLeaveDto> = {}) => as(of, () => mine.ask(arun.user, headers(arun), { ...sent, ...more }));
      const [first, second] = await Promise.all([send(), send()]);
      expect(second.id).toBe(first.id);
      await decide(of, ravi, first.id);
      expect(await send()).toMatchObject({ id: first.id, status: 'APPROVED' });
      for (const more of [{ reason: 'Another' }, { to: '2026-12-29' }, { part: 'FIRST' as const }]) expect(await refusal(send(more))).toBe('409 KEY_USED');
      expect(await refusal(as(of, () => corrections.ask(arun.user, headers(arun), { key: sent.key, date: '2026-12-23', checkIn: '10:02', reason: 'x' })))).toBe('409 KEY_USED');
      expect(await prisma.hrRequest.count({ where: { employeeId: arun.id } })).toBe(1);
    });

    it('refuses what cannot be, in words to the person', async () => {
      const { of, arun } = await office();
      await prisma.employee.update({ where: { id: arun.id }, data: { exitDate: parseDay('2027-01-02') } });
      const why = async (more: Asked) => { const { status, code, details, message } = await refused(ask(arun, more)); return [status, code ?? details?.field, message]; };
      expect(await why({ from: '2027-01-04' })).toEqual([409, 'NOT_WORKING_THEN', 'You do not work here on 4 January 2027.']);
      expect(await why({ from: '2026-12-27' })).toEqual([409, 'NOTHING_TO_COUNT', 'These are all days off or holidays, so no leave is needed.']);
      expect(await why({ from: '2026-12-16' })).toEqual([409, 'TOO_FAR_BACK', 'You can ask for leave from 17 December 2026 on. Ask HR about an older day.']);
      expect(await why({ from: '2026-10-01' })).toEqual([400, 'from', expect.any(String)]);
      expect(await why({ from: '2026-12-29', to: '2026-12-28' })).toEqual([400, 'to', expect.any(String)]);
      expect(await why({ from: '2026-12-28', to: '2028-01-01' })).toEqual([400, 'to', expect.any(String)]);
      expect(await why({ from: '2026-12-28', to: '2026-12-29', part: 'FIRST' })).toEqual([400, 'part', expect.any(String)]);
      expect(await why({ phoneTime: 'yesterday' })).toEqual([400, 'phoneTime', expect.any(String)]);
      expect(await why({ typeId: randomUUID() })).toEqual([409, 'TYPE_NOT_OFFERED', expect.any(String)]);
      const { id } = await ask(arun, { from: '2026-12-28' });
      expect(await refused(ask(arun, { from: '2026-12-26', to: '2026-12-28' }))).toMatchObject({ code: 'OVERLAPS', message: 'You have already asked for leave on 28 December 2026.', details: { requestId: id, date: '2026-12-28' } });

      // A type that only HR records.
      const { id: only } = await prisma.hrLeaveType.create({ data: { companyId: of.companyId, kind: 'MATERNITY', name: 'Maternity leave', shortName: 'Maternity', versions: { create: { companyId: of.companyId, credit: 'NONE', days: 0, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: false, forWhom: [], onlyHr: true } } } as never });
      expect(await why({ typeId: only })).toEqual([409, 'TYPE_NOT_OFFERED', expect.any(String)]);
    });

    it('says the first day that can be asked for: that one is taken, and the day before is not', async () => {
      const { of, arun } = await office();
      const firstDay = async () => (await own(arun)).firstDay;
      const answers = async (...days: string[]) => { const all: string[] = []; for (const from of days) all.push(await refusal(preview(arun, { from }))); return all; };
      expect(await firstDay()).toBe('2026-12-17');
      expect(await answers('2026-12-16', '2026-12-17')).toEqual(['409 TOO_FAR_BACK', 'done']);
      // Somebody who joined since, and a company where leave is still to begin.
      await prisma.employee.update({ where: { id: arun.id }, data: { joiningDate: parseDay('2026-12-22') } });
      expect(await firstDay()).toBe('2026-12-22');
      expect(await answers('2026-12-21', '2026-12-22')).toEqual(['409 NOT_WORKING_THEN', 'done']);
      await prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId, key: 'LEAVE_FROM' }, data: { value: '2026-12-29' } });
      expect(await firstDay()).toBe('2026-12-29');
      expect(await answers('2026-12-28', '2026-12-29')).toEqual(['400 from', 'done']);
    });

    it('keeps the rules of the day it came: what the balance does not cover is refused when the company wants that', async () => {
      const { of, arun, ravi } = await office({ NOT_ENOUGH_LEAVE: 'REFUSE' });
      const much = { from: '2026-12-26', to: '2026-12-31' };
      expect(await preview(arun, much)).toMatchObject({ days: 5, unpaidDays: 0.5, enough: false });
      expect(await refusal(ask(arun, much))).toBe('409 NOT_ENOUGH_LEAVE');
      const { id } = await ask(arun, { from: '2026-12-28', to: '2026-12-31' });
      // Somebody took days in the meantime, and the company has changed its mind.
      await prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId, key: 'NOT_ENOUGH_LEAVE' }, data: { value: 'UNPAID' } });
      await as(of, async () => balances.addDays(of.owner, arun.id, { key: randomUUID(), typeId: await typeOf(of, 'CASUAL'), days: -2, day: '2026-12-24', reason: 'Counted wrong' } as never));
      expect((await one(arun, id)).count).toMatchObject({ days: 4, unpaidDays: 1.5, enough: false });
      expect(await refusal(decide(of, ravi, id))).toBe('409 NOT_ENOUGH_LEAVE');
    });

    it('sent later from a phone without internet: the time of the phone is shown, and the server counts from when it had it', async () => {
      const { arun } = await office();
      const { id } = await ask(arun, { phoneTime: '2026-12-22T09:00:00.000+05:30' });
      expect((await one(arun, id)).steps.map(({ kind, at: when }) => [kind, when.slice(0, 16)])).toEqual([['SENT', '2026-12-22T03:30'], ['COUNTED', '2026-12-24T04:30']]);
      expect(await row(id)).toMatchObject({ askedAt: new Date('2026-12-22T03:30:00Z'), waitingSince: expect.any(Date) });
      expect((await row(id)).waitingSince!.toISOString()).toMatch(/^2026-12-24T04:30/);
      // A clock that is wrong by more than a week, or ahead, says nothing.
      for (const [from, phoneTime] of [['2026-12-29', '2026-12-16T09:00:00.000+05:30'], ['2026-12-30', '2026-12-25T09:00:00.000+05:30']]) {
        expect((await one(arun, (await ask(arun, { from, phoneTime })).id)).steps.map(({ kind, at: when }) => [kind, when.slice(0, 10)])).toEqual([['SENT', '2026-12-24']]);
      }
    });

    it('an Owner decides at once, and somebody who works for HR asks the Owner, also for days until today', async () => {
      const { of, hema } = await office();
      const olga = await hire(of, 'Olga', { role: RoleName.OWNER });
      expect(await preview(olga)).toMatchObject({ decides: null });
      expect(await ask(olga)).toMatchObject({ status: 'APPROVED', waitingFor: null, reason: 'My sister marries' });
      expect(await actionsOf(olga)).toEqual(['LEAVE_RECORDED']);
      const { id, waitingFor } = await ask(hema, { from: '2026-12-24' });
      expect(waitingFor).toMatchObject({ as: 'OWNER' });
      expect(await onWebsite(web(hema), [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 0, results: [{ code: 'OWN_RECORD' }] });
      expect(await onWebsite(of.owner, [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 1 });
    });

    it('needs the switch, the first day of leave, an employee and the own phone', async () => {
      const { of, arun } = await office();
      expect(await refusal(as(of, () => mine.list(arun.user, headers({ device: 'another' }))))).toMatch(/^400/);
      withoutLeave.add(of.companyId);
      expect([await refusal(own(arun)), await refusal(inbox(of, arun))]).toEqual(['403 LEAVE_OFF', '403 LEAVE_OFF']);
      withoutLeave.delete(of.companyId);
      await prisma.hrCompanyRule.deleteMany({ where: { companyId: of.companyId, key: 'LEAVE_FROM' } });
      expect(await refusal(own(arun))).toBe('403 LEAVE_OFF');
      const stranger = { ...ownerApp(of), of } as unknown as Person;
      expect(await refusal(own(stranger))).toBe('403 NOT_AN_EMPLOYEE');
    });

    it('everybody sees and cancels only their own', async () => {
      const [{ arun, ravi }, other] = [await office(), await office()];
      const { id } = await ask(arun);
      for (const who of [ravi, other.arun]) {
        expect((await own(who)).requests).toEqual([]);
        expect([await refusal(one(who, id)), await refusal(cancel(who, id))]).toEqual(['404 REQUEST_NOT_FOUND', '404 REQUEST_NOT_FOUND']);
      }
    });
  });

  describe('taking back and cancelling', () => {
    it('while it waits at any time, and a second time gives the same answer', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun, { from: '2026-12-23' });
      const back = await cancel(arun, id);
      expect(back).toMatchObject({ status: 'CANCELLED', waitingFor: null, cancel: 'NONE', count: { days: 1, balance: null } });
      expect(await cancel(arun, id)).toEqual(back);
      expect((await one(arun, id)).steps.map(({ kind, by }) => [kind, by])).toEqual([['SENT', null], ['CANCELLED', null]]);
      expect(await refused(decide(of, ravi, id, 'APPROVED', { seen: { days: 1, unpaidDays: 0 } }))).toMatchObject({ code: 'ALREADY_DECIDED', details: { status: 'CANCELLED' } });
      expect(await inbox(of, ravi, 'decided')).toMatchObject([{ id, decided: { status: 'CANCELLED', by: null, byYou: false } }]);
      // The days are free again.
      expect(await refusal(ask(arun, { from: '2026-12-23' }))).toBe('done');
    });

    it('approved leave until the day before it starts, and the days come back', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun, { from: '2026-12-28', to: '2026-12-29' });
      await decide(of, ravi, id);
      expect([await left(arun), (await one(arun, id)).cancel]).toEqual([2.5, 'HERE']);
      on('2026-12-28', '00:05');
      expect((await one(arun, id)).cancel).toBe('ASK_HR');
      expect(await refusal(cancel(arun, id))).toBe('409 ASK_HR');
      on('2026-12-27', '23:50');
      const twice = await Promise.all([cancel(arun, id), cancel(arun, id)]);
      expect(twice).toMatchObject(Array(2).fill({ status: 'CANCELLED', count: { days: 2, unpaidDays: 0 } }));
      expect(await left(arun)).toBe(4.5);
      expect(await actionsOf(arun)).toEqual(['LEAVE_APPROVED', 'LEAVE_CANCELLED']);
    });

    it('not what was rejected', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun);
      await decide(of, ravi, id, 'REJECTED');
      expect(await refused(cancel(arun, id))).toMatchObject({ code: 'ALREADY_DECIDED', details: { status: 'REJECTED', by: 'Ravi' } });
      expect(await one(arun, id)).toMatchObject({ status: 'REJECTED', cancel: 'NONE', count: { days: 1 }, steps: [{ kind: 'SENT' }, { kind: 'REJECTED', by: 'Ravi', as: 'MANAGER', comment: 'We need you' }] });
    });
  });

  describe('deciding', () => {
    it('the manager sees the request with its count, who is away and what was before, and a yes takes the days', async () => {
      const { of, arun, ravi, meena } = await office();
      const bala = await hire(of, 'Bala', { manager: ravi });
      await as(of, async () => requests.record(of.owner, { key: randomUUID(), employeeIds: [bala.id], typeId: await typeOf(of, 'SICK'), from: '2026-12-29', to: '2026-12-29', part: 'FIRST', reason: 'Fever' } as never));
      const { id } = await ask(arun, { from: '2026-12-28', to: '2026-12-29' });
      expect(await inbox(of, meena)).toEqual([]);
      expect(await inbox(of, ravi)).toMatchObject([{ id, kind: 'LEAVE', name: 'Arun', isYours: true, yourAnswer: null, decided: null, waitingFor: { as: 'MANAGER', name: 'Ravi' }, leave: { type: { name: 'Casual leave' }, days: 2, unpaidDays: 0 }, correction: null }]);
      const seen = await opened(of, ravi, id);
      expect(seen).toMatchObject({ reason: 'My sister marries', noticeUntil: null, changedSinceSent: false, count: { days: 2, balance: { now: 4.5, after: 2.5 } }, away: [{ date: '2026-12-29', people: [{ name: 'Bala', part: 'FIRST' }] }], past: [], day: null });
      expect(JSON.stringify(seen.away)).not.toMatch(/sick|fever/i);

      expect(await decide(of, ravi, id)).toMatchObject({ status: 'APPROVED', isYours: false, yourAnswer: 'APPROVED', decided: { status: 'APPROVED', by: 'Ravi', as: 'MANAGER', byYou: true, inPlaceOfYou: false } });
      expect([await left(arun), await actionsOf(arun)]).toEqual([2.5, ['LEAVE_APPROVED']]);
      expect(await one(arun, id)).toMatchObject({ status: 'APPROVED', waitingFor: null, count: { days: 2, balance: { now: 4.5, after: 2.5 }, decides: null }, steps: [{ kind: 'SENT' }, { kind: 'APPROVED', by: 'Ravi', as: 'MANAGER', inPlaceOf: null }] });
      expect(await inbox(of, ravi)).toEqual([]);
      expect((await inbox(of, ravi, 'decided')).map((line) => line.id)).toEqual([id]);
      // What Arun asked for before, without its type.
      const next = await ask(arun, { from: '2026-12-30' });
      expect((await opened(of, ravi, next.id)).past).toEqual([{ from: '2026-12-28', to: '2026-12-29', part: 'WHOLE', days: 2, status: 'APPROVED' }]);
    });

    it('a request of somebody who got the HR role since has no button for the manager any more', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun);
      expect(await inbox(of, ravi)).toMatchObject([{ id, isYours: true }]);
      await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, userId: arun.user.id }, data: { isHr: true } });
      expect(await inbox(of, ravi)).toMatchObject([{ id, isYours: false }]);
      expect(await opened(of, ravi, id)).toMatchObject({ isYours: false });
      expect(await refusal(decide(of, ravi, id))).not.toBe('done');
    });

    it('a no needs a reason and takes nothing', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun);
      expect(await refusal(decide(of, ravi, id, 'REJECTED', { comment: undefined }))).toBe('400 comment');
      expect(await refusal(as(of, () => team.decide(ravi.user, headers(ravi), id, { decision: 'APPROVED' })))).toBe('400 seen');
      await decide(of, ravi, id, 'REJECTED');
      expect([await left(arun), await actionsOf(arun)]).toEqual([4.5, ['LEAVE_REJECTED']]);
    });

    it('counts again: another number than was seen decides nothing', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun, { from: '2026-12-28', to: '2026-12-29' });
      await as(of, () => roster.changeDays(of.owner, { employeeIds: [arun.id], from: '2026-12-29', to: '2026-12-29', change: 'OFF', reason: 'Closed' } as never));
      expect(await refused(decide(of, ravi, id, 'APPROVED', { seen: { days: 2, unpaidDays: 0 } }))).toMatchObject({ code: 'COUNT_CHANGED', details: { count: { days: 1, unpaidDays: 0 } } });
      expect((await row(id)).status).toBe('WAITING');
      expect(await opened(of, ravi, id)).toMatchObject({ changedSinceSent: true, count: { days: 1 } });
      expect(await decide(of, ravi, id)).toMatchObject({ status: 'APPROVED', leave: { days: 1 } });
    });

    it('HR sees all of a request also after they have decided it in the app', async () => {
      const { of, hema } = await office();
      const bala = await hire(of, 'Bala', { status: 'ON_NOTICE', exitDate: parseDay('2027-01-31') });
      const { id } = await ask(bala);
      expect(await decide(of, hema, id)).toMatchObject({ status: 'APPROVED', noticeUntil: '2027-01-31', count: { balance: { now: 4.5 } } });
    });

    it('HR in place of the manager: it is final, and the manager can open it and hears who it was', async () => {
      const { of, arun, ravi, hema } = await office({ DECIDES_LEAVE: 'MANAGER_THEN_HR' });
      const { id } = await ask(arun);
      expect(await onWebsite(web(hema), [{ id, seen: { days: 1, unpaidDays: 0 } }])).toEqual({ done: 1, results: [{ id, kind: 'LEAVE', employeeId: arun.id, name: 'Arun', ok: true, code: null, problem: null, details: null }] });
      expect((await one(arun, id)).steps[1]).toMatchObject({ kind: 'APPROVED', by: 'Hema', as: 'HR', inPlaceOf: 'Ravi' });
      expect(await refused(decide(of, ravi, id, 'APPROVED', { seen: { days: 1, unpaidDays: 0 } }))).toMatchObject({ code: 'ALREADY_DECIDED', message: 'This request is approved already, by Hema.', details: { status: 'APPROVED', by: 'Hema', inPlaceOf: 'Ravi' } });
      expect(await opened(of, ravi, id)).toMatchObject({ decided: { by: 'Hema', inPlaceOfYou: true, byYou: false } });
    });

    it('a manager and HR at the same moment: one of them decides, and the other hears who and when', async () => {
      const { of, arun, ravi, hema } = await office();
      const { id } = await ask(arun);
      const seen = { days: 1, unpaidDays: 0 };
      const [byRavi, byHema] = await Promise.all([refused(decide(of, ravi, id, 'APPROVED', { seen })), onWebsite(web(hema), [{ id, seen }], 'REJECTED', 'Not now')]);
      const [line] = byHema.results;
      expect([byRavi.status === 200, line.ok].filter(Boolean)).toHaveLength(1);
      const lost = line.ok ? byRavi : line;
      expect(lost).toMatchObject({ code: 'ALREADY_DECIDED', details: { by: line.ok ? 'Hema' : 'Ravi', at: expect.any(String) } });
      expect((await row(id)).steps.filter(({ kind }) => kind === 'APPROVED' || kind === 'REJECTED')).toHaveLength(1);
      expect(await prisma.hrLeaveDay.count({ where: { requestId: id } })).toBe(line.ok ? 0 : 2);
    });

    it('where HR comes after the manager, the first yes hands it on and takes nothing yet', async () => {
      const { of, arun, ravi, hema } = await office({ DECIDES_LEAVE: 'MANAGER_THEN_HR' });
      const { id } = await ask(arun);
      on('2026-12-25');
      expect(await decide(of, ravi, id)).toMatchObject({ status: 'WAITING', yourAnswer: 'APPROVED', isYours: false, waitingFor: { as: 'HR', name: 'Hema' } });
      expect(await left(arun)).toBe(4.5);
      expect((await row(id)).waitingSince!.toISOString()).toMatch(/^2026-12-25/);
      expect(await refused(decide(of, ravi, id, 'APPROVED', { seen: { days: 1, unpaidDays: 0 } }))).toMatchObject({ code: 'MOVED_ON', details: { decides: { as: 'HR', name: 'Hema' } } });
      expect(await inbox(of, ravi, 'decided')).toMatchObject([{ id, status: 'WAITING', yourAnswer: 'APPROVED' }]);
      expect(await onWebsite(web(hema), [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 1 });
      expect((await one(arun, id)).steps.map(({ kind, by, as: role }) => [kind, by, role])).toEqual([['SENT', null, null], ['APPROVED', 'Ravi', 'MANAGER'], ['APPROVED', 'Hema', 'HR']]);
    });

    it('nobody opens or decides what never waited for them', async () => {
      const [{ of, arun, meena, hema }, other] = [await office(), await office()];
      const { id } = await ask(arun);
      for (const who of [meena, hema, arun]) expect([await refusal(opened(of, who, id)), await refusal(decide(of, who, id, 'REJECTED'))]).toEqual(['404 REQUEST_NOT_FOUND', '404 REQUEST_NOT_FOUND']);
      expect(await refusal(opened(other.of, other.ravi, id))).toBe('404 REQUEST_NOT_FOUND');
      expect(await onWebsite(other.of.owner, [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 0, results: [{ kind: null, name: '', code: 'REQUEST_NOT_FOUND' }] });
    });

    it('the Owner in the app, without an employee record: what waits for the Owner', async () => {
      const { of, arun, hema } = await office();
      const [ofHr, ofArun] = [await ask(hema), await ask(arun)];
      const app = ownerApp(of);
      expect((await inbox(of, app)).map(({ id }) => id)).toEqual([ofHr.id]);
      expect(await refusal(opened(of, app, ofArun.id))).toBe('404 REQUEST_NOT_FOUND');
      expect(await decide(of, app, ofHr.id)).toMatchObject({ status: 'APPROVED', decided: { as: 'OWNER', byYou: true } });
    });

    it('leave of days that are closed can only be rejected', async () => {
      const { arun, hema } = await office({ DECIDES_LEAVE: 'HR_ONLY' });
      const { id } = await ask(arun, { from: '2026-12-23' });
      on('2027-02-01');
      expect(await onWebsite(web(hema), [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 0, results: [{ code: 'HAS_CLOSED_DAYS' }] });
      expect(await onWebsite(web(hema), [{ id }], 'REJECTED', 'Too late')).toMatchObject({ done: 1 });
    });
  });

  describe('corrections on the same path', () => {
    it('go to the manager, whose yes corrects the day', async () => {
      const { of, arun, ravi } = await office();
      const { id, waitingFor } = await correct(arun);
      expect(waitingFor).toEqual({ as: 'MANAGER', name: 'Ravi' });
      expect(await inbox(of, ravi)).toMatchObject([{ id, kind: 'CORRECTION', leave: null, correction: { date: '2026-12-23', reason: 'The phone was empty' } }]);
      expect(await opened(of, ravi, id)).toMatchObject({ count: null, day: { state: 'NOT_IN', checkIn: null, checkOut: null, marks: [] } });
      expect(await decide(of, ravi, id, 'APPROVED', { seen: { days: 0, unpaidDays: 0 } })).toMatchObject({ status: 'APPROVED', decided: { by: 'Ravi' } });
      expect(await prisma.hrDayCorrection.count({ where: { employeeId: arun.id } })).toBe(1);
      expect(await prisma.hrCorrectionRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'APPROVED', decidedById: ravi.userId, correctionId: expect.any(String) });
      expect(await myCorrections(arun)).toMatchObject([{ status: 'APPROVED', waitingFor: null, steps: [{ kind: 'SENT' }, { kind: 'APPROVED', by: 'Ravi', as: 'MANAGER' }] }]);
      expect(await refusal(decide(of, ravi, id, 'REJECTED'))).toBe('409 ALREADY_DECIDED');
    });

    it('go on to HR after the yes of the manager, where the company wants both', async () => {
      const { of, arun, ravi, hema } = await office({ DECIDES_CORRECTION: 'MANAGER_THEN_HR' });
      const { id } = await correct(arun);
      expect(await decide(of, ravi, id, 'APPROVED', { seen: { days: 0, unpaidDays: 0 } })).toMatchObject({ status: 'WAITING', waitingFor: { as: 'HR', name: 'Hema' } });
      expect(await prisma.hrDayCorrection.count({ where: { employeeId: arun.id } })).toBe(0);
      expect(await myCorrections(arun)).toMatchObject([{ status: 'WAITING', waitingFor: { as: 'HR', name: 'Hema' }, steps: [{ kind: 'SENT' }, { kind: 'APPROVED', by: 'Ravi', as: 'MANAGER' }] }]);
      expect((await as(of, () => changes.decideRequests(web(hema), { ids: [id], decision: 'APPROVED' }))).done).toBe(1);
      expect((await myCorrections(arun))[0].steps.map(({ kind, by }) => [kind, by])).toEqual([['SENT', null], ['APPROVED', 'Ravi'], ['APPROVED', 'Hema']]);
    });

    it('go straight to HR while leave is off, and those that a manager has come to HR', async () => {
      const { of, arun, ravi, hema } = await office();
      const old = await correct(arun, '22');
      expect(await asked(web(hema))).toEqual([]);
      withoutLeave.add(of.companyId);
      try {
        // Both stand in HR's number at once.
        expect((await correct(arun)).waitingFor).toEqual({ as: 'HR', name: 'Hema' });
        expect((await as(of, () => approvals.counts(web(hema), {}))).kinds).toMatchObject({ CORRECTION: 2, LEAVE: 0 });
        await look();
        expect((await row(old.id))).toMatchObject({ waitingAs: 'HR', approverId: hema.userId, steps: [{ kind: 'SENT' }, { kind: 'MOVED', waitsAs: 'HR' }] });
      } finally { withoutLeave.delete(of.companyId); }
      expect(await inbox(of, ravi)).toEqual([]);
    });

    it('what an older server writes gets its line, also when it decides', async () => {
      const { of, arun, hema } = await office();
      const times = { companyId: of.companyId, checkIn: new Date('2026-12-21T04:32:00Z'), reason: 'Older', askedAt: new Date('2026-12-24T03:00:00Z') };
      const add = (who: Person, day: string) => prisma.hrCorrectionRequest.create({ data: { ...times, employeeId: who.id, key: randomUUID(), date: parseDay(`2026-12-${day}`) } as never });
      const [ofArun, ofHema] = [await add(arun, '21'), await add(hema, '21')];
      expect(await row(ofArun.id)).toMatchObject({ kind: 'CORRECTION', status: 'WAITING', path: 'HR_ONLY', waitingAs: 'HR', approverId: null, waitingSince: times.askedAt, receivedAt: times.askedAt });
      expect(await row(ofHema.id)).toMatchObject({ waitingAs: 'OWNER' });
      expect((await myCorrections(arun))[0].waitingFor).toEqual({ as: 'HR', name: 'Hema' });
      await look();
      expect(await row(ofArun.id)).toMatchObject({ approverId: hema.userId, steps: [] });
      await prisma.hrCorrectionRequest.update({ where: { id: ofArun.id }, data: { status: 'REJECTED', decidedAt: new Date(), decidedById: hema.userId, comment: 'No' } });
      expect(await row(ofArun.id)).toMatchObject({ status: 'REJECTED', waitingAs: null, approverId: null, decidedById: hema.userId });
    });

    it('what an Owner asks for waits for an Owner, and the job leaves it alone, with and without leave', async () => {
      const { of } = await office();
      const olga = await hire(of, 'Olga', { role: RoleName.OWNER });
      const { id } = await correct(olga);
      expect(await row(id)).toMatchObject({ waitingAs: 'OWNER', steps: [{ kind: 'SENT' }] });
      expect(await look()).toMatchObject({ changed: 0 });
      withoutLeave.add(of.companyId);
      expect(await look()).toMatchObject({ changed: 0 });
      expect((await row(id)).steps).toHaveLength(1);
    });

    it('where the Owner stands for HR, the job names the Owner without a word to the person', async () => {
      const { of, arun } = await office();
      await prisma.hrCompanyRule.deleteMany({ where: { companyId: of.companyId, key: 'HR_CONTACT' } });
      const { id } = await prisma.hrCorrectionRequest.create({ data: { companyId: of.companyId, employeeId: arun.id, key: randomUUID(), date: parseDay('2026-12-21'), checkIn: new Date('2026-12-21T04:32:00Z'), reason: 'Older', askedAt: new Date('2026-12-24T03:00:00Z') } as never });
      const before = await myCorrections(arun);
      expect(before).toMatchObject([{ waitingFor: { as: 'OWNER', name: 'The Owner' }, steps: [{ kind: 'SENT' }] }]);
      await look();
      expect(await row(id)).toMatchObject({ waitingAs: 'OWNER', approverId: null, steps: [] });
      expect(await myCorrections(arun)).toEqual(before);
      expect(await look()).toEqual({ changed: 0, failed: 0 });
    });

    it('the lines of what was there before the change are written once, however often it runs', async () => {
      const { of, arun, hema } = await office();
      const { id } = await correct(arun);
      const sent = await row(id);
      const database = new Client({ connectionString: process.env.DATABASE_URL });
      await database.connect();
      try {
        // As it was before: no line, and nothing that writes one.
        await database.query('ALTER TABLE hr_correction_requests DROP CONSTRAINT hr_correction_requests_id_fkey; ALTER TABLE hr_correction_requests DISABLE TRIGGER trg_hr_correction_requests_line;');
        const old = (who: Person, status: 'WAITING' | 'REJECTED') => prisma.hrCorrectionRequest.create({
          data: { companyId: of.companyId, employeeId: who.id, key: randomUUID(), date: parseDay('2026-12-20'), checkIn: new Date('2026-12-20T04:32:00Z'), reason: 'Older', askedAt: new Date('2026-12-24T03:00:00Z'), status, ...(status === 'REJECTED' && { decidedAt: new Date('2026-12-24T03:30:00Z'), decidedById: hema.userId, comment: 'No' }) } as never,
        });
        const [ofArun, ofHema, rejected] = [await old(arun, 'WAITING'), await old(hema, 'WAITING'), await old(arun, 'REJECTED')];
        const run = async () => { for (const name of ['20270728100000_hr_request_path', '20270728110000_hr_correction_lines', '20270728120000_hr_correction_line_key']) await database.query(migration(name)); };
        await run();
        const lines = () => Promise.all([ofArun, ofHema, rejected].map((one) => row(one.id)));
        const written = await lines();
        expect(written).toMatchObject([
          { kind: 'CORRECTION', status: 'WAITING', path: 'HR_ONLY', waitingAs: 'HR', waitingSince: ofArun.askedAt, receivedAt: ofArun.askedAt }, { status: 'WAITING', waitingAs: 'OWNER' },
          { status: 'REJECTED', waitingAs: null, decidedAt: rejected.decidedAt, decidedById: hema.userId },
        ]);
        await run();
        expect([await lines(), await row(id)]).toEqual([written, sent]);
      } finally { await database.end(); }
    });
  });

  describe('what HR sees and does', () => {
    it('leave and corrections in one list: what HR has, and what waits for managers', async () => {
      const { of, arun, ravi, hema } = await office();
      await setting(of, 'CORRECTION_DAYS', 7);
      const bala = await hire(of, 'Bala');
      const [ofArun, ofBala] = [await ask(arun, { from: '2026-12-28', to: '2026-12-31' }), await ask(bala)];
      await correct(arun);
      await ask(hema);
      expect(await asked(web(hema))).toEqual(['LEAVE Bala: HR Hema', 'LEAVE Hema: OWNER The Owner, only the Owner']);
      expect(await asked(web(hema), { tab: 'MANAGERS' })).toEqual(['LEAVE Arun: MANAGER Ravi', 'CORRECTION Arun: MANAGER Ravi']);
      expect(await asked(of.owner, { forOwner: 'true' })).toEqual(['LEAVE Hema: OWNER The Owner']);
      const line = (await waiting(web(hema), { kind: 'LEAVE' })).data.find(({ id }) => id === ofBala.id)!;
      expect(line).toMatchObject({ date: '2026-12-28', day: null, request: null, leave: { type: { name: 'Casual leave' }, days: 1, unpaidDays: 0, balance: { now: 4.5, after: 3.5 }, reason: 'My sister marries', noticeUntil: null } });
      expect((await waiting(web(hema), { kind: 'DAY' })).data.map(({ name, date }) => `${name} ${date}`)).toContain('Arun 2026-12-22');
      const counts = await as(of, () => approvals.counts(web(hema), {}));
      expect(counts).toMatchObject({ kinds: { LEAVE: 2, CORRECTION: 0 }, withManagers: 2 });
      // The day of the correction does not come up in another way.
      expect((await waiting(web(hema), { kind: 'DAY' })).data.filter(({ employeeId, date }) => employeeId === arun.id && date === '2026-12-23')).toEqual([]);

      await decide(of, ravi, ofArun.id);
      await onWebsite(web(hema), [{ id: ofBala.id }], 'REJECTED', 'Not now');
      const { data } = (await as(of, () => approvals.list(web(hema), { tab: 'DECIDED', kind: 'LEAVE' }))) as ApprovalsPage<DecidedDto>;
      expect(data.map(({ name, decision, by, comment, leave }) => [name, decision, by, comment, leave!.days])).toEqual([['Bala', 'REJECTED', 'Hema', 'Not now', 1], ['Arun', 'APPROVED', 'Ravi', null, 4]]);
    });

    it('what waits for a manager who works for HR stands in their own list, also with another login for the website', async () => {
      const { of, hema } = await office();
      const kala = await hire(of, 'Kala');
      const websiteLogin = await login('Kala at her desk', of.companyId, RoleName.ADMIN, { isHr: true, ownEmployeeId: kala.id });
      const atHerDesk = { ...web(hema), id: websiteLogin, ownEmployeeId: kala.id } as RequestUser;
      const [first, second] = [await hire(of, 'Bala', { manager: hema }), await hire(of, 'Chitra', { manager: kala })];
      await ask(first);
      await ask(second);
      const listed = async (user: RequestUser, tab?: 'MANAGERS') => (await waiting(user, tab && { tab })).data.filter(({ kind }) => kind === 'LEAVE').map(({ name }) => name);
      expect([await listed(web(hema)), await listed(web(hema), 'MANAGERS')]).toEqual([['Bala'], ['Chitra']]);
      expect([await listed(atHerDesk), await listed(atHerDesk, 'MANAGERS')]).toEqual([['Chitra'], ['Bala']]);
      expect([await listed(of.owner), await listed(of.owner, 'MANAGERS')]).toEqual([[], ['Bala', 'Chitra']]);
    });

    it('a manager cannot decide about somebody who got the HR role after they had asked', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun);
      const seen = { days: 1, unpaidDays: 0 };
      await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, userId: arun.userId }, data: { isHr: true } });
      expect(await refusal(decide(of, ravi, id, 'APPROVED', { seen }))).toBe('403 OWNER_ONLY');
      await look();
      expect(await row(id)).toMatchObject({ status: 'WAITING', waitingAs: 'OWNER' });
    });

    it('whoever led somebody once sees what they decided, and nothing of later', async () => {
      const { of, arun, ravi, meena } = await office();
      const { id } = await ask(arun);
      await decide(of, ravi, id);
      await prisma.employee.update({ where: { id: arun.id }, data: { reportsToId: null, status: 'ON_NOTICE', exitDate: parseDay('2027-01-31') } });
      await as(of, async () => requests.record(of.owner, { key: randomUUID(), typeId: await typeOf(of, 'CASUAL'), employeeIds: [arun.id], from: '2026-12-30', to: '2026-12-30', part: 'WHOLE', reason: 'Later' } as never));
      expect(await opened(of, ravi, id)).toMatchObject({ status: 'APPROVED', noticeUntil: null, away: [], past: [], count: { days: 1, balance: null }, steps: [{ kind: 'SENT' }, { kind: 'APPROVED' }] });
      await prisma.employee.update({ where: { id: arun.id }, data: { reportsToId: ravi.id } });
      // Their manager again: of today, but no leave that lies after this one.
      expect(await opened(of, ravi, id)).toMatchObject({ noticeUntil: '2027-01-31', past: [] });
      expect(await refusal(opened(of, meena, id))).toBe('404 REQUEST_NOT_FOUND');
    });

    it('one of many that fails does not stop the others', async () => {
      const { arun, ravi, hema } = await office();
      const [first, second, correction] = [await ask(arun), await ask(ravi), await correct(arun)];
      const { done, results } = await onWebsite(web(hema), [{ id: first.id, seen: { days: 2, unpaidDays: 0 } }, { id: correction.id }, { id: randomUUID() }, { id: second.id.toUpperCase(), seen: { days: 1, unpaidDays: 0 } }]);
      expect([done, results.map(({ kind, name, ok, code }) => [kind, name, ok, code])]).toEqual([2, [['LEAVE', 'Arun', false, 'COUNT_CHANGED'], ['CORRECTION', 'Arun', true, null], [null, '', false, 'REQUEST_NOT_FOUND'], ['LEAVE', 'Ravi', true, null]]]);
    });

    it('sends leave for people: each goes to whoever decides, and never back to the one who sent it', async () => {
      const { of, arun, ravi, hema } = await office();
      const olga = await hire(of, 'Olga', { role: RoleName.OWNER });
      const kavya = await hire(of, 'Kavya', { membership: { isHr: true } });
      const alone = await hire(of, 'Alone');
      const file = async (user: RequestUser, people: Person[], more: object = {}) =>
        as(of, async () => requests.record(user, { key: randomUUID(), employeeIds: people.map(({ id }) => id), typeId: await typeOf(of, 'CASUAL'), from: '2026-12-28', to: '2026-12-28', part: 'WHOLE', reason: 'He called', as: 'FILED', ...more } as never));
      const shown = await file(web(hema), [arun, kavya, olga, alone], { preview: true });
      expect(shown.results.map(({ name, decides }) => [name, decides?.as ?? null, decides?.name ?? null])).toEqual([['Arun', 'MANAGER', 'Ravi'], ['Kavya', 'OWNER', 'The Owner'], ['Olga', null, null], ['Alone', 'OWNER', 'The Owner']]);
      const { done, results } = await file(web(hema), [arun, kavya, olga, alone]);
      expect(done).toBe(4);
      const statusOf = await Promise.all(results.map(async ({ requestId }) => (await row(requestId!)).status));
      expect(statusOf).toEqual(['WAITING', 'WAITING', 'APPROVED', 'WAITING']);
      expect(await actionsOf(arun)).toEqual(['LEAVE_FILED']);
      const id = results[0].requestId!;
      expect(await one(arun, id)).toMatchObject({ reason: null, steps: [{ kind: 'FILED', by: 'Hema', as: 'HR', comment: 'He called' }] });
      expect(await opened(of, ravi, id)).toMatchObject({ reason: 'He called', steps: [{ kind: 'FILED', by: 'Hema' }] });
    });

    it('the list and one request show who has it, what it would take, and what was rejected', async () => {
      const { of, arun, ravi, hema } = await office();
      const [first, second] = [await ask(arun, { from: '2026-12-28', to: '2026-12-31' }), await ask(arun, { from: '2027-01-04' })];
      await decide(of, ravi, first.id, 'REJECTED');
      const list = async (query = {}) => (await as(of, () => lists.list(web(hema), query))).data.map(({ from, status, days, by, waitingFor }) => [from, status, days, by, waitingFor?.name ?? null]);
      expect(await list()).toEqual([['2027-01-04', 'WAITING', 1, null, 'Ravi'], ['2026-12-28', 'REJECTED', 4, 'Ravi', null]]);
      expect(await list({ status: 'WAITING' })).toHaveLength(1);
      expect(await as(of, () => lists.one(web(hema), second.id))).toMatchObject({ status: 'WAITING', canChange: false, onlyOwner: false, count: { days: 1, balance: { now: 12, after: 11 } }, steps: [{ kind: 'SENT', by: null }], past: [{ status: 'REJECTED', days: 4 }] });
      expect(await as(of, () => lists.one(web(hema), first.id))).toMatchObject({ count: null, halves: [], steps: [{ kind: 'SENT' }, { kind: 'REJECTED', by: 'Ravi', as: 'MANAGER', comment: 'We need you', before: null }] });
      const { data: { people } } = await as(of, () => lists.calendar(web(hema), { month: '2027-01' }));
      expect(people.find(({ name }) => name === 'Arun')).toMatchObject({ leave: [], waiting: [{ requestId: second.id, from: '2027-01-04', to: '2027-01-04', part: 'WHOLE' }] });
      const change = { version: 1, reason: 'x' };
      expect([await refusal(as(of, () => requests.cancel(web(hema), second.id, change))), await refusal(as(of, () => requests.cancel(web(hema), first.id, change)))]).toEqual(['409 STILL_WAITS', '409 ALREADY_DECIDED']);
    });

    it('cannot record leave on days that somebody has asked for, or archive a type that somebody waits for', async () => {
      const { of, arun, hema } = await office();
      const { id: other } = await as(of, () => types.add(of.owner, { key: randomUUID(), kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', credit: 'NONE', days: 0, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: false, forWhom: [], onlyHr: false, validFrom: '2026-12-24' } as never));
      await ask(arun, { typeId: other });
      const { results: [line] } = await as(of, async () => requests.record(web(hema), { key: randomUUID(), employeeIds: [arun.id], typeId: await typeOf(of, 'CASUAL'), from: '2026-12-28', to: '2026-12-28', part: 'WHOLE', reason: 'x' } as never));
      expect([line.code, line.problem]).toEqual(['OVERLAPS', 'They have asked for leave on 28 December 2026 already. Decide that request first.']);
      expect(await refusal(as(of, () => types.update(of.owner, other, { archived: true } as never)))).toBe('409 TYPE_IN_USE');
    });
  });

  describe('nobody answers', () => {
    const DAY = 24 * 60 * 60_000;
    /** Looks so many days after the request came, and says what stands on it. */
    async function after(id: string, days: number) {
      const { receivedAt } = await row(id);
      at(new Date(receivedAt.getTime() + days * DAY).toISOString());
      await look();
      const { waitingAs, remindedAt, movedAt, ownerToldAt } = await row(id);
      return [waitingAs, !!remindedAt, !!movedAt, !!ownerToldAt];
    }

    it('reminds the manager, gives it to HR, and tells the Owner; one yes is enough then', async () => {
      const { arun, hema } = await office({ DECIDES_LEAVE: 'MANAGER_THEN_HR' });
      const { id } = await ask(arun);
      expect(await after(id, 0.99)).toEqual(['MANAGER', false, false, false]);
      expect(await after(id, 1)).toEqual(['MANAGER', true, false, false]);
      expect(await after(id, 1.99)).toEqual(['MANAGER', true, false, false]);
      expect(await after(id, 2)).toEqual(['HR', true, true, false]);
      expect(await after(id, 3.99)).toEqual(['HR', true, true, false]);
      expect(await after(id, 4)).toEqual(['HR', true, true, true]);
      expect(await look()).toEqual({ changed: 0, failed: 0 });
      expect((await one(arun, id)).steps).toMatchObject([{ kind: 'SENT' }, { kind: 'MOVED', by: null, as: 'HR', days: 2 }]);
      expect((await row(id)).status).toBe('WAITING');
      expect(await onWebsite(web(hema), [{ id, seen: { days: 1, unpaidDays: 0 } }])).toMatchObject({ done: 1 });
      expect((await row(id)).status).toBe('APPROVED');
    });

    it('keeps the days of the setting of the day it came', async () => {
      const { of, arun } = await office({ UNANSWERED: { remind: 2, toHr: 3, tellOwner: 5 } });
      const { id } = await ask(arun);
      await prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId, key: 'UNANSWERED' }, data: { value: { remind: 1, toHr: 2, tellOwner: 3 } } });
      expect(await after(id, 2)).toEqual(['MANAGER', true, false, false]);
      expect(await after(id, 3)).toEqual(['HR', true, true, false]);
    });

    it('starts anew for HR after the yes of the manager', async () => {
      const { of, arun, ravi } = await office({ DECIDES_LEAVE: 'MANAGER_THEN_HR' });
      const { id } = await ask(arun);
      expect(await after(id, 1.5)).toEqual(['MANAGER', true, false, false]);
      await decide(of, ravi, id);
      expect(await after(id, 2.4)).toEqual(['HR', false, false, false]);
      expect(await after(id, 2.6)).toEqual(['HR', true, false, false]);
    });

    it('the manager still finds what went on to the Owner, where the Owner stands for HR', async () => {
      const { of, arun, ravi } = await office({ DECIDES_LEAVE: 'MANAGER_THEN_HR' });
      await prisma.hrCompanyRule.deleteMany({ where: { companyId: of.companyId, key: 'HR_CONTACT' } });
      const [yes, unanswered] = [await ask(arun), await ask(arun, { from: '2026-12-30' })];
      await decide(of, ravi, yes.id);
      expect(await after(unanswered.id, 2)).toEqual(['OWNER', false, true, false]);
      const gone = await inbox(of, ravi, 'decided');
      expect(gone.map(({ id, status, yourAnswer, waitingFor }) => [id, status, yourAnswer, waitingFor?.as])).toEqual([[unanswered.id, 'WAITING', null, 'OWNER'], [yes.id, 'WAITING', 'APPROVED', 'OWNER']]);
      const app = ownerApp(of);
      expect((await inbox(of, app)).map(({ id }) => id).sort()).toEqual([yes.id, unanswered.id].sort());
      expect(await inbox(of, app, 'decided')).toEqual([]);
    });

    it('does nothing to a request that was decided meanwhile', async () => {
      const { of, arun, ravi } = await office();
      const { id } = await ask(arun);
      await decide(of, ravi, id);
      expect(await after(id, 5)).toEqual([null, false, false, false]);
    });
  });

  describe('somebody else is the manager', () => {
    const moved = async (id: string) => (await row(id)).steps.filter(({ kind }) => kind === 'MOVED').map(({ waitsAs, waitsForId }) => [waitsAs, waitsForId]);

    it('the request goes to the new one at once, also that of somebody who reports to the person', async () => {
      const { of, arun, ravi } = await office();
      const kala = await hire(of, 'Kala');
      const { id } = await ask(arun);
      await as(of, () => jobs.change(of.owner, arun.id, { from: '2026-12-24', reason: 'New team', managerId: kala.id } as never));
      expect(await moved(id)).toEqual([['MANAGER', kala.userId]]);
      expect((await one(arun, id)).steps[1]).toMatchObject({ kind: 'MOVED', as: 'MANAGER', days: null });
      expect([(await inbox(of, ravi)).length, (await inbox(of, kala)).length]).toEqual([0, 1]);
      expect(await refused(decide(of, ravi, id, 'APPROVED', { seen: { days: 1, unpaidDays: 0 } }))).toMatchObject({ code: 'MOVED_ON', details: { decides: { name: 'Kala' } } });

      // Meena has it only while Ravi is away.
      const bala = await hire(of, 'Bala', { manager: ravi });
      await as(of, async () => requests.record(of.owner, { key: randomUUID(), employeeIds: [ravi.id], typeId: await typeOf(of, 'CASUAL'), from: '2026-12-24', to: '2026-12-24', part: 'WHOLE', reason: 'x' } as never));
      const ofBala = await ask(bala);
      expect(ofBala.waitingFor).toMatchObject({ name: 'Meena' });
      await as(of, () => jobs.change(of.owner, ravi.id, { from: '2026-12-24', reason: 'New team', managerId: kala.id } as never));
      expect(await moved(ofBala.id)).toEqual([['MANAGER', kala.userId]]);
    });

    it('goes up when the manager leaves, and to HR when the login is gone', async () => {
      const { of, arun, ravi, meena, hema } = await office();
      const { id } = await ask(arun);
      // Leaves later: still here today.
      await as(of, () => jobs.setLastDay(of.owner, ravi.id, { day: '2026-12-30', kind: 'RESIGNED' } as never));
      expect(await moved(id)).toEqual([]);
      await as(of, () => employees.update(of.owner, ravi.id, { isActive: false, exitDate: '2026-12-23' } as never));
      expect(await moved(id)).toEqual([['MANAGER', meena.userId]]);
      await prisma.companyMembership.updateMany({ where: { userId: meena.userId }, data: { status: 'SUSPENDED' } });
      await as(of, () => prisma.$transaction((tx) => pickAgain(tx, of.companyId, { approverId: meena.userId })));
      expect((await moved(id)).at(-1)).toEqual(['HR', hema.userId]);
    });

    it('after their own last day a manager gets nothing of the team in the app and decides nothing, and the job gives what waits to the one above', async () => {
      const { of, arun, ravi, meena } = await office();
      const { id } = await ask(arun);
      const dates = { from: '2026-12-24', to: '2026-12-31' };
      const each = [
        () => inbox(of, ravi), () => inbox(of, ravi, 'decided'), () => opened(of, ravi, id), () => as(of, () => team.calendar(ravi.user, headers(ravi), dates)),
        () => decide(of, ravi, id, 'REJECTED'), () => decide(of, ravi, id, 'APPROVED', { seen: { days: 1, unpaidDays: 0 } }),
      ];
      // A login with other rights goes on, and nobody tells the requests anything on that evening.
      await prisma.employee.update({ where: { id: ravi.id }, data: { status: 'ON_NOTICE', exitDate: parseDay('2026-12-24') } });
      expect([(await inbox(of, ravi)).length, (await as(of, () => team.calendar(ravi.user, headers(ravi), dates))).data.length]).toEqual([1, 1]);
      on('2026-12-25', '00:05');
      for (const call of each) expect(await refusal(call())).toBe('403 NO_TEAM');
      expect(await row(id)).toMatchObject({ status: 'WAITING', approverId: ravi.userId });
      await look();
      expect(await moved(id)).toEqual([['MANAGER', meena.userId]]);
      expect((await decide(of, meena, id)).status).toBe('APPROVED');
    });

    it('the same for whoever stands for HR, by any login of theirs: then the Owner has it', async () => {
      const { of, hema } = await office();
      const bala = await hire(of, 'Bala');
      const { id } = await ask(bala);
      expect(await row(id)).toMatchObject({ waitingAs: 'HR', approverId: hema.userId });
      const other = { user: { ...hema.user, id: await login('Hema at the desk', of.companyId, RoleName.SALES, { isHr: true, ownEmployeeId: hema.id }), ownEmployeeId: hema.id, appDeviceId: 'rq-desk-hema' } as RequestUser, device: 'rq-desk-hema' };
      await prisma.employee.update({ where: { id: hema.id }, data: { status: 'ON_NOTICE', exitDate: parseDay('2026-12-24') } });
      expect((await inbox(of, hema)).length).toBe(1);
      on('2026-12-25', '00:05');
      for (const who of [hema, other]) expect(await refusal(inbox(of, who))).toBe('403 NO_TEAM');
      await look();
      expect(await moved(id)).toEqual([['OWNER', null]]);
      expect((await inbox(of, ownerApp(of))).map((one) => one.id)).toEqual([id]);
    });

    it('the job finds what nobody told it: another person for HR, and leave that a manager goes on changes nothing', async () => {
      const { of, arun, ravi } = await office();
      const bala = await hire(of, 'Bala');
      const kavya = await hire(of, 'Kavya', { membership: { isHr: true } });
      const [ofArun, ofBala] = [await ask(arun), await ask(bala)];
      await as(of, async () => requests.record(of.owner, { key: randomUUID(), employeeIds: [ravi.id], typeId: await typeOf(of, 'CASUAL'), from: '2026-12-24', to: '2026-12-24', part: 'WHOLE', reason: 'x' } as never));
      await prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId, key: 'HR_CONTACT' }, data: { value: kavya.userId } });
      await look();
      expect([await moved(ofArun.id), await moved(ofBala.id)]).toEqual([[], [['HR', kavya.userId]]]);
    });

    it('a manager with one login for the app and another one for HR does not get what they sent themself', async () => {
      const { of, arun, ravi, meena } = await office();
      const forHr = await login('Ravi', of.companyId, RoleName.STAFF, { isHr: true, ownEmployeeId: ravi.id });
      const user = { ...of.owner, id: forHr, role: RoleName.STAFF, isHr: true, ownEmployeeId: ravi.id } as RequestUser;
      const { results: [line] } = await as(of, async () => requests.record(user, { key: randomUUID(), employeeIds: [arun.id], typeId: await typeOf(of, 'CASUAL'), from: '2026-12-28', to: '2026-12-28', part: 'WHOLE', reason: 'x', as: 'FILED' } as never));
      expect(line.decides).toMatchObject({ name: 'Meena' });
      expect((await row(line.requestId!)).approverId).toBe(meena.userId);
      // Ravi works for HR by the other login, so the Owner decides about Ravi.
      expect((await ask(ravi)).waitingFor).toMatchObject({ as: 'OWNER' });
    });

    it('for a closed day goes past the managers to HR, who can open the month', async () => {
      const { of, arun, hema } = await office();
      const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId: of.companyId, month: parseDay('2026-12-01'), employeeId: arun.id, key: randomUUID(), lockedAt: new Date(), lockedById: of.owner.id } });
      await prisma.hrLockedDay.create({ data: { lockId, employeeId: arun.id, date: parseDay('2026-12-29'), companyId: of.companyId, day: {}, pay: {} } });
      const [closed, open] = [await ask(arun, { from: '2026-12-28', to: '2026-12-30' }), await ask(arun, { from: '2027-01-04' })];
      expect(closed).toMatchObject({ monthClosed: true, waitingFor: { as: 'HR', name: hema.name } });
      expect(open).toMatchObject({ monthClosed: false, waitingFor: { as: 'MANAGER' } });
    });

    it('a closed day that takes no leave changes nothing about who decides', async () => {
      const { of, arun, ravi, hema } = await office();
      // Only the free Sunday of these three days is closed.
      for (const { id: employeeId } of [arun, ravi]) {
        const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId: of.companyId, month: parseDay('2026-12-01'), employeeId, key: randomUUID(), lockedAt: new Date(), lockedById: of.owner.id } });
        await prisma.hrLockedDay.create({ data: { lockId, employeeId, date: parseDay('2026-12-27'), companyId: of.companyId, day: {}, pay: {} } });
      }
      const days = { from: '2026-12-26', to: '2026-12-28' };
      expect(await ask(arun, days)).toMatchObject({ monthClosed: false, count: { days: 2 }, waitingFor: { as: 'MANAGER', name: 'Ravi' } });
      const { results } = await as(of, async () => requests.record(web(hema), { ...days, key: randomUUID(), employeeIds: [ravi.id], typeId: await typeOf(of, 'CASUAL'), part: 'WHOLE', reason: 'He called', as: 'FILED' } as never));
      expect(results).toMatchObject([{ ok: true, decides: { as: 'MANAGER', name: 'Meena' } }]);
    });

    it('the first day to ask for is an open one for an Owner, and the same as before for everybody else', async () => {
      const { of, arun } = await office();
      const olga = await hire(of, 'Olga', { role: RoleName.OWNER });
      for (const { id: employeeId } of [arun, olga]) {
        const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId: of.companyId, month: parseDay('2026-12-01'), employeeId, key: randomUUID(), lockedAt: new Date(), lockedById: of.owner.id } });
        await prisma.hrLockedDay.createMany({ data: ['2026-12-17', '2026-12-18'].map((day) => ({ lockId, employeeId, date: parseDay(day), companyId: of.companyId, day: {}, pay: {} })) });
      }
      expect([(await own(olga)).firstDay, (await own(arun)).firstDay]).toEqual(['2026-12-19', '2026-12-17']);
      expect([await refusal(ask(olga, { from: '2026-12-18' })), await refusal(ask(olga, { from: '2026-12-19' })), await refusal(ask(arun, { from: '2026-12-17' }))]).toEqual(['409 MONTH_LOCKED', 'done', 'done']);
    });

    it('leave that begins after a last day is cancelled, and earlier leave waits on', async () => {
      const { of, arun } = await office();
      const [before, later] = [await ask(arun, { from: '2026-12-28' }), await ask(arun, { from: '2027-01-04' })];
      await as(of, () => jobs.setLastDay(of.owner, arun.id, { day: '2026-12-31', kind: 'RESIGNED' } as never));
      expect([(await row(before.id)).status, (await row(later.id)).status]).toEqual(['WAITING', 'CANCELLED']);
      expect((await one(arun, later.id)).steps[1]).toMatchObject({ kind: 'CANCELLED_BY', by: 'The Owner', comment: expect.stringContaining('last working day') });
      expect(await actionsOf(arun)).toEqual(['LEAVE_CANCELLED']);
    });
  });

  describe('who is told', () => {
    const bell = async (userId: string) => (await prisma.notification.findMany({ where: { userId, type: 'HR_WAITING', isRead: false } })).map(({ title, message, deepLink }) => [title, message, deepLink]);
    const tell = async (of: Company) => { told = of.companyId; await TenantContext.runWithSystemAccess(() => messages.run()); };
    /** Only of requests: attendance has news of its own. */
    const news = async (who: Person) => (await as(who.of, () => notices.list(who.user, headers(who)))).filter(({ kind }) => /^(LEAVE|TEAM|REQUEST)/.test(kind)).map(({ title, about }) => [title, about]);
    const LEAVE_WAITS = expect.stringContaining('1 request for leave');

    it('HR behind the bell when leave comes to them and once more as a reminder, the Owner when nobody answers, and nobody by email', async () => {
      const { of, hema } = await office();
      const bala = await hire(of, 'Bala');
      const { id } = await ask(bala);
      mails.length = 0;
      await tell(of);
      expect(await bell(hema.userId)).toEqual([[expect.any(String), LEAVE_WAITS, '/hr/approvals']]);
      expect((await bell(of.owner.id)).filter(([, message]) => /leave/.test(message!))).toEqual([]);
      await prisma.notification.updateMany({ where: { userId: hema.userId }, data: { isRead: true } });

      const since = (await row(id)).waitingSince!.getTime();
      const later = async (days: number) => { at(new Date(since + days * 24 * 3600_000).toISOString()); await look(); await tell(of); };
      await later(1);
      expect(await bell(hema.userId)).toEqual([[expect.any(String), LEAVE_WAITS, '/hr/approvals']]);
      await later(4);
      expect(await bell(of.owner.id)).toEqual([['Waiting for you in HR', LEAVE_WAITS, '/hr/approvals']]);
      expect(mails.filter((subject) => /^A request/.test(subject))).toEqual([]);
    });

    it('the one who has it: the Owner where the Owner stands for HR, and a manager on the website who works for HR', async () => {
      const { of, hema } = await office({ DECIDES_LEAVE: 'HR_ONLY' });
      await prisma.hrCompanyRule.deleteMany({ where: { companyId: of.companyId, key: 'HR_CONTACT' } });
      await ask(await hire(of, 'Bala'));
      await tell(of);
      expect(await bell(of.owner.id)).toEqual([['Waiting for you in HR', LEAVE_WAITS, '/hr/approvals']]);

      const other = await office();
      await ask(await hire(other.of, 'Chitra', { manager: other.hema }));
      await tell(other.of);
      expect(await bell(other.hema.userId)).toEqual([[expect.any(String), LEAVE_WAITS, '/hr/approvals']]);
      expect((await bell(other.of.owner.id)).filter(([, message]) => /leave/.test(message!))).toEqual([]);
      expect(hema.userId).not.toBe(other.hema.userId);
    });

    it('the person of an answer and of a move, the manager of what waits and of a decision in their place, without a type or a reason', async () => {
      const { of, arun, ravi, hema } = await office();
      const [first, second] = [await ask(arun), await ask(arun, { from: '2026-12-30' })];
      expect(await news(ravi)).toEqual([['A request waits for you', 'Arun asks for leave'], ['A request waits for you', 'Arun asks for leave']]);
      expect(await news(arun)).toEqual([]);
      await decide(of, ravi, first.id);
      await onWebsite(web(hema), [{ id: second.id }], 'REJECTED', 'We need you');
      expect(await news(arun)).toEqual([['Your leave was rejected', 'Wed 30 Dec. Open it to see why'], ['Your leave was approved', 'Mon 28 Dec']]);
      expect(await news(ravi)).toEqual([['A request was decided in your place', 'Arun asked for leave']]);
      const third = await ask(arun, { from: '2026-12-31' });
      at(new Date((await row(third.id)).waitingSince!.getTime() + 2 * 24 * 3600_000).toISOString());
      await look();
      expect((await news(arun))[0]).toEqual(['Somebody else decides about your leave now', 'Thu 31 Dec']);
      expect(JSON.stringify([await news(arun), await news(ravi)])).not.toMatch(/casual|marries|need you/i);
    });
  });

  describe('the calendar of the team, and the start of the app', () => {
    it('shows own people with leave, days off and holidays, and never a type', async () => {
      const { of, arun, ravi, meena, hema } = await office();
      await prisma.hrHoliday.create({ data: { companyId: of.companyId, date: parseDay('2026-12-25'), name: 'Christmas', kind: 'FESTIVAL', allShops: true } });
      await as(of, async () => requests.record(of.owner, { key: randomUUID(), employeeIds: [arun.id], typeId: await typeOf(of, 'SICK'), from: '2026-12-28', to: '2026-12-28', part: 'SECOND', reason: 'Fever' } as never));
      const calendar = (who: App, dates = { from: '2026-12-24', to: '2026-12-31' }) => as(of, () => team.calendar(who.user, headers(who), dates));
      const { data } = await calendar(ravi);
      expect(data).toEqual([{ employeeId: arun.id, name: 'Arun', employeeCode: expect.any(String), designation: "Arun's work", shop: { id: of.shop, name: 'Main shop' }, leave: [{ date: '2026-12-28', part: 'SECOND' }], off: ['2026-12-27'], holidays: [{ date: '2026-12-25', name: 'Christmas' }], notHere: [] }]);
      expect((await calendar(meena)).data.map(({ name }) => name)).toEqual(['Ravi']);
      expect((await calendar(hema)).data).toEqual([]);
      expect((await calendar(ownerApp(of))).data.map(({ name }) => name)).toEqual(['Arun', 'Hema', 'Meena', 'Ravi']);
      expect(await refusal(calendar(ravi, { from: '2026-12-01', to: '2027-02-01' }))).toBe('400 to');
    });

    it('says what somebody decides, and how much waits for them', async () => {
      const { of, arun, ravi, hema } = await office({ DECIDES_CORRECTION: 'HR_ONLY' });
      await ask(arun);
      await ask(hema);
      const lines = await prisma.hrCompanyRule.findMany({ where: { companyId: of.companyId } });
      const start = (userId: string, leads: number, isOwner = false) => as(of, () => teamApprovals(prisma, { companyId: of.companyId, userId, isOwner, leads, hasPermission: false }, lines, parseDay('2026-12-24')));
      expect([await start(ravi.userId, 1), await start(arun.userId, 0), await start(of.owner.id, 0, true)]).toEqual([{ kinds: ['LEAVE'], waiting: 1 }, null, { kinds: ['LEAVE', 'CORRECTION'], waiting: 1 }]);
    });
  });
});
