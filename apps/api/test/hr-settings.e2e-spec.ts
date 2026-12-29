import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException, INestApplication } from '@nestjs/common';
import { BillingCycle, MembershipStatus, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import request = require('supertest');
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { AuthService } from '../src/modules/auth/auth.service';
import { assertDepartmentOpen, DepartmentsService } from '../src/modules/employees/departments.service';
import type { ChangeDepartmentDto } from '../src/modules/employees/dto/change-department.dto';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { hrContact } from '../src/modules/hr-settings/hr-contact';
import type { SetHrSettingDto } from '../src/modules/hr-settings/hr-settings.dto';
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { StaffPhonesService } from '../src/modules/staff-logins/staff-phones.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { unwrap } from './helpers/e2e-http';
import { openHr } from './helpers/open-hr';

const TODAY = '2026-12-24';
const FLAG = 'Flag its check-ins until HR approves the phone';
const ACCEPT = 'Approve it at once and sign the old phone out';
const START = { id: null, value: 'FLAG', text: FLAG, from: null, by: null, reason: null };

/** Status with the code or the named field of a refusal, or 'done'. */
const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
  if (!error.getStatus) throw error;
  const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
  return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
});

/** The rules on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('HR settings, the contact person and departments (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let settings: HrSettingsService;
  let departments: DepartmentsService;
  let employees: EmployeesService;
  let phones: StaffPhonesService;
  let history: HrHistoryService;
  let roles: Record<string, string>;
  const companies: string[] = [];
  const users: string[] = [];
  /** Companies without hr-people. */
  const switchedOff = new Set<string>();
  const withoutAttendance = new Set<string>();
  /** Companies with the switch hr-leave. */
  const withLeave = new Set<string>();
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; hr: RequestUser; name: string };

  /** Joined on the given day, so that who came first is certain. */
  async function member(companyId: string, role: RoleName, more: Partial<Prisma.CompanyMembershipUncheckedCreateInput> & { name?: string } = {}): Promise<string> {
    const { name = `Login ${++seq}`, ...place } = more;
    const { id } = await prisma.user.create({ data: { name, email: `hset-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { joinedAt: new Date('2026-06-01'), ...place, userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  async function company(timeZone?: string): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HT${tag}${n}`, companyName: `Settings ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const name = `Owner ${n}`;
    const id = await member(companyId, RoleName.OWNER, { name, joinedAt: new Date('2026-02-01') });
    return { companyId, name, hr: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write'] } };
  }

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: Company, fn: (hr: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.hr));
  };
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  const set = (of: Company, key: string, more: Partial<SetHrSettingDto> = {}) => as(of, (hr) => settings.set(hr, key, { value: 'ACCEPT', from: TODAY, reason: 'New phones', ...more }));
  const name = (of: Company, userId: string | null, more: Partial<SetHrSettingDto> = {}) => set(of, 'HR_CONTACT', { value: userId, reason: 'Named', ...more });
  const settingOf = async (of: Company, key: string) => (await as(of, (hr) => settings.list(hr))).find((one) => one.key === key)!;
  const takeBack = (of: Company, key: string, id: string | null, version?: number) => as(of, (hr) => settings.takeBack(hr, key, id!, version));
  const lines = async (of: Company) => (await as(of, (hr) => history.list(hr, { kind: 'setup', take: 100 }))).data.reverse();

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const office = new HrOffice({ isEnabled: async (companyId: string, feature: string) => (feature === 'hr-people' && !switchedOff.has(companyId)) || (feature === 'hr-attendance' && !withoutAttendance.has(companyId)) || (feature === 'hr-leave' && withLeave.has(companyId)) } as never);
    settings = new HrSettingsService(prisma, audit, office);
    departments = new DepartmentsService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    phones = new StaffPhonesService(prisma, audit);
    history = new HrHistoryService(prisma, office);
  });
  // 10:00 in India.
  beforeEach(() => { at(`${TODAY}T04:30:00.000Z`); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('runs as a database user that row-level security applies to', async () => {
    const [role] = await prisma.$queryRaw<{ bypasses: boolean }[]>`SELECT (rolsuper OR rolbypassrls) AS bypasses FROM pg_roles WHERE rolname = current_user`;
    expect(role.bypasses).toBe(false);
  });

  describe('a setting', () => {
    it('has its start value until somebody changes it', async () => {
      const of = await company();
      expect(await as(of, (hr) => settings.list(hr))).toEqual([
        { key: 'NEW_PHONE', version: 0, now: START, coming: [], earlier: [], whoMayChange: 'HR', problem: null },
        { key: 'HR_CONTACT', version: 0, now: { ...START, value: null, text: 'The Owner' }, coming: [], earlier: [], whoMayChange: 'HR', problem: null },
        { key: 'FORGOTTEN_CHECK_OUT', version: 0, now: { ...START, value: 'CLOSE', text: 'The day ends with the shift, and HR confirms the time' }, coming: [], earlier: [], whoMayChange: 'HR', problem: null },
        { key: 'CORRECTION_DAYS', version: 0, now: { ...START, value: 7, text: '7 days back' }, coming: [], earlier: [], whoMayChange: 'HR', problem: null },
      ]);
    });

    it('changes from a day on, shows what comes and what was, and a coming change can be taken back', async () => {
      const of = await company();
      const by = of.name;
      const first = await set(of, 'NEW_PHONE');
      expect(first).toEqual({ key: 'NEW_PHONE', version: 1, now: { id: expect.any(String), value: 'ACCEPT', text: ACCEPT, from: TODAY, by, reason: 'New phones' }, coming: [], earlier: [], whoMayChange: 'HR', problem: null });
      await set(of, 'NEW_PHONE', { value: 'ACCEPT', from: '2027-03-01', reason: 'Again' });
      const both = await set(of, 'NEW_PHONE', { value: 'FLAG', from: '2027-01-15', reason: 'Until March' });
      expect([both.version, both.now.from, both.coming.map(({ from }) => from)]).toEqual([3, TODAY, ['2027-01-15', '2027-03-01']]);

      const rest = await takeBack(of, 'NEW_PHONE', both.coming[0].id, 3);
      expect([rest.version, rest.coming.map(({ from }) => from)]).toEqual([4, ['2027-03-01']]);
      expect(await refusal(takeBack(of, 'NEW_PHONE', both.coming[0].id))).toBe('404');
      expect(await refusal(takeBack(of, 'NEW_PHONE', rest.now.id))).toBe('409 SETTING_HAS_STARTED');
      expect(await refusal(takeBack(of, 'HR_CONTACT', rest.coming[0].id))).toBe('404');

      at('2027-03-01T04:30:00.000Z');
      const later = await settingOf(of, 'NEW_PHONE');
      expect([later.now.from, later.coming, later.earlier.map(({ from }) => from)]).toEqual(['2027-03-01', [], [TODAY]]);
      const setting = { field: 'setting', from: null, to: 'NEW_PHONE' };
      expect((await lines(of)).map(({ action, by: who, reason, changes }) => ({ action, who, reason, changes }))).toEqual([
        { action: 'SETTING_SET', who: by, reason: 'New phones', changes: [setting, { field: 'value', from: 'FLAG', to: 'ACCEPT' }, { field: 'from', from: null, to: TODAY }] },
        { action: 'SETTING_SET', who: by, reason: 'Again', changes: [setting, { field: 'value', from: 'ACCEPT', to: 'ACCEPT' }, { field: 'from', from: null, to: '2027-03-01' }] },
        { action: 'SETTING_SET', who: by, reason: 'Until March', changes: [setting, { field: 'value', from: 'ACCEPT', to: 'FLAG' }, { field: 'from', from: null, to: '2027-01-15' }] },
        { action: 'SETTING_TAKEN_BACK', who: by, reason: null, changes: [setting, { field: 'value', from: 'FLAG', to: 'ACCEPT' }, { field: 'from', from: '2027-01-15', to: null }] },
      ]);
    });

    it('a number and a choice are kept as they are, and stand in the history as text', async () => {
      const of = await company();
      expect((await set(of, 'CORRECTION_DAYS', { value: 1 })).now).toMatchObject({ value: 1, text: '1 day back' });
      expect((await set(of, 'CORRECTION_DAYS', { value: 14, from: '2027-01-01' })).coming).toMatchObject([{ value: 14, text: '14 days back' }]);
      expect((await set(of, 'FORGOTTEN_CHECK_OUT', { value: 'LEAVE_OPEN' })).now).toMatchObject({ value: 'LEAVE_OPEN', text: 'The day stays open until HR enters the time' });
      expect((await lines(of)).map(({ changes }) => changes[1])).toEqual([{ field: 'value', from: '7', to: '1' }, { field: 'value', from: '1', to: '14' }, { field: 'value', from: 'CLOSE', to: 'LEAVE_OPEN' }]);
    });

    it('about attendance is there only with attendance, and a saved value goes on', async () => {
      const of = await company();
      await set(of, 'CORRECTION_DAYS', { value: 14 });
      withoutAttendance.add(of.companyId);
      expect((await as(of, (hr) => settings.list(hr))).map(({ key }) => key)).toEqual(['NEW_PHONE', 'HR_CONTACT']);
      for (const [key, value] of [['CORRECTION_DAYS', 3], ['FORGOTTEN_CHECK_OUT', 'LEAVE_OPEN']] as const) expect(await refusal(set(of, key, { value }))).toBe('404 SETTING_UNKNOWN');
      withoutAttendance.delete(of.companyId);
      expect((await settingOf(of, 'CORRECTION_DAYS')).now.value).toBe(14);
    });

    it('starts today or up to one year later', async () => {
      const of = await company();
      for (const from of ['2026-12-23', '2026-11-01', '2027-12-25']) expect(await refusal(set(of, 'NEW_PHONE', { from }))).toBe('400 from');
      expect((await set(of, 'NEW_PHONE', { from: '2027-12-24' })).coming).toHaveLength(1);
    });

    it('is replaced by a second change for the same day, and the history keeps both; saving it as it is writes nothing', async () => {
      const of = await company();
      // Nothing changes: this holds today already.
      expect(await set(of, 'NEW_PHONE', { value: 'FLAG' })).toMatchObject({ version: 0, now: START });
      const first = await set(of, 'NEW_PHONE');
      const second = await set(of, 'NEW_PHONE', { value: 'FLAG', reason: 'Too early' });
      expect(second).toMatchObject({ version: 2, now: { id: first.now.id, value: 'FLAG', from: TODAY, reason: 'Too early' }, earlier: [] });
      expect(await set(of, 'NEW_PHONE', { value: 'FLAG', reason: 'Too early', version: 2 })).toEqual(second);
      expect((await lines(of)).map(({ reason, changes }) => [reason, changes[1]])).toEqual([
        ['New phones', { field: 'value', from: 'FLAG', to: 'ACCEPT' }],
        ['Too early', { field: 'value', from: 'ACCEPT', to: 'FLAG' }],
      ]);
      expect(await prisma.auditLog.count({ where: { companyId: of.companyId, entityType: 'HR_SETTING' } })).toBe(2);
    });

    it('three numbers in one setting: the same ones again change nothing, and the history says them', async () => {
      const of = await company();
      withLeave.add(of.companyId);
      const days = { remind: 2, toHr: 3, tellOwner: 5 };
      const first = await set(of, 'UNANSWERED', { value: days, reason: 'We are few' });
      expect(first).toMatchObject({ version: 1, now: { value: days, text: 'Reminder after 2 days, to HR after 3 days, the Owner is told after 5 days' } });
      expect(await set(of, 'UNANSWERED', { value: { ...days }, reason: 'We are few' })).toEqual(first);
      expect((await lines(of)).map(({ changes }) => changes[1])).toEqual([{ field: 'unanswered', from: '1, 2, 4', to: '2, 3, 5' }]);
    });

    it('names in the history which value was set or taken back, also when the same one holds before', async () => {
      const of = await company();
      const { coming: [{ id }] } = await set(of, 'NEW_PHONE', { value: 'FLAG', from: '2027-03-01', reason: 'Stay strict' });
      await takeBack(of, 'NEW_PHONE', id);
      const value = { field: 'value', from: 'FLAG', to: 'FLAG' };
      expect((await lines(of)).map(({ action, changes }) => [action, changes[1]])).toEqual([['SETTING_SET', value], ['SETTING_TAKEN_BACK', value]]);
    });

    it('shows at most 20 earlier values', async () => {
      const of = await company();
      for (let day = 1; day <= 23; day += 1) {
        at(`2027-01-${String(day).padStart(2, '0')}T04:30:00.000Z`);
        await set(of, 'NEW_PHONE', { value: day % 2 ? 'ACCEPT' : 'FLAG', from: `2027-01-${String(day).padStart(2, '0')}` });
      }
      const { now, earlier } = await settingOf(of, 'NEW_PHONE');
      expect([now.from, earlier.length, earlier[0].from, earlier[19].from]).toEqual(['2027-01-23', 20, '2027-01-22', '2027-01-03']);
    });

    it("starts at midnight in the company's time zone", async () => {
      const [chennai, newYork] = [await company(), await company('America/New_York')];
      const coming = new Map<Company, string | null>();
      for (const of of [chennai, newYork]) coming.set(of, (await set(of, 'NEW_PHONE', { from: '2026-12-25' })).coming[0].id);
      at('2026-12-24T18:29:00.000Z');
      expect((await settingOf(chennai, 'NEW_PHONE')).now.value).toBe('FLAG');
      at('2026-12-24T18:31:00.000Z');
      expect(await settingOf(chennai, 'NEW_PHONE')).toMatchObject({ now: { value: 'ACCEPT' }, coming: [] });
      expect(await refusal(takeBack(chennai, 'NEW_PHONE', coming.get(chennai)!))).toBe('409 SETTING_HAS_STARTED');
      expect(await refusal(set(chennai, 'NEW_PHONE', { value: 'FLAG', from: '2026-12-24' }))).toBe('400 from');
      expect(await settingOf(newYork, 'NEW_PHONE')).toMatchObject({ now: { value: 'FLAG' }, coming: [{ from: '2026-12-25' }] });
      expect(await refusal(takeBack(newYork, 'NEW_PHONE', coming.get(newYork)!))).toBe('done');
    });

    it('two people at the same moment: one saves, the other hears who changed it and when', async () => {
      const of = await company();
      const second = { ...of, hr: { ...of.hr, id: await member(of.companyId, RoleName.OWNER, { name: 'Second owner' }) } };
      const results = await Promise.allSettled([
        set(of, 'NEW_PHONE', { version: 0, from: '2027-01-01' }), set(second, 'NEW_PHONE', { version: 0, from: '2027-02-01' }),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const winner = results[0].status === 'fulfilled' ? of.name : 'Second owner';
      const { reason } = results.find((one): one is PromiseRejectedResult => one.status === 'rejected')!;
      expect(reason.getStatus()).toBe(409);
      expect(reason.getResponse()).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: winner, at: expect.stringMatching(/^2026-12-24T04:30:00\.\d{3}Z$/) } });
      expect(await settingOf(of, 'NEW_PHONE')).toMatchObject({ version: 1, coming: [{ by: winner }] });
      // An older form sends no version. The number of one setting says nothing about another one.
      expect(await refusal(set(second, 'NEW_PHONE', { from: '2027-03-01' }))).toBe('done');
      expect(await refusal(name(of, null, { version: 0 }))).toBe('done');
    });

    it('an old page stays old after a change was taken back', async () => {
      const of = await company();
      const { coming: [{ id }] } = await set(of, 'NEW_PHONE', { from: '2027-01-01', version: 0 });
      expect(await refusal(takeBack(of, 'NEW_PHONE', id, 0))).toBe('409 CHANGED_MEANWHILE');
      expect(await takeBack(of, 'NEW_PHONE', id, 1)).toMatchObject({ version: 2, now: START, coming: [] });
      for (const version of [0, 1]) expect(await refusal(set(of, 'NEW_PHONE', { version }))).toBe('409 CHANGED_MEANWHILE');
    });

    it('belongs to one company: another one reads nothing and takes nothing back', async () => {
      const [mine, theirs] = [await company(), await company()];
      const { coming: [{ id }] } = await set(theirs, 'NEW_PHONE', { from: '2027-01-01' });
      expect(await settingOf(mine, 'NEW_PHONE')).toMatchObject({ version: 0, now: START, coming: [] });
      expect(await refusal(takeBack(mine, 'NEW_PHONE', id))).toBe('404');
      const read = (of: Company) => as(of, async () => [await prisma.hrCompanyRule.count(), await prisma.hrSettingVersion.count()]);
      expect([await read(mine), await read(theirs)]).toEqual([[0, 0], [1, 1]]);
      const row = { companyId: theirs.companyId, key: 'HR_CONTACT' };
      await expect(as(mine, (hr) => prisma.hrCompanyRule.create({ data: { ...row, value: 'x', validFrom: new Date(TODAY), reason: 'x', setById: hr.id } }))).rejects.toThrow();
      await expect(as(mine, (hr) => prisma.hrSettingVersion.create({ data: { ...row, version: 9, changedById: hr.id, changedAt: new Date() } }))).rejects.toThrow();
    });
  });

  describe('the contact person for HR', () => {
    const contact = (of: Company) => as(of, () => hrContact(prisma, of.companyId));
    const nameOf = async (of: Company) => (await contact(of))?.name ?? null;
    const place = (of: Company, userId: string, data: Prisma.CompanyMembershipUncheckedUpdateInput) => prisma.companyMembership.update({ where: { userId_companyId: { userId, companyId: of.companyId } }, data });

    it('is the Owner who joined first while nobody is named', async () => {
      const of = await company();
      await member(of.companyId, RoleName.OWNER, { name: 'Later owner', joinedAt: new Date('2026-05-01') });
      const first = await member(of.companyId, RoleName.OWNER, { name: 'First owner', joinedAt: new Date('2026-01-01') });
      await member(of.companyId, RoleName.SALES, { name: 'Works for HR', isHr: true, joinedAt: new Date('2025-01-01') });
      expect(await contact(of)).toEqual({ userId: first, name: 'First owner', role: 'OWNER' });
      await place(of, first, { status: MembershipStatus.SUSPENDED });
      expect(await nameOf(of)).toBe(of.name);
      // Asked by a job, outside any company.
      expect((await TenantContext.exit(() => hrContact(prisma, of.companyId)))?.name).toBe(of.name);
      await prisma.companyMembership.updateMany({ where: { companyId: of.companyId, role: { name: RoleName.OWNER } }, data: { status: MembershipStatus.REMOVED } });
      expect(await contact(of)).toBeNull();
    });

    it('can be an Owner or somebody who works for HR, and nobody else', async () => {
      const [of, other] = [await company(), await company()];
      const meena = await member(of.companyId, RoleName.SALES, { name: 'Meena', isHr: true });
      const alone = await member(of.companyId, RoleName.STAFF, { name: 'HR alone', isHr: true, joinedAt: new Date('2026-07-01') });
      const unfit = [
        await member(of.companyId, RoleName.ADMIN, { name: 'Admin', seesPay: true }),
        await member(of.companyId, RoleName.SALES, { name: 'Paused', isHr: true, status: MembershipStatus.SUSPENDED }),
        await member(other.companyId, RoleName.SALES, { name: 'Elsewhere', isHr: true }),
        randomUUID(),
      ];
      expect(await as(of, (hr) => settings.contacts(hr))).toEqual([
        { userId: of.hr.id, name: of.name, role: 'OWNER' }, { userId: meena, name: 'Meena', role: 'HR' }, { userId: alone, name: 'HR alone', role: 'HR' },
      ]);
      for (const userId of unfit) expect(await refusal(name(of, userId))).toBe('400 CONTACT_NOT_VALID');
      for (const value of [undefined, '', 5, { userId: meena }]) expect(await refusal(set(of, 'HR_CONTACT', { value }))).toBe('400 CONTACT_NOT_VALID');
      for (const from of ['2026-12-23', '2026-12-25']) expect(await refusal(name(of, meena, { from }))).toBe('400 from');

      expect(await name(of, alone)).toMatchObject({ now: { value: alone, text: 'HR alone', from: TODAY }, problem: null });
      expect(await contact(of)).toEqual({ userId: alone, name: 'HR alone', role: 'HR' });
      expect(await name(of, of.hr.id)).toMatchObject({ now: { value: of.hr.id, text: of.name }, problem: null });
      expect(await name(of, null)).toMatchObject({ version: 3, now: { value: null, text: 'The Owner', reason: 'Named' } });
      expect(await nameOf(of)).toBe(of.name);
      expect((await lines(of)).map(({ changes }) => changes[1])).toEqual([
        { field: 'userId', from: null, to: 'HR alone' }, { field: 'userId', from: 'HR alone', to: of.name }, { field: 'userId', from: of.name, to: null },
      ]);
    });

    type Step = (of: Company, meena: string) => Promise<unknown>;
    const DROPS: [string, Step, Step][] = [
      ['is paused in the company', (of, meena) => place(of, meena, { status: 'SUSPENDED' }), (of, meena) => place(of, meena, { status: 'ACTIVE' })],
      ['is blocked everywhere', (_, id) => prisma.user.update({ where: { id }, data: { isActive: false } }), (_, id) => prisma.user.update({ where: { id }, data: { isActive: true } })],
      ['was taken out of the company', (of, meena) => place(of, meena, { status: 'REMOVED', isHr: false }), (of, meena) => place(of, meena, { status: 'ACTIVE', isHr: true })],
      ['no longer works for HR', (of, meena) => place(of, meena, { isHr: false }), (of, meena) => place(of, meena, { isHr: true })],
      // Until then they stand for HR, also when the last day is known already.
      ['only sends check-ins after the last day', (of, meena) => place(of, meena, { workEndedAt: new Date('2026-12-23T18:30:00Z'), sendsUntil: new Date('2026-12-25T18:30:00Z') }), (of, meena) => place(of, meena, { workEndedAt: new Date('2026-12-31T18:30:00Z'), sendsUntil: new Date('2027-01-02T18:30:00Z') })],
    ];
    for (const [what, drop, bring] of DROPS) it(`is the Owner while the named login ${what}; the setting stays and says so`, async () => {
      const of = await company();
      const meena = await member(of.companyId, RoleName.SALES, { name: 'Meena', isHr: true });
      await name(of, meena);
      expect(await nameOf(of)).toBe('Meena');
      await drop(of, meena);
      expect(await contact(of)).toEqual({ userId: of.hr.id, name: of.name, role: 'OWNER' });
      expect(await settingOf(of, 'HR_CONTACT')).toMatchObject({ version: 1, now: { value: meena, text: 'Meena' }, problem: 'CONTACT_NOT_VALID' });
      await bring(of, meena);
      expect(await nameOf(of)).toBe('Meena');
      expect(await settingOf(of, 'HR_CONTACT')).toMatchObject({ problem: null });
    });

    it('changes at once also after the company moved to a time zone where it is still yesterday', async () => {
      const of = await company();
      const meena = await member(of.companyId, RoleName.SALES, { name: 'Meena', isHr: true });
      await name(of, meena);
      await prisma.tenantRegionalSettings.create({ data: { companyId: of.companyId, timeZone: 'America/New_York' } });
      expect(await name(of, null, { from: '2026-12-23' })).toMatchObject({ version: 2, now: { value: null, from: '2026-12-23' }, coming: [] });
      expect((await lines(of)).map(({ changes }) => changes[1])).toEqual([{ field: 'userId', from: null, to: 'Meena' }, { field: 'userId', from: 'Meena', to: null }]);
      at('2026-12-25T15:00:00.000Z');
      expect(await nameOf(of)).toBe(of.name);
      expect(await settingOf(of, 'HR_CONTACT')).toMatchObject({ now: { value: null, from: '2026-12-23' }, coming: [] });
    });

    it('starts at once in the new time zone when the same person is named again', async () => {
      const of = await company();
      const meena = await member(of.companyId, RoleName.SALES, { name: 'Meena', isHr: true });
      await name(of, meena);
      await prisma.tenantRegionalSettings.create({ data: { companyId: of.companyId, timeZone: 'America/New_York' } });
      expect(await name(of, meena, { from: '2026-12-23' })).toMatchObject({ version: 2, now: { value: meena, from: '2026-12-23' }, coming: [] });
    });
  });

  describe('a new phone', () => {
    type Worker = { of: Company; id: string; userId: string };
    async function worker(of: Company, role: RoleName = RoleName.STAFF, more: Parameters<typeof member>[2] = {}): Promise<Worker> {
      const userId = await member(of.companyId, role, more);
      const { id } = await as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, userId }));
      return { of, id, userId };
    }
    /** Signs in on a phone and makes the first call from it; a known one again. */
    async function use({ of, id, userId }: Worker, deviceId = `phone-${tag}-${++seq}`) {
      await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId, activeCompanyId: of.companyId, createdAt: new Date(Date.now() + 1), expiresAt: new Date('2030-01-01') } });
      jest.setSystemTime(Date.now() + 2);
      return { deviceId, state: await as(of, () => phones.seen({ companyId: of.companyId, employeeId: id, userId }, { deviceId, name: 'Pixel 8', appVersion: '1.0.0' })) };
    }
    const phoneOf = (who: Worker, deviceId: string) => prisma.staffPhone.findFirstOrThrow({ where: { employeeId: who.id, deviceId } });
    const approve = async (who: Worker, deviceId: string) => as(who.of, async (hr) => phones.approve(hr, who.id, (await phoneOf(who, deviceId)).id));
    const signedIn = async ({ userId }: Worker, deviceId: string) => (await prisma.session.count({ where: { userId, deviceId, revokedAt: null } })) > 0;
    const events = async (who: Worker) => (await prisma.hrHistory.findMany({ where: { employeeId: who.id, action: { startsWith: 'PHONE' } }, select: { action: true, actorId: true } })).map(({ action, actorId }) => `${action} ${actorId === who.userId ? 'person' : 'HR'}`).sort();
    /** What is left on the phones and sign-ins when a second phone was approved. */
    const outcome = async (who: Worker, first: string, second: string) => {
      const [old, fresh] = [await phoneOf(who, first), await phoneOf(who, second)];
      return {
        old: { state: old.state, removed: old.removedAt !== null, decidedAt: old.decidedAt, decidedById: old.decidedById, signedIn: await signedIn(who, first) },
        fresh: { state: fresh.state, removed: fresh.removedAt !== null, decided: fresh.decidedAt !== null, signedIn: await signedIn(who, second) },
      };
    };

    it('waits, as before, until the company accepts new phones', async () => {
      const who = await worker(await company());
      const [first, second] = [await use(who), await use(who)];
      expect([first.state, second.state]).toEqual(['APPROVED', 'WAITING']);
      expect(await signedIn(who, first.deviceId)).toBe(true);
      expect(await events(who)).toEqual(['PHONE_NEW person', 'PHONE_NEW person']);
    });

    it('is approved when it is first seen, exactly as when HR approves it', async () => {
      const [waits, accepts] = [await company(), await company()];
      await set(accepts, 'NEW_PHONE');
      const [byHr, atOnce] = [await worker(waits), await worker(accepts)];
      const [hrFirst, hrSecond] = [await use(byHr), await use(byHr)];
      await approve(byHr, hrSecond.deviceId);
      const [first, second] = [await use(atOnce), await use(atOnce)];
      expect(second.state).toBe('APPROVED');
      const done = await outcome(atOnce, first.deviceId, second.deviceId);
      expect(done).toEqual({ old: { state: 'REMOVED', removed: true, decidedAt: null, decidedById: null, signedIn: false }, fresh: { state: 'APPROVED', removed: false, decided: true, signedIn: true } });
      expect(done).toEqual(await outcome(byHr, hrFirst.deviceId, hrSecond.deviceId));
      expect((await phoneOf(atOnce, second.deviceId)).decidedById).toBe(atOnce.userId);
      expect(await events(byHr)).toEqual(['PHONE_APPROVED HR', 'PHONE_NEW person', 'PHONE_NEW person']);
      expect(await events(atOnce)).toEqual(['PHONE_APPROVED person', 'PHONE_NEW person', 'PHONE_NEW person']);
      const logged = await prisma.auditLog.findMany({ where: { companyId: accepts.companyId, entityType: 'STAFF_LOGIN' }, select: { newValues: true, userId: true } });
      expect(logged.map(({ newValues }) => (newValues as { event: string }).event).sort()).toEqual(['PHONE_APPROVED', 'PHONE_NEW', 'PHONE_NEW']);
      // The next call finds it approved and writes nothing.
      expect(await as(accepts, () => phones.seen({ companyId: accepts.companyId, employeeId: atOnce.id, userId: atOnce.userId }, { deviceId: second.deviceId, name: null, appVersion: null }))).toBe('APPROVED');
      expect(await events(atOnce)).toHaveLength(3);
    });

    const SEE_SALARIES: [string, RoleName, Parameters<typeof member>[2]][] = [
      ['the Owner', RoleName.OWNER, {}], ['HR', RoleName.SALES, { isHr: true }], ['HR alone', RoleName.STAFF, { isHr: true }], ['an Admin who may see salaries', RoleName.ADMIN, { seesPay: true }],
    ];
    for (const [login, role, marks] of SEE_SALARIES) it(`of a login that sees salaries always waits: ${login}`, async () => {
      const of = await company();
      await set(of, 'NEW_PHONE');
      const who = await worker(of, role, marks);
      const first = await use(who);
      expect((await use(who)).state).toBe('WAITING');
      expect([(await phoneOf(who, first.deviceId)).state, await signedIn(who, first.deviceId)]).toEqual(['APPROVED', true]);
    });

    it('of somebody whose pay is hidden always waits, and is accepted again once the pay is shown', async () => {
      const of = await company();
      await set(of, 'NEW_PHONE');
      const who = await worker(of);
      await use(who);
      await prisma.employee.update({ where: { id: who.id }, data: { payHiddenAt: new Date() } });
      expect((await use(who)).state).toBe('WAITING');
      await prisma.employee.update({ where: { id: who.id }, data: { payHiddenAt: null } });
      expect((await use(who)).state).toBe('APPROVED');
    });

    it('that was signed out before waits when it comes back, and the phone in use goes on', async () => {
      const of = await company();
      await set(of, 'NEW_PHONE');
      const who = await worker(of);
      const lost = await use(who);
      await as(of, async (hr) => phones.signOut(hr, who.id, (await phoneOf(who, lost.deviceId)).id));
      const own = await use(who);
      expect(own.state).toBe('APPROVED');
      expect((await use(who, lost.deviceId)).state).toBe('WAITING');
      // One that went because another phone took its place, too.
      const next = await use(who);
      expect((await use(who, own.deviceId)).state).toBe('WAITING');
      expect([(await phoneOf(who, next.deviceId)).state, await signedIn(who, next.deviceId)]).toEqual(['APPROVED', true]);
    });

    it('that waited on the day of the change goes on waiting', async () => {
      const of = await company();
      const who = await worker(of);
      const [first, second] = [await use(who), await use(who)];
      await set(of, 'NEW_PHONE');
      expect((await use(who, second.deviceId)).state).toBe('WAITING');
      expect((await phoneOf(who, first.deviceId)).state).toBe('APPROVED');
    });

    it("is treated by the setting of the company's day on which it is first seen", async () => {
      const [chennai, newYork] = [await company(), await company('America/New_York')];
      const people: Worker[] = [];
      for (const of of [chennai, newYork]) {
        await set(of, 'NEW_PHONE', { from: '2026-12-25' });
        people.push(await worker(of));
      }
      const states = async () => { const seen = []; for (const who of people) { await use(who); seen.push((await use(who)).state); } return seen; };
      at('2026-12-24T18:29:00.000Z');
      expect(await states()).toEqual(['WAITING', 'WAITING']);
      at('2026-12-24T18:31:00.000Z');
      expect(await states()).toEqual(['APPROVED', 'WAITING']);
    });

    it('is approved in the history by the person themselves, also after their login ended; one approved by HR never', async () => {
      const [accepts, waits] = [await company(), await company()];
      await set(accepts, 'NEW_PHONE');
      const [atOnce, byHr] = [await worker(accepts), await worker(waits)];
      await use(atOnce);
      await use(atOnce);
      const second = await member(waits.companyId, RoleName.OWNER, { name: 'Second owner' });
      await use(byHr);
      await approve({ ...byHr, of: { ...waits, hr: { ...waits.hr, id: second } } }, (await use(byHr)).deviceId);
      // Sorted: the clock stands still between the two lines of a phone that is approved at once.
      const shown = async ({ of, id }: Worker) => (await as(of, (hr) => history.list(hr, { kind: 'login', employeeId: id }))).data.map(({ action, by }) => `${action} ${by}`).sort();
      expect(await shown(byHr)).toContain('PHONE_APPROVED Second owner');

      for (const [{ companyId }, userId] of [[accepts, atOnce.userId], [waits, byHr.userId], [waits, second]] as const) {
        await prisma.companyMembership.update({ where: { userId_companyId: { userId, companyId } }, data: { status: MembershipStatus.REMOVED } });
      }
      expect(await shown(atOnce)).toEqual(['PHONE_APPROVED Asha', 'PHONE_NEW Asha', 'PHONE_NEW Asha']);
      expect(await shown(byHr)).toEqual(['PHONE_APPROVED A former user', 'PHONE_NEW Asha', 'PHONE_NEW Asha']);
    });

    it('two at the same moment leave exactly one approved', async () => {
      const of = await company();
      await set(of, 'NEW_PHONE');
      const who = await worker(of);
      await use(who);
      const states = await Promise.all([use(who), use(who), use(who)]);
      expect(states.map(({ state }) => state)).toEqual(['APPROVED', 'APPROVED', 'APPROVED']);
      const kept = await prisma.staffPhone.findMany({ where: { employeeId: who.id }, select: { state: true, deviceId: true } });
      expect(kept.map(({ state }) => state).sort()).toEqual(['APPROVED', 'REMOVED', 'REMOVED', 'REMOVED']);
      for (const { state, deviceId } of kept) expect(await signedIn(who, deviceId)).toBe(state === 'APPROVED');
    });
  });

  describe('departments', () => {
    const add = (of: Company, dept: string, code?: string) => as(of, (hr) => departments.add(hr, { name: dept, code }));
    const change = (of: Company, id: string, dto: ChangeDepartmentDto) => as(of, (hr) => departments.change(hr, id, dto));
    const list = (of: Company) => as(of, (hr) => departments.list(hr));
    const person = (of: Company, dto: Partial<CreateEmployeeDto>) => as(of, (hr) => employees.create(hr, { name: 'Asha', employeeCode: `E${++seq}`, ...dto }));

    it('are added, renamed and get a code; the history has the old name', async () => {
      const of = await company();
      const sales = await add(of, ' Sales ', 'S1');
      expect(sales).toEqual({ id: expect.any(String), name: 'Sales', code: 'S1', isActive: true, version: 1, people: 0 });
      const { id: employeeId } = await person(of, { departmentId: sales.id });
      expect(await change(of, sales.id, { name: 'Front desk', code: '', version: 1 })).toEqual({ ...sales, name: 'Front desk', code: null, version: 2, people: 1 });
      // Only another way to write it, and nothing at all.
      expect(await change(of, sales.id, { name: 'FRONT DESK' })).toMatchObject({ name: 'FRONT DESK', version: 3 });
      expect(await change(of, sales.id, { name: 'FRONT DESK', code: null, archived: false })).toMatchObject({ version: 3 });
      expect((await as(of, (hr) => employees.get(hr, employeeId))).department).toMatchObject({ name: 'FRONT DESK' });
      const about = (to: string) => ({ field: 'department', from: null, to });
      expect((await lines(of)).map(({ action, by, changes }) => [action, by, changes])).toEqual([
        ['DEPARTMENT_ADDED', of.name, [about('Sales'), { field: 'code', from: null, to: 'S1' }]],
        ['DEPARTMENT_CHANGED', of.name, [about('Front desk'), { field: 'name', from: 'Sales', to: 'Front desk' }, { field: 'code', from: 'S1', to: null }]],
        ['DEPARTMENT_CHANGED', of.name, [about('FRONT DESK'), { field: 'name', from: 'Front desk', to: 'FRONT DESK' }]],
      ]);
    });

    it('have a name once in the company, small and capital letters alike, also in the archive', async () => {
      const [of, other] = [await company(), await company()];
      const [sales, stock] = [await add(of, 'Sales'), await add(of, 'Stock')];
      await change(of, stock.id, { archived: true });
      for (const taken of ['SALES', 'stock']) expect(await refusal(add(of, taken))).toBe('409 DUPLICATE_RECORD');
      await expect(change(of, sales.id, { name: 'sTOCK' })).rejects.toMatchObject({ response: { code: 'NAME_TAKEN', message: 'There is already a department called "Stock" in the archive.', details: { field: 'name' } } });
      // In a name _ and % are letters like others.
      await add(of, 'S_les %');
      await add(of, 'Saales %');
      expect(await refusal(add(other, 'Sales'))).toBe('done');
      const both = await Promise.allSettled([add(of, 'Kitchen'), add(of, 'KITCHEN')]);
      expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    });

    it('are added with the name as it was typed, apart from spaces around it', async () => {
      const of = await company();
      await add(of, 'Front desk');
      expect(await add(of, ' Front  desk ')).toMatchObject({ name: 'Front  desk' });
      expect(await refusal(add(of, 'Front  desk'))).toBe('409 DUPLICATE_RECORD');
    });

    it('count the people who work here today; nobody who works here today or later may have one that goes into the archive', async () => {
      const of = await company();
      const [sales, stock, empty] = [await add(of, 'Sales'), await add(of, 'Stock'), await add(of, 'Empty')];
      const today = await person(of, { departmentId: sales.id });
      await person(of, { departmentId: sales.id, exitDate: '2026-12-24' });
      await person(of, { departmentId: sales.id, exitDate: '2026-12-23', status: 'EXITED' });
      const later = await person(of, { departmentId: stock.id, joiningDate: '2027-01-04' });
      await person(of, {});
      expect((await list(of)).map((one) => [one.name, one.people])).toEqual([['Empty', 0], ['Sales', 2], ['Stock', 0]]);
      await expect(change(of, sales.id, { archived: true })).rejects.toMatchObject({ status: 409, response: { code: 'DEPARTMENT_IN_USE', message: '2 people have this department today or later. Give them another department first.', details: { field: 'archived', people: 2 } } });
      await expect(change(of, stock.id, { archived: true })).rejects.toMatchObject({ response: { message: '1 person has this department today or later. Give them another department first.' } });

      await as(of, (hr) => employees.update(hr, today.id, { departmentId: empty.id }));
      await as(of, (hr) => employees.update(hr, later.id, { departmentId: null }));
      expect(await change(of, stock.id, { archived: true })).toMatchObject({ isActive: false, people: 0 });
      expect(await refusal(change(of, sales.id, { archived: true }))).toBe('409 DEPARTMENT_IN_USE');
      // The one whose last day is today counts until midnight in India.
      at('2026-12-24T18:31:00.000Z');
      expect(await change(of, sales.id, { archived: true })).toMatchObject({ isActive: false, version: 2, people: 0 });
      expect((await list(of)).map((one) => [one.name, one.isActive])).toEqual([['Empty', true], ['Sales', false], ['Stock', false]]);
      expect(await change(of, sales.id, { archived: false })).toMatchObject({ isActive: true, version: 3 });
    });

    it('in the archive cannot be chosen, but somebody who left keeps theirs and can still be edited', async () => {
      const of = await company();
      const sales = await add(of, 'Sales');
      const left = await person(of, { departmentId: sales.id, exitDate: '2026-12-01', status: 'EXITED' });
      const works = await person(of, {});
      await change(of, sales.id, { archived: true });
      await expect(person(of, { departmentId: sales.id })).rejects.toThrow('in the archive');
      await expect(as(of, (hr) => employees.update(hr, works.id, { departmentId: sales.id }))).rejects.toThrow('in the archive');
      expect(await as(of, (hr) => employees.update(hr, left.id, { departmentId: sales.id, notes: 'Letter sent' }))).toMatchObject({ notes: 'Letter sent', department: { name: 'Sales' } });
      // Back at work, or with a later last day, they need another one.
      const save = (dto: UpdateEmployeeDto) => as(of, (hr) => employees.update(hr, left.id, dto));
      for (const back of [{ status: 'ACTIVE', exitDate: null }, { exitDate: '2027-01-31' }] as const) {
        for (const dto of [back, { ...back, departmentId: sales.id }]) {
          await expect(save(dto)).rejects.toMatchObject({ status: 400, response: { code: 'DEPARTMENT_ARCHIVED', message: 'That department is in the archive. Choose another one.', details: { field: 'departmentId' } } });
        }
      }
      expect(await save({ exitDate: '2027-01-31', departmentId: null })).toMatchObject({ department: null });
      await save({ exitDate: '2026-12-01' });
      const stock = await add(of, 'Stock');
      expect(await save({ status: 'ACTIVE', exitDate: null, departmentId: stock.id })).toMatchObject({ department: { name: 'Stock' } });
      const elsewhere = await add(await company(), 'Sales');
      await expect(person(of, { departmentId: elsewhere.id })).rejects.toThrow('must belong to your organisation');
    });

    it('in the archive stop nobody from coming back while hr-people is off, but still cannot be chosen', async () => {
      const of = await company();
      const sales = await add(of, 'Sales');
      const left = await person(of, { departmentId: sales.id, exitDate: '2026-12-01', status: 'EXITED' });
      const works = await person(of, {});
      await change(of, sales.id, { archived: true });
      switchedOff.add(of.companyId);
      expect(await as(of, (hr) => employees.update(hr, left.id, { status: 'ACTIVE', isActive: true, exitDate: null }))).toMatchObject({ status: 'ACTIVE', department: { name: 'Sales' } });
      await expect(as(of, (hr) => employees.update(hr, works.id, { departmentId: sales.id }))).rejects.toThrow('in the archive');
    });

    it('two people at the same moment: one saves, the other hears who changed it', async () => {
      const of = await company();
      const { id, version } = await add(of, 'Sales');
      const results = await Promise.allSettled([change(of, id, { name: 'One', version }), change(of, id, { name: 'Two', version })]);
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const { reason } = results.find((one): one is PromiseRejectedResult => one.status === 'rejected')!;
      expect(reason.getResponse()).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: of.name, at: expect.any(String) } });
      expect(await refusal(change(of, id, { name: 'Three' }))).toBe('done');
    });

    it('are never given to somebody while they go into the archive', async () => {
      const of = await company();
      const works = await person(of, {});
      /** Runs `first` in a transaction that stays open, starts `second`, which has to wait, and says how `second` ends. */
      const meanwhile = async (first: (tx: Prisma.TransactionClient) => Promise<unknown>, second: () => Promise<unknown>) => {
        let [begun, end] = [() => {}, () => {}];
        const [hasBegun, mayEnd] = [new Promise<void>((resolve) => { begun = resolve; }), new Promise<void>((resolve) => { end = resolve; })];
        const open = as(of, () => prisma.$transaction(async (tx) => { await first(tx); begun(); await mayEnd; }, { timeout: 20_000 }));
        await hasBegun;
        const outcome = refusal(second());
        const waited = await Promise.race([outcome.then(() => false), new Promise((resolve) => { setTimeout(() => resolve(true), 500); })]);
        end();
        await open;
        return { waited, outcome: await outcome };
      };

      const given = await add(of, 'Given');
      expect(await meanwhile(async (tx) => {
        await assertDepartmentOpen(tx, of.companyId, given.id);
        await tx.employee.update({ where: { id: works.id }, data: { departmentId: given.id } });
      }, () => change(of, given.id, { archived: true }))).toEqual({ waited: true, outcome: '409 DEPARTMENT_IN_USE' });

      const saves = [(departmentId: string) => person(of, { departmentId }), (departmentId: string) => as(of, (hr) => employees.update(hr, works.id, { departmentId }))];
      for (const [n, save] of saves.entries()) {
        const { id } = await add(of, `Archived ${n}`);
        expect(await meanwhile((tx) => tx.department.update({ where: { id }, data: { isActive: false } }), () => save(id))).toEqual({ waited: true, outcome: '400 DEPARTMENT_ARCHIVED' });
      }
    });

    it('of another company are not found and not listed', async () => {
      const [mine, theirs] = [await company(), await company()];
      const { id } = await add(theirs, 'Sales');
      expect(await refusal(change(mine, id, { name: 'Mine' }))).toBe('404');
      expect(await list(mine)).toEqual([]);
      expect(await list(theirs)).toMatchObject([{ name: 'Sales', version: 1 }]);
    });
  });
});

/** The same over real HTTP, with every guard of the server. */
describe('HR settings and departments over HTTP (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyId: string;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const saved = process.env.MFA_REQUIRED_ROLES;
  type Person = { id: string; token: string };
  let owner: Person;
  let admin: Person;
  let accountant: Person;
  let hrAlone: Person;
  let staff: Person;
  jest.setTimeout(120_000);

  const data = <T = Record<string, any>>(res: request.Response) => unwrap<T>(res.body) as T;
  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object, who = owner) =>
    request(app.getHttpServer())[method](`/api/v1/${path}`).set({ Authorization: `Bearer ${who.token}` }).send(body);
  const codeOf = async (sent: request.Test, status: number) => (await sent.expect(status)).body.error.code;
  const turn = (feature: 'hr-people' | 'hr-office' | 'hr-attendance', on: boolean) => app.get(FeatureFlagsService).setEnabled(companyId, feature, on);
  const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const yearLater = () => `${Number(today().slice(0, 4)) + 1}-01-01`;

  async function person(role: RoleName, name: string, marks: { isHr?: boolean } = {}): Promise<Person> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id } = await prisma.user.create({ data: { name, email: `hset-${tag}-${name.toLowerCase().replace(/\W/g, '')}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, ...marks } });
    return { id, token: role === RoleName.STAFF && !marks.isHr ? (await onPhone(id, 'first')).token : (await app.get(AuthService).issueSessionForUser(id)).accessToken };
  }
  async function onPhone(userId: string, phone: string) {
    const deviceId = `device-${tag}-${phone}`;
    const token = (await app.get(AuthService).issueSessionForUser(userId, { client: 'hr-app', deviceId, method: 'phone' })).accessToken;
    return { token, deviceId };
  }
  /** GET hr-app/start on a phone of the staff login, signed in anew. */
  async function start(phone: string) {
    const { token, deviceId } = await onPhone(staff.id, phone);
    return data(await request(app.getHttpServer()).get('/api/v1/hr-app/start').set({ Authorization: `Bearer ${token}`, 'X-Client': 'hr-app', 'X-Device-Id': deviceId }).expect(200));
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyId = (await prisma.company.create({ data: { companyCode: `HH${tag}`, companyName: `Settings ${tag}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 3600_000) } })).id;
    owner = await person(RoleName.OWNER, 'Owner');
    admin = await person(RoleName.ADMIN, 'Admin');
    accountant = await person(RoleName.ACCOUNTANT, 'Accountant');
    hrAlone = await person(RoleName.STAFF, 'HR alone', { isHr: true });
    staff = await person(RoleName.STAFF, 'Staff');
    await prisma.employee.create({ data: { companyId, employeeCode: 'E1', name: 'Staff', userId: staff.id } });
    await openHr(prisma, hrAlone.id);
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = saved;
    if (!app) return;
    const ids = (await prisma.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((m) => m.userId);
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.companyMembership.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    await app.close();
  });

  it('while the switch is off only the list of departments and adding one answer, as before, and the app hears of no contact person', async () => {
    if (!E2E_DB_ENABLED) return;
    const added = data(await call('post', 'employees/departments', { name: 'Sales', code: 'S1' }).expect(201));
    expect(added).toEqual({ id: expect.any(String), name: 'Sales', code: 'S1', isActive: true, version: 1, people: 0 });
    expect(await codeOf(call('post', 'employees/departments', { name: 'sales' }), 409)).toBe('DUPLICATE_RECORD');
    expect(data(await call('get', 'employees/departments').expect(200))).toEqual([added]);
    for (const [method, path] of [['get', 'hr-settings'], ['get', 'hr-settings/contacts'], ['post', 'hr-settings/NEW_PHONE'], ['delete', `hr-settings/NEW_PHONE/${randomUUID()}`], ['patch', `employees/departments/${added.id}`]] as const) {
      expect(await codeOf(call(method, path, method === 'get' ? undefined : {}), 403)).toBe('NOT_SWITCHED_ON');
    }
    expect(await start('first')).toMatchObject({ phone: { state: 'APPROVED' }, hrContact: null });
  });

  it('every address answers when it is switched on, and the history shows the lines', async () => {
    if (!E2E_DB_ENABLED) return;
    await turn('hr-people', true);
    expect(data<{ key: string }[]>(await call('get', 'hr-settings').expect(200)).map(({ key }) => key)).toEqual(['NEW_PHONE', 'HR_CONTACT']);
    await turn('hr-attendance', true);
    expect(data(await call('get', 'hr-settings').expect(200))).toMatchObject([{ key: 'NEW_PHONE', version: 0, now: START }, { key: 'HR_CONTACT', version: 0, now: { value: null } }, { key: 'FORGOTTEN_CHECK_OUT', now: { value: 'CLOSE' } }, { key: 'CORRECTION_DAYS', now: { value: 7 } }]);
    await turn('hr-attendance', false);
    const contacts = data<object[]>(await call('get', 'hr-settings/contacts').expect(200));
    expect(contacts).toEqual([{ userId: owner.id, name: 'Owner', role: 'OWNER' }, { userId: hrAlone.id, name: 'HR alone', role: 'HR' }]);

    const setting = data(await call('post', 'hr-settings/NEW_PHONE', { value: 'ACCEPT', from: yearLater(), reason: 'Later', version: 0 }).expect(201));
    expect(setting).toMatchObject({ key: 'NEW_PHONE', version: 1, coming: [{ value: 'ACCEPT', from: yearLater(), by: 'Owner', reason: 'Later' }] });
    const changed = (await call('delete', `hr-settings/NEW_PHONE/${setting.coming[0].id}?version=0`).expect(409)).body.error;
    expect(changed).toMatchObject({ code: 'CHANGED_MEANWHILE', message: 'Owner changed this after you opened the page. Reload it.', details: { by: 'Owner', at: expect.any(String) } });
    expect(data(await call('delete', `hr-settings/NEW_PHONE/${setting.coming[0].id}?version=1`).expect(200))).toMatchObject({ version: 2, now: START, coming: [] });
    expect(await codeOf(call('post', 'hr-settings/LEAVE_DAYS', { value: 7, from: today(), reason: 'x' }), 404)).toBe('SETTING_UNKNOWN');
    expect((await call('post', 'hr-settings/HR_CONTACT', { value: admin.id, from: today(), reason: 'x' }).expect(400)).body.error).toMatchObject({ code: 'CONTACT_NOT_VALID', details: { field: 'value' } });
    expect(data(await call('post', 'hr-settings/HR_CONTACT', { value: hrAlone.id, from: today(), reason: 'Works for HR' }).expect(201))).toMatchObject({ now: { value: hrAlone.id, text: 'HR alone' }, problem: null });
    // The app gets the name alone.
    expect((await start('first')).hrContact).toEqual({ name: 'HR alone' });

    const [{ id }] = data<{ id: string }[]>(await call('get', 'employees/departments').expect(200));
    expect(data(await call('patch', `employees/departments/${id}`, { name: 'Front desk', version: 1 }).expect(200))).toEqual({ id, name: 'Front desk', code: 'S1', isActive: true, version: 2, people: 0 });
    expect(data(await call('patch', `employees/departments/${id}`, { archived: true }).expect(200))).toMatchObject({ isActive: false });
    expect(await codeOf(call('patch', `employees/departments/${randomUUID()}`, { archived: true }), 404)).toBe('NOT_FOUND');
    expect(data<{ action: string }[]>(await call('get', 'hr-history?kind=setup').expect(200)).map(({ action }) => action).reverse()).toEqual([
      'DEPARTMENT_ADDED', 'SETTING_SET', 'SETTING_TAKEN_BACK', 'SETTING_SET', 'DEPARTMENT_CHANGED', 'DEPARTMENT_CHANGED',
    ]);
  });

  it('are changed with the right to change; with an HR role in the company only by the Owner and HR', async () => {
    if (!E2E_DB_ENABLED) return;
    const body = { value: 'ACCEPT', from: yearLater(), reason: 'Later' };
    const changes = (who: Person) => [call('post', 'hr-settings/NEW_PHONE', body, who), call('post', 'employees/departments', { name: `Of ${who.id}` }, who)];
    for (const who of [accountant, staff]) {
      for (const path of ['hr-settings', 'hr-settings/contacts']) await call('get', path, undefined, who).expect(403);
      for (const sent of changes(who)) await sent.expect(403);
    }
    await request(app.getHttpServer()).get('/api/v1/hr-settings').expect(401);
    for (const sent of changes(admin)) await sent.expect(201);

    await turn('hr-office', true);
    await openHr(prisma, owner.id);
    await call('get', 'hr-settings', undefined, admin).expect(200);
    for (const sent of changes(admin)) expect(await codeOf(sent, 403)).toBe('PEOPLE_READ_ONLY');
    const [{ id }] = data<{ id: string }[]>(await call('get', 'employees/departments', undefined, admin).expect(200));
    expect(await codeOf(call('patch', `employees/departments/${id}`, { code: 'X' }, admin), 403)).toBe('PEOPLE_READ_ONLY');
    for (const who of [owner, hrAlone]) {
      for (const sent of changes(who)) await sent.expect(201);
      await call('patch', `employees/departments/${id}`, { code: who === owner ? 'A' : 'B' }, who).expect(200);
    }
    // The door of the HR pages stands before these addresses too.
    await prisma.user.update({ where: { id: hrAlone.id }, data: { mfaEnabled: false } });
    expect(await codeOf(call('get', 'hr-settings', undefined, hrAlone), 403)).toBe('HR_TWO_STEP_REQUIRED');
    await prisma.user.update({ where: { id: hrAlone.id }, data: { mfaEnabled: true } });
    await turn('hr-office', false);
  });

  it('a saved value goes on when the switch is off again', async () => {
    if (!E2E_DB_ENABLED) return;
    await call('post', 'hr-settings/NEW_PHONE', { value: 'ACCEPT', from: today(), reason: 'New phones' }).expect(201);
    await turn('hr-people', false);
    expect(await start('second')).toMatchObject({ phone: { state: 'APPROVED' }, hrContact: null });
    expect(await prisma.staffPhone.findFirstOrThrow({ where: { companyId, deviceId: `device-${tag}-first` } })).toMatchObject({ state: 'REMOVED' });
    expect(await codeOf(call('post', 'hr-settings/NEW_PHONE', { value: 'FLAG', from: today(), reason: 'Back' }), 403)).toBe('NOT_SWITCHED_ON');
  });

  it('the migration can run again and changes nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270721000000_hr_settings/migration.sql'), 'utf8');
    const kept = () => prisma.hrCompanyRule.count({ where: { companyId } });
    const before = await kept();
    expect(before).toBeGreaterThan(0);
    await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    expect(await kept()).toBe(before);
  });
});
