import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { ApprovalsService, type Approval, type ApprovalsPage } from '../src/modules/attendance/approvals.service';
import { AttendanceChangesService } from '../src/modules/attendance/attendance-changes.service';
import { MeService } from '../src/modules/attendance/me.service';
import { loadDays } from '../src/modules/attendance/person-days';
import { TeamTodayService } from '../src/modules/attendance/team-today.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { DecideRequestsService } from '../src/modules/hr-leave/decide-requests.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { LeaveDecisionsService } from '../src/modules/hr-leave/leave-decisions.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { LeaveRequestsService } from '../src/modules/hr-leave/leave-requests.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { MyLeaveService } from '../src/modules/hr-leave/my-leave.service';
import { TeamService } from '../src/modules/hr-leave/team.service';
import { NoticePeopleService } from '../src/modules/hr-notice/notice-people.service';
import { MyPermissionService } from '../src/modules/hr-permission/my-permission.service';
import { PermissionDecisionsService } from '../src/modules/hr-permission/permission-decisions.service';
import type { RecordPermissionDto, SendPermissionDto } from '../src/modules/hr-permission/permission.dto';
import { PermissionsService } from '../src/modules/hr-permission/permissions.service';
import { RosterService } from '../src/modules/hr-setup/roster.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Permission on a real database. What it takes and what it does to a day: permission-count.spec.ts and day-permission.spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Permission (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let mine: MyPermissionService;
  let myLeave: MyLeaveService;
  let permissions: PermissionsService;
  let leave: LeaveRequestsService;
  let team: TeamService;
  let teamToday: TeamTodayService;
  /** Switched off for everybody, for one test. */
  const off = new Set<string>();
  let decideMany: DecideRequestsService;
  let approvals: ApprovalsService;
  let types: LeaveTypesService;
  let opening: LeaveOpeningService;
  let roster: RosterService;
  let roles: Record<string, string>;
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { companyId: string; shop: string; shift: string; owner: RequestUser };
  type Person = { of: Company; id: string; name: string; user: RequestUser; device: string };
  const RIGHTS = ['employee:read', 'employee:write'];

  async function login(name: string, companyId: string, role: RoleName): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `pm-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  const setting = (of: Company, key: string, value: Prisma.InputJsonValue) => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key, value, validFrom: parseDay('2026-01-01'), reason: 'Test', setById: of.owner.id } });
  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `PM${tag}${n}`, companyName: `Permission ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `PM-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pm-${tag.toLowerCase()}-s${n}@e2e.local` } });
    await prisma.hrShopRules.create({ data: { shopId: shop, companyId, attendanceFrom: parseDay('2026-12-01') } as never });
    const { id: shift } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1140, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    const owner = { id: await login('The Owner', companyId, RoleName.OWNER), email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [shop], permissions: RIGHTS } as RequestUser;
    const of = { companyId, shop, shift, owner };
    await setting(of, 'LEAVE_FROM', '2026-11-01');
    return of;
  }
  /** Inside the company, as over HTTP. The clock goes on a little, for the order of the steps. */
  const as = <T>(of: Company, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10 to 19 with a rest from 14 to 15 on every day but Sunday, and 4.5 days of casual leave. */
  async function hire(of: Company, name: string, manager?: Person, { isOwner = false } = {}): Promise<Person> {
    const userId = isOwner ? of.owner.id : await login(name, of.companyId, RoleName.STAFF);
    const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: `E-${++seq}`, name, shopId: of.shop, userId, joiningDate: parseDay('2020-01-01'), reportsToId: manager?.id } });
    await as(of, () => roster.giveUsual(of.owner, { employeeIds: [id], shiftId: of.shift, weeklyOffs: [0], from: '2026-11-01', reason: 'Start' } as never));
    await as(of, async () => opening.set(of.owner, id, { days: [{ typeId: await casual(of), days: 4.5, was: null }] } as never));
    const device = `pm-${tag}-${++seq}`;
    await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: device, activeCompanyId: of.companyId, createdAt: new Date('2020-01-01'), expiresAt: new Date('2030-01-01') } });
    return { of, id, name, device, user: { id: userId, email: 'x@e2e.local', role: isOwner ? RoleName.OWNER : RoleName.STAFF, shopId: null, companyId: of.companyId, tenantShopIds: [], permissions: [], appDeviceId: device } as unknown as RequestUser };
  }
  /** Of one person alone, as if HR had closed the month of the day. */
  async function close({ of, id }: Person, day: string) {
    const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId: of.companyId, month: parseDay(`${day.slice(0, 7)}-01`), employeeId: id, key: randomUUID(), lockedAt: new Date(), lockedById: of.owner.id } });
    await prisma.hrLockedDay.create({ data: { lockId, employeeId: id, date: parseDay(day), companyId: of.companyId, shopId: of.shop, day: {}, pay: {} } });
  }
  const casual = async (of: Company) => (await as(of, () => types.list(of.owner))).find(({ kind }) => kind === 'CASUAL')!.id;
  /** Arun reports to Ravi. */
  async function office() {
    const of = await company();
    const ravi = await hire(of, 'Ravi');
    return { of, ravi, arun: await hire(of, 'Arun', ravi) };
  }
  const headers = ({ device }: Person) => ({ 'x-client': 'hr-app', 'x-device-id': device, 'x-device-name': 'Vivo Y18' });

  type Asked = Partial<SendPermissionDto> & { date: string; from: string; to: string };
  const ask = (who: Person, asked: Asked) => as(who.of, () => mine.ask(who.user, headers(who), { key: randomUUID(), reason: 'To the bank', phoneTime: new Date().toISOString(), ...asked }));
  const preview = (who: Person, asked: Asked) => as(who.of, () => mine.preview(who.user, headers(who), asked));
  const own = (who: Person, month?: string) => as(who.of, () => mine.list(who.user, headers(who), month));
  const cancel = (who: Person, id: string) => as(who.of, () => mine.cancel(who.user, headers(who), id));
  const record = (of: Company, who: Person, asked: Partial<RecordPermissionDto> & Pick<Asked, 'date' | 'from' | 'to'>) => as(of, () => permissions.record(of.owner, { employeeId: who.id, key: randomUUID(), reason: 'Asked by phone', ...asked }));
  const decide = async (who: Person, id: string) => {
    const { permissionCount: count } = await as(who.of, () => team.one(who.user, headers(who), id));
    return as(who.of, () => team.decide(who.user, headers(who), id, { decision: 'APPROVED', seen: { minutes: count!.minutes, unpaidMinutes: count!.over?.minutes ?? 0 } }));
  };
  const stored = (id: string) => prisma.hrPermissionRequest.findUniqueOrThrow({ where: { requestId: id }, select: { paidMinutes: true, unpaidMinutes: true, monthUsed: true } });
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return `${error.getStatus()} ${code ?? details?.field}`;
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const flags = { isEnabled: async (_: string, feature: string) => feature !== 'hr-notice' && feature !== 'hr-month-close' && !off.has(feature) } as unknown as FeatureFlagsService;
    const hrOffice = new HrOffice(flags);
    const me = new MeService(prisma, new StaffPhonesService(prisma, audit));
    types = new LeaveTypesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, new LeaveBalancesService(prisma, audit));
    roster = new RosterService(prisma, audit, hrOffice);
    leave = new LeaveRequestsService(prisma, audit);
    permissions = new PermissionsService(prisma, audit);
    myLeave = new MyLeaveService(prisma, flags, me, leave);
    mine = new MyPermissionService(prisma, flags, me, myLeave);
    const [ofLeave, ofPermission, changes] = [new LeaveDecisionsService(prisma, audit, hrOffice), new PermissionDecisionsService(prisma, audit, hrOffice), new AttendanceChangesService(prisma, audit, hrOffice)];
    team = new TeamService(prisma, flags, me, ofLeave, ofPermission, changes);
    teamToday = new TeamTodayService(prisma, flags, me);
    decideMany = new DecideRequestsService(prisma, flags, ofLeave, ofPermission, changes);
    approvals = new ApprovalsService(prisma, hrOffice, flags, new NoticePeopleService(prisma, audit, hrOffice));
  });
  beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-12-14T10:00:00+05:30'), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] }); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('says first what it takes and who decides, and what half a day of leave would take', async () => {
    const { of, arun } = await office();
    expect(await preview(arun, { date: '2026-12-16', from: '14:00', to: '16:00' })).toEqual({ minutes: 60, used: 0, usedAfter: 1, perMonth: 2, longestMinutes: 120, over: null, decides: { as: 'MANAGER', name: 'Ravi', designation: null } });
    expect((await preview(arun, { date: '2026-12-16', from: '15:30', to: '18:00' })).over).toEqual({ why: 'TOO_LONG', minutes: 30, choice: 'UNPAID', halfDay: { typeId: await casual(of), shortName: 'Casual', left: 4.5, part: 'SECOND', unpaidDays: 0, decides: { as: 'MANAGER', name: 'Ravi', designation: null } } });
    // In both halves.
    expect((await preview(arun, { date: '2026-12-16', from: '13:00', to: '18:00' })).over).toMatchObject({ minutes: 120, halfDay: null });
    expect(await prisma.hrRequest.count({ where: { employeeId: arun.id } })).toBe(0);
  });

  it('refuses what cannot be', async () => {
    const { arun } = await office();
    expect(await refusal(preview(arun, { date: '2026-12-20', from: '16:00', to: '17:00' }))).toBe('409 NO_SHIFT_THEN');
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '18:00', to: '20:00' }))).toBe('409 OUTSIDE_SHIFT');
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '17:00', to: '16:00' }))).toBe('400 to');
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '14:00', to: '15:00' }))).toBe('400 to');
    expect(await refusal(preview(arun, { date: '2026-12-01', from: '16:00', to: '17:00' }))).toBe('409 TOO_FAR_BACK');
    expect(await refusal(ask(arun, { date: '2026-12-16', from: '13:00', to: '18:00', over: 'HALF_DAY_LEAVE' }))).toBe('409 HALF_DAY_NOT_POSSIBLE');
    await ask(arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '16:30', to: '18:00' }))).toBe('409 OVERLAPS');
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '17:00', to: '18:00' }))).toBe('done');
  });

  it('says the first day that can be asked for: that one is taken, and the day before is not', async () => {
    const { arun } = await office();
    const answers = async (...dates: string[]) => { const all: string[] = []; for (const date of dates) all.push(await refusal(preview(arun, { date, from: '16:00', to: '17:00' }))); return all; };
    // The same whatever month is shown.
    expect([(await own(arun)).firstDay, (await own(arun, '2026-11')).firstDay]).toEqual(['2026-12-07', '2026-12-07']);
    expect(await answers('2026-12-06', '2026-12-07')).toEqual(['409 TOO_FAR_BACK', 'done']);
    await prisma.employee.update({ where: { id: arun.id }, data: { joiningDate: parseDay('2026-12-10') } });
    expect((await own(arun)).firstDay).toBe('2026-12-10');
    expect(await answers('2026-12-09', '2026-12-10')).toEqual(['409 NO_SHIFT_THEN', 'done']);
  });

  it('the manager approves what they have seen, and it fills the time that was missed', async () => {
    const { of, arun, ravi } = await office();
    const key = randomUUID();
    const { id } = await ask(arun, { key, date: '2026-12-14', from: '16:00', to: '18:30' });
    expect((await ask(arun, { key, date: '2026-12-14', from: '16:00', to: '18:30' })).id).toBe(id);
    expect(await refusal(ask(arun, { key, date: '2026-12-14', from: '16:00', to: '18:00' }))).toBe('409 KEY_USED');
    expect(await refusal(as(of, () => team.decide(ravi.user, headers(ravi), id, { decision: 'APPROVED', seen: { minutes: 150, unpaidMinutes: 0 } })))).toBe('409 COUNT_CHANGED');
    expect((await decide(ravi, id)).status).toBe('APPROVED');
    expect(await own(arun)).toMatchObject({ month: '2026-12', used: 1, perMonth: 2, longestMinutes: 120, requests: [{ id, status: 'APPROVED', from: '16:00', to: '18:30', cancel: 'ASK_HR', count: { minutes: 150, over: { why: 'TOO_LONG', minutes: 30 } } }] });

    const [loaded] = (await as(of, () => loadDays(prisma, { companyId: of.companyId, employeeIds: [arun.id], from: parseDay('2026-12-14'), to: parseDay('2026-12-14'), now: new Date(), timeZone: 'Asia/Kolkata' }))).values();
    expect(loaded.days[0].permissions).toEqual([{ requestId: id, from: '16:00', to: '18:30', paidMinutes: 120 }]);
  });

  it('the third one of a month is unpaid, and is paid once another one is cancelled', async () => {
    const { of, arun } = await office();
    const ids: string[] = [];
    for (const date of ['2026-12-17', '2026-12-18', '2026-12-21']) ids.push((await record(of, arun, { date, from: '10:00', to: '11:30' })).id!);
    expect(await stored(ids[2])).toEqual({ paidMinutes: 0, unpaidMinutes: 90, monthUsed: true });
    await cancel(arun, ids[0]);
    expect(await stored(ids[2])).toEqual({ paidMinutes: 90, unpaidMinutes: 0, monthUsed: false });
    const steps = (await as(of, () => permissions.one(of.owner, ids[2]))).steps;
    expect(steps.map(({ kind, before }) => [kind, before?.unpaidMinutes])).toEqual([['RECORDED', undefined], ['RECOUNTED', 90]]);
    expect(await as(of, () => permissions.list(of.owner, { month: '2026-12' }))).toMatchObject({ data: [{ name: 'Arun', used: 2, left: 0, requests: [{ status: 'CANCELLED' }, { status: 'APPROVED' }, { status: 'APPROVED' }] }, { name: 'Ravi', used: 0, left: 2, requests: [] }] });
  });

  it('half a day of leave can stand for it: then it is leave, and no permission is used', async () => {
    const { of, arun, ravi } = await office();
    const sent = await ask(arun, { date: '2026-12-16', from: '15:30', to: '18:00', over: 'HALF_DAY_LEAVE' });
    expect(sent).toMatchObject({ status: 'WAITING', asLeave: { requestId: sent.id, shortName: 'Casual' }, count: { minutes: 150, usedAfter: 0, over: { choice: 'HALF_DAY_LEAVE', halfDay: { part: 'SECOND' } } } });
    expect(await prisma.hrLeaveRequest.findUniqueOrThrow({ where: { requestId: sent.id } })).toMatchObject({ part: 'SECOND', askedFrom: 930, askedTo: 1080 });
    await as(of, () => team.decide(ravi.user, headers(ravi), sent.id, { decision: 'APPROVED', seen: { days: 0.5, unpaidDays: 0 } }));
    expect(await own(arun)).toMatchObject({ used: 0, requests: [{ status: 'APPROVED', asLeave: { shortName: 'Casual' }, cancel: 'HERE' }] });
    expect((await cancel(arun, sent.id)).status).toBe('CANCELLED');
  });

  it('leave cannot lie on it: the half that it touches is taken', async () => {
    const { of, arun } = await office();
    await record(of, arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
    const leaveOn = async (part: 'WHOLE' | 'FIRST' | 'SECOND') => (await as(of, async () => leave.record(of.owner, { employeeIds: [arun.id], typeId: await casual(of), from: '2026-12-16', to: '2026-12-16', part, preview: true }))).results[0];
    expect(await leaveOn('WHOLE')).toMatchObject({ ok: false, code: 'OVERLAPS', problem: 'They have permission on 16 December 2026 already.' });
    expect((await leaveOn('SECOND')).ok).toBe(false);
    expect((await leaveOn('FIRST')).ok).toBe(true);
  });

  it('HR sees it in Approvals, and decides many at once', async () => {
    const { of, arun, ravi } = await office();
    const { id } = await ask(arun, { date: '2026-12-16', from: '16:00', to: '18:00' });
    const lines = async (tab: 'WAITING' | 'MANAGERS') => ((await as(of, () => approvals.list(of.owner, { tab, kind: 'PERMISSION' }))) as ApprovalsPage<Approval>).data;
    expect(await lines('WAITING')).toEqual([]);
    expect(await lines('MANAGERS')).toMatchObject([{ id, name: 'Arun', date: '2026-12-16', waitingFor: { name: 'Ravi' }, permission: { from: '16:00', to: '18:00', minutes: 120, unpaidMinutes: 0, used: 0, perMonth: 2 } }]);
    expect(await as(of, () => decideMany.decide(of.owner, { requests: [{ id, seen: { minutes: 120, unpaidMinutes: 0 } }], decision: 'APPROVED' }))).toMatchObject({ done: 1, results: [{ kind: 'PERMISSION', ok: true }] });
    expect((await as(of, () => team.list(ravi.user, headers(ravi), { tab: 'decided' }))).data).toMatchObject([{ id, kind: 'PERMISSION', decided: { inPlaceOfYou: true } }]);
    const decided = await as(of, () => approvals.list(of.owner, { tab: 'DECIDED', kind: 'PERMISSION' }));
    expect(decided.data).toMatchObject([{ id, decision: 'APPROVED', permission: { minutes: 120, unpaidMinutes: 0, reason: 'To the bank' } }]);
  });

  it('HR changes the times, and the month is counted again', async () => {
    const { of, arun } = await office();
    const { id } = await record(of, arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
    const change = (more: object) => as(of, () => permissions.change(of.owner, id!, { date: '2026-12-16', from: '15:00', to: '18:00', reason: 'It took longer', ...more }));
    expect(await change({ preview: true })).toMatchObject({ minutes: 180, over: { minutes: 60 } });
    expect(await stored(id!)).toMatchObject({ paidMinutes: 60 });
    await change({ version: 1 });
    expect(await stored(id!)).toEqual({ paidMinutes: 120, unpaidMinutes: 60, monthUsed: false });
    expect(await refusal(change({ version: 1, to: '17:30' }))).toBe('409 CHANGED_MEANWHILE');
    await as(of, () => permissions.cancel(of.owner, id!, { reason: 'Not needed' }));
    expect(await refusal(change({}))).toBe('409 ALREADY_CANCELLED');
  });

  it('one that is paid keeps its place in the month when HR changes its times', async () => {
    const { of, arun } = await office();
    const ids: string[] = [];
    for (const date of ['2026-12-17', '2026-12-18', '2026-12-21']) ids.push((await record(of, arun, { date, from: '10:00', to: '11:30' })).id!);
    await as(of, () => permissions.change(of.owner, ids[0], { date: '2026-12-17', from: '11:00', to: '12:30', reason: 'One hour later' }));
    expect(await Promise.all(ids.map(stored))).toMatchObject([{ paidMinutes: 90, monthUsed: false }, { paidMinutes: 90, monthUsed: false }, { paidMinutes: 0, monthUsed: true }]);
    await as(of, () => permissions.change(of.owner, ids[2], { date: '2026-12-21', from: '11:00', to: '12:00', reason: 'Shorter' }));
    expect(await stored(ids[2])).toEqual({ paidMinutes: 0, unpaidMinutes: 60, monthUsed: true });
  });

  it('new dates of half a day that was asked for as permission: the times of then go', async () => {
    const { of, arun } = await office();
    const { id } = await record(of, arun, { date: '2026-12-16', from: '15:30', to: '18:00', over: 'HALF_DAY_LEAVE' });
    await as(of, () => leave.change(of.owner, id!, { from: '2026-12-16', to: '2026-12-16', part: 'WHOLE', reason: 'All day after all' } as never));
    expect(await prisma.hrLeaveRequest.findUniqueOrThrow({ where: { requestId: id! } })).toMatchObject({ part: 'WHOLE', askedFrom: null, askedTo: null });
  });

  it('HR pays for nothing in their own past by a permission of their own', async () => {
    const of = await company();
    const meena = await hire(of, 'Meena');
    await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, userId: meena.user.id }, data: { roleId: roles[RoleName.ADMIN], isHr: true } });
    const hr = { ...meena.user, role: RoleName.ADMIN, isHr: true, permissions: RIGHTS, tenantShopIds: [of.shop] } as RequestUser;
    const at = { from: '10:00', to: '11:30' };
    const [first, second] = [(await record(of, meena, { date: '2026-12-17', ...at })).id!, (await record(of, meena, { date: '2026-12-18', ...at })).id!];
    const past = (await record(of, meena, { date: '2026-12-10', ...at })).id!;
    const unpaid = { paidMinutes: 0, unpaidMinutes: 90, monthUsed: true };
    expect(await stored(past)).toEqual(unpaid);
    await cancel(meena, first);
    expect(await stored(past)).toEqual(unpaid);
    await as(of, () => permissions.change(hr, second, { date: '2027-01-05', ...at, reason: 'Next month' }));
    expect(await stored(past)).toEqual(unpaid);
    const third = (await record(of, meena, { date: '2026-12-21', ...at })).id!;
    await as(of, () => permissions.cancel(hr, third, { reason: 'Not needed' }));
    expect(await stored(past)).toEqual(unpaid);
    // The Owner does, by whatever they change about it.
    const last = (await record(of, meena, { date: '2026-12-21', ...at })).id!;
    await as(of, () => permissions.cancel(of.owner, last, { reason: 'Not needed' }));
    expect(await stored(past)).toEqual({ paidMinutes: 90, unpaidMinutes: 0, monthUsed: false });
  });

  it('nor by half a day of leave that stands for one', async () => {
    const of = await company();
    const meena = await hire(of, 'Meena');
    const hr = { ...meena.user, role: RoleName.ADMIN, isHr: true, permissions: RIGHTS, tenantShopIds: [of.shop] } as RequestUser;
    const typeId = await casual(of);
    const onLeave = async (from: string, to = from) => (await as(of, () => leave.record(of.owner, { key: randomUUID(), typeId, employeeIds: [meena.id], from, to, part: 'WHOLE', reason: 'Family' } as never))).results[0].requestId!;
    const paidHalves = (requestId: string) => prisma.hrLeaveDay.count({ where: { requestId, paid: true } });
    // 4.5 days: four are taken ahead, so half of the past day is unpaid.
    const ahead = await onLeave('2026-12-21', '2026-12-24');
    const past = await onLeave('2026-12-10');
    expect(await paidHalves(past)).toBe(1);
    await as(of, () => leave.cancel(hr, ahead, { reason: 'Not needed' } as never));
    expect(await paidHalves(past)).toBe(1);
    const { id } = await as(of, () => permissions.record(hr, { employeeId: meena.id, key: randomUUID(), reason: 'Bank', date: '2026-12-30', from: '15:30', to: '18:00', over: 'HALF_DAY_LEAVE' }));
    expect(await paidHalves(id!)).toBe(1);
    expect(await paidHalves(past)).toBe(1);
  });

  it('for a closed day an Owner gets none at once, and a request goes past the manager to who can open the month', async () => {
    const { of, arun } = await office();
    const owner = await hire(of, 'The Owner', undefined, { isOwner: true });
    for (const who of [owner, arun]) await close(who, '2026-12-11');
    const at = { from: '16:00', to: '17:00' };
    expect(await refusal(ask(owner, { date: '2026-12-11', ...at }))).toBe('409 MONTH_LOCKED');
    expect(await ask(owner, { date: '2026-12-10', ...at })).toMatchObject({ status: 'APPROVED', monthClosed: false });
    expect(await ask(arun, { date: '2026-12-11', ...at })).toMatchObject({ status: 'WAITING', monthClosed: true, waitingFor: { as: 'OWNER' } });
    expect(await ask(arun, { date: '2026-12-10', ...at })).toMatchObject({ status: 'WAITING', monthClosed: false, waitingFor: { as: 'MANAGER', name: 'Ravi' } });
  });

  it('the first day to ask for is an open one for an Owner, and the same as before for everybody else', async () => {
    const { of, arun } = await office();
    const owner = await hire(of, 'The Owner', undefined, { isOwner: true });
    for (const who of [owner, arun]) for (const day of ['2026-12-07', '2026-12-08']) await close(who, day);
    expect([(await own(owner)).firstDay, (await own(arun)).firstDay]).toEqual(['2026-12-09', '2026-12-07']);
    const at = { from: '16:00', to: '17:00' };
    expect([await refusal(ask(owner, { date: '2026-12-08', ...at })), await refusal(ask(owner, { date: '2026-12-09', ...at })), await refusal(ask(arun, { date: '2026-12-07', ...at }))]).toEqual(['409 MONTH_LOCKED', 'done', 'done']);
  });

  it('one from before the shift was changed still takes its time', async () => {
    const { of, arun } = await office();
    await record(of, arun, { date: '2026-12-16', from: '10:00', to: '12:00' });
    const { id: later } = await prisma.shift.create({ data: { companyId: of.companyId, name: 'Late', versions: { create: { companyId: of.companyId, starts: 660, ends: 1200, restFrom: 840, restTo: 900, graceMinutes: 10 } } } as never });
    await as(of, () => roster.changeDays(of.owner, { employeeIds: [arun.id], from: '2026-12-16', to: '2026-12-16', change: 'SHIFT', shiftId: later } as never));
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '11:30', to: '12:30' }))).toBe('409 OVERLAPS');
    expect(await refusal(preview(arun, { date: '2026-12-16', from: '12:00', to: '13:00' }))).toBe('done');
  });

  describe('the page of one person for their manager', () => {
    const member = (who: Person, { id }: Person) => as(who.of, () => teamToday.member(who.user, headers(who), id));
    const askLeave = async (who: Person, from: string, to = from, part = 'WHOLE') =>
      as(who.of, async () => myLeave.ask(who.user, headers(who), { typeId: await casual(who.of), from, to, part, key: randomUUID(), reason: 'My sister marries', phoneTime: new Date().toISOString() } as never));

    it('has leave and permission without the type, the reason, a balance, or what is unpaid', async () => {
      const { of, ravi, arun } = await office();
      const waiting = await askLeave(arun, '2026-12-28', '2026-12-29');
      // More days than there are, so a part of it is unpaid.
      await as(of, async () => leave.record(of.owner, { employeeIds: [arun.id], typeId: await casual(of), from: '2026-12-17', to: '2026-12-24', part: 'WHOLE', reason: 'Fever since Monday', key: randomUUID() } as never));
      const first = await ask(arun, { date: '2026-12-15', from: '16:00', to: '18:30' });
      await decide(ravi, first.id);
      const second = await ask(arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
      const answer = await member(ravi, arun);
      expect(await prisma.hrLeaveDay.count({ where: { employeeId: arun.id, paid: false } })).toBeGreaterThan(0);
      expect(answer.leave!.requests).toEqual([
        { id: waiting.id, from: '2026-12-28', to: '2026-12-29', part: 'WHOLE', days: 2, status: 'WAITING', approvalId: waiting.id },
        { id: expect.any(String), from: '2026-12-17', to: '2026-12-24', part: 'WHOLE', days: 7, status: 'APPROVED', approvalId: null },
      ]);
      expect(answer.permission).toEqual({
        month: '2026-12', used: 1, limit: 2,
        requests: [
          { id: second.id, date: '2026-12-16', from: '16:00', to: '17:00', minutes: 60, status: 'WAITING', approvalId: second.id },
          { id: first.id, date: '2026-12-15', from: '16:00', to: '18:30', minutes: 150, status: 'APPROVED', approvalId: null },
        ],
      });
      const text = JSON.stringify(answer);
      expect(text).not.toMatch(/casual|sister|fever|bank|paid|balance|reason|type/i);
      expect(text).not.toContain(await casual(of));
      // What it opens is there for them.
      expect((await as(of, () => team.one(ravi.user, headers(ravi), answer.leave!.requests[0].approvalId!))).id).toBe(waiting.id);
    });

    it('only the one who has a request now can open it', async () => {
      const of = await company();
      const upper = await hire(of, 'Upper');
      const ravi = await hire(of, 'Ravi', upper);
      const arun = await hire(of, 'Arun', ravi);
      const own = await askLeave(ravi, '2026-12-28');
      await ask(arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
      expect((await member(upper, ravi)).leave!.requests[0].approvalId).toBe(own.id);
      const asOwner = (await as(of, () => teamToday.member({ ...of.owner, appDeviceId: 'phone-owner' }, { 'x-client': 'hr-app', 'x-device-id': 'phone-owner' }, arun.id)));
      expect(asOwner.permission!.requests.map(({ status, approvalId }) => [status, approvalId])).toEqual([['WAITING', null]]);
      expect(await refusal(member(upper, arun))).toBe('404 PERSON_NOT_FOUND');
    });

    it('a request of somebody who got the HR role since is only for the Owner', async () => {
      const { of, ravi, arun } = await office();
      await askLeave(arun, '2026-12-28');
      await ask(arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
      const idsOf = async () => { const { leave: ofLeave, permission } = await member(ravi, arun); return [ofLeave!.requests[0].approvalId, permission!.requests[0].approvalId]; };
      expect((await idsOf()).every(Boolean)).toBe(true);
      await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, userId: arun.user.id }, data: { isHr: true } });
      expect(await idsOf()).toEqual([null, null]);
    });

    it('more permission than the company allows is not told', async () => {
      const { ravi, arun } = await office();
      for (const day of ['14', '15', '16']) await decide(ravi, (await ask(arun, { date: `2026-12-${day}`, from: '16:00', to: '17:00' })).id);
      const { permission } = await member(ravi, arun);
      expect(permission).toMatchObject({ used: 2, limit: 2 });
      expect(permission!.requests).toHaveLength(3);
    });

    it('half a day of leave that stands for a permission is only with the leave', async () => {
      const { ravi, arun } = await office();
      const { id } = await ask(arun, { date: '2026-12-16', from: '15:30', to: '18:30', over: 'HALF_DAY_LEAVE' });
      const { leave: ofLeave, permission } = await member(ravi, arun);
      expect(ofLeave!.requests).toEqual([{ id, from: '2026-12-16', to: '2026-12-16', part: 'SECOND', days: 0.5, status: 'WAITING', approvalId: id }]);
      expect(permission).toMatchObject({ used: 0, requests: [] });
    });

    it('a part that is switched off is null', async () => {
      const { ravi, arun } = await office();
      await askLeave(arun, '2026-12-28');
      const parts = async () => { const { leave: ofLeave, permission } = await member(ravi, arun); return [ofLeave !== null, permission !== null]; };
      try {
        expect(await parts()).toEqual([true, true]);
        off.add('hr-permission');
        expect(await parts()).toEqual([true, false]);
        off.delete('hr-permission');
        off.add('hr-leave');
        expect(await parts()).toEqual([false, false]);
      } finally {
        off.clear();
      }
    });

    it('leave that ended more than 12 months ago is not there any more', async () => {
      const { of, ravi, arun } = await office();
      const { id } = await askLeave(arun, '2026-12-28');
      await prisma.hrRequest.update({ where: { id }, data: { status: 'REJECTED', waitingAs: null, approverId: null, waitingSince: null, decidedAt: new Date(), decidedById: of.owner.id } });
      expect((await member(ravi, arun)).leave!.requests).toMatchObject([{ id, days: 1, status: 'REJECTED', approvalId: null }]);
      jest.setSystemTime(new Date('2027-12-28T10:00:00+05:30'));
      expect((await member(ravi, arun)).leave!.requests).toHaveLength(1);
      jest.setSystemTime(new Date('2027-12-29T10:00:00+05:30'));
      expect((await member(ravi, arun)).leave!.requests).toEqual([]);
    });
  });

  it('nobody of another company sees it', async () => {
    const [{ of, arun }, other] = [await office(), await office()];
    const { id } = await record(of, arun, { date: '2026-12-16', from: '16:00', to: '17:00' });
    expect(await refusal(as(other.of, () => permissions.one(other.of.owner, id!)))).toBe('404 NOT_FOUND');
    expect(await refusal(cancel(other.arun, id!))).toBe('404 REQUEST_NOT_FOUND');
  });
});
