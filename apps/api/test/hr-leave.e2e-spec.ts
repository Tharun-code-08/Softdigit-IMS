import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { assertStartMayChange, leaveHasBegun } from '../src/modules/hr-leave/leave.loader';
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { lockHrSetup } from '../src/modules/hr-setup/hr-setup-changes';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const TODAY = '2026-12-24';
const YEARLY = { credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, onlyHr: false } as const;

/** Leave on a real database (no Redis, no HTTP); everybody sees only their own company's rows. How many days that makes: the specs in modules/hr-leave. */
(process.env.DATABASE_URL ? describe : describe.skip)('Leave (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let settings: HrSettingsService;
  let history: HrHistoryService;
  const companies: string[] = [];
  /** Companies with the switch hr-leave. */
  const withLeave = new Set<string>();
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; hr: RequestUser; asha: string; casual: string };
  type NewType = Partial<Prisma.HrLeaveTypeUncheckedCreateInput>;
  type NewRules = Partial<Prisma.HrLeaveTypeVersionUncheckedCreateInput>;

  /** With leave, one person and one leave type. */
  async function company(): Promise<Company> {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HL${tag}${n}`, companyName: `Leave ${tag} ${n}`, ...plan } });
    companies.push(companyId);
    withLeave.add(companyId);
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id } = await prisma.user.create({ data: { name: 'The Owner', email: `hl-${tag.toLowerCase()}-${n}@e2e.local`, passwordHash: 'x', roleId } });
    const { id: asha } = await prisma.employee.create({ data: { companyId, employeeCode: `E${n}`, name: 'Asha Rao' } });
    const hr = { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write'] } as RequestUser;
    return { companyId, hr, asha, casual: await type({ companyId }) };
  }
  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>(of: { companyId: string }, fn: () => Promise<T>) => TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Status with the code or the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });

  const addRules = (of: { companyId: string }, typeId: string, more: NewRules = {}) =>
    as(of, () => prisma.hrLeaveTypeVersion.create({ data: { ...YEARLY, ...more, companyId: of.companyId, typeId } }));
  /** Casual leave, but for what is given. */
  async function type(of: { companyId: string }, more: NewType = {}): Promise<string> {
    const { id } = await as(of, () => prisma.hrLeaveType.create({ data: { companyId: of.companyId, kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual', ...more } }));
    await addRules(of, id);
    return id;
  }
  type NewLine = Partial<Prisma.HrLeaveLineUncheckedCreateInput>;
  /** 12 days of casual leave for Asha, but for what is given. */
  const lineOf = ({ companyId, asha, casual }: Company, more: NewLine = {}) =>
    ({ companyId, employeeId: asha, typeId: casual, day: parseDay('2027-01-01'), days: 12, kind: 'CREDIT' as const, enteredAt: new Date(), ...more });
  const line = (of: Company, more: NewLine = {}) => as(of, () => prisma.hrLeaveLine.create({ data: lineOf(of, more) }));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const office = new HrOffice({ isEnabled: async (companyId: string, feature: string) => feature === 'hr-leave' && withLeave.has(companyId) } as never);
    settings = new HrSettingsService(prisma, new AuditService(prisma), office);
    history = new HrHistoryService(prisma, office);
  });
  // 10:00 in India.
  beforeEach(() => { at(`${TODAY}T04:30:00.000Z`); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('the ledger', () => {
    it('only grows: a company changes and deletes no line, and takes all of them along when it is deleted', async () => {
      const of = await company();
      const { id } = await line(of);
      await expect(as(of, () => prisma.hrLeaveLine.update({ where: { id }, data: { days: 13 } }))).rejects.toThrow(/APPEND_ONLY/);
      await expect(as(of, () => prisma.hrLeaveLine.delete({ where: { id } }))).rejects.toThrow(/APPEND_ONLY/);
      await deleteTestCompanies(prisma, [of.companyId]);
      expect([await prisma.hrLeaveLine.count({ where: { id } }), await prisma.hrLeaveType.count({ where: { id: of.casual } })]).toEqual([0, 0]);
    });

    it('has each key of a person and a type once, and any number of lines without one', async () => {
      const of = await company();
      const sick = await type(of, { kind: 'SICK', name: 'Sick leave', shortName: 'Sick' });
      await line(of, { key: 'YEAR:2027' });
      await expect(line(of, { key: 'YEAR:2027' })).rejects.toMatchObject({ code: 'P2002' });
      await line(of, { key: 'YEAR:2027', typeId: sick });
      for (const day of ['2027-02-01', '2027-02-02']) await line(of, { kind: 'ADJUSTED', days: -1, day: parseDay(day), reason: 'Typed twice' });
      expect(await prisma.hrLeaveLine.count({ where: { companyId: of.companyId } })).toBe(4);
    });

    it('takes from each kind of line only what it can hold', async () => {
      const of = await company();
      const wrong = [['OPENING', -1], ['OPENING', 366], ['TAKEN', 1], ['RETURNED', -1], ['LAPSED', 0], ['CREDIT', 0]] as const;
      for (const [kind, days] of wrong) await expect(line(of, { kind, days })).rejects.toThrow(/hr_leave_lines_days_check/);
      await expect(line(of, { kind: 'ADJUSTED', days: 1 })).rejects.toThrow(/hr_leave_lines_reason_check/);
      await line(of, { kind: 'OPENING', days: 0 });
      await line(of, { kind: 'ADJUSTED', days: -0.25, reason: 'Typed twice' });
      // Leave of the old year that is recorded late takes a day that had lapsed: one day less has lapsed then.
      for (const days of [-5, 1]) await line(of, { kind: 'LAPSED', days, day: parseDay('2027-12-31') });
    });
  });

  describe('the leave types', () => {
    it('in use have each name, short name and kind once, but for the kind "other"', async () => {
      const of = await company();
      const [marriage, study] = [{ kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage' }, { kind: 'OTHER', name: 'Study leave', shortName: 'Study' }] as const;
      await type(of, marriage);
      const taken: NewType[] = [{ ...study, name: 'CASUAL LEAVE' }, { ...study, shortName: 'casual' }, { ...study, kind: 'CASUAL' }];
      for (const more of taken) await expect(type(of, more)).rejects.toMatchObject({ code: 'P2002' });
      await type(of, study);
      await type(of, { ...marriage, archived: true });
    });

    it('have rules once for each first day, and once without one', async () => {
      const of = await company();
      const add = (more: NewRules) => addRules(of, of.casual, more);
      await add({ validFrom: parseDay('2027-06-01') });
      for (const validFrom of [null, parseDay('2027-06-01')]) await expect(add({ validFrom })).rejects.toMatchObject({ code: 'P2002' });
      const validFrom = parseDay('2027-07-01');
      for (const days of [0, 12.25, 366]) await expect(add({ validFrom, days })).rejects.toThrow(/hr_leave_type_versions_days_check/);
      await expect(add({ validFrom, credit: 'NONE' })).rejects.toThrow(/hr_leave_type_versions_days_check/);
      for (const more of [{ afterMonths: 13 }, { carryOver: -1 }]) await expect(add({ validFrom, ...more })).rejects.toThrow(/hr_leave_type_versions_limits_check/);
      await add({ validFrom, credit: 'NONE', days: 0, carryOver: null });
    });
  });

  describe('the settings that leave hangs on', () => {
    const set = (of: Company, key: 'LEAVE_YEAR_START' | 'LEAVE_FROM' | 'NEW_PHONE', value: unknown, from = TODAY) =>
      as(of, () => settings.set(of.hr, key, { value, from, reason: 'Leave starts here' }));
    /** Without those that only say how leave is recorded and decided: they can change at any time. */
    const list = async (of: Company) => (await as(of, () => settings.list(of.hr))).filter(({ key }) => !/^(NOT_ENOUGH_LEAVE|DECIDES_|UNANSWERED)/.test(key));
    const valuesOf = async (of: Company) => (await list(of)).slice(2).map(({ now, version, whoMayChange }) => [now.value, version, whoMayChange]);

    it('are there for a company with leave: the year starts in January, and leave has no first day yet', async () => {
      const of = await company();
      const start = { version: 0, coming: [], earlier: [], whoMayChange: 'HR', problem: null };
      const line = { id: null, from: null, by: null, reason: null };
      expect((await list(of)).slice(2)).toEqual([
        { ...start, key: 'LEAVE_YEAR_START', now: { ...line, value: 1, text: '1 January' } }, { ...start, key: 'LEAVE_FROM', now: { ...line, value: null, text: 'Not set' } },
      ]);
      withLeave.delete(of.companyId);
      expect((await list(of)).map(({ key }) => key)).toEqual(['NEW_PHONE', 'HR_CONTACT']);
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-01-01'))).toBe('404 SETTING_UNKNOWN');
    });

    it('change at once, and stand in the history by their names', async () => {
      const of = await company();
      expect(await set(of, 'LEAVE_YEAR_START', 4)).toMatchObject({ version: 1, now: { value: 4, text: '1 April', from: TODAY, by: 'The Owner' }, whoMayChange: 'HR' });
      jest.setSystemTime(Date.now() + 1000);
      expect(await set(of, 'LEAVE_FROM', '2027-04-01')).toMatchObject({ version: 1, now: { value: '2027-04-01', text: '1 April 2027', from: TODAY } });
      expect(await refusal(set(of, 'LEAVE_YEAR_START', 13))).toBe('400 value');
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-04-02'))).toBe('400 value');
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-05-01', '2026-12-25'))).toBe('400 from');
      const { data } = await as(of, () => history.list(of.hr, { kind: 'setup' }));
      const from = { field: 'from', from: null, to: TODAY };
      expect(data.reverse().map(({ action, changes }) => [action, ...changes])).toEqual([
        ['SETTING_SET', { field: 'setting', from: null, to: 'LEAVE_YEAR_START' }, { field: 'leaveYearStart', from: '1', to: '4' }, from],
        ['SETTING_SET', { field: 'setting', from: null, to: 'LEAVE_FROM' }, { field: 'leaveFrom', from: null, to: '2027-04-01' }, from],
      ]);
    });

    it('stay as they are once anybody has a line, for everybody', async () => {
      const [of, other] = [await company(), await company()];
      for (const one of [of, other]) await set(one, 'LEAVE_FROM', '2027-01-01');
      await line(of, { kind: 'OPENING', days: 0, key: 'OPENING' });
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-02-01'))).toBe('409 LEAVE_HAS_BALANCES');
      expect(await refusal(set(of, 'LEAVE_YEAR_START', 4))).toBe('409 LEAVE_HAS_BALANCES');
      expect(await valuesOf(of)).toEqual([[1, 0, 'NOBODY'], ['2027-01-01', 1, 'NOBODY']]);
      expect(await refusal(set(of, 'NEW_PHONE', 'ACCEPT'))).toBe('done');
      expect(await refusal(set(other, 'LEAVE_FROM', '2027-02-01'))).toBe('done');
      expect(await valuesOf(other)).toEqual([[1, 0, 'HR'], ['2027-02-01', 2, 'HR']]);
    });

    it('stay open when leave was only asked for: while it waits it has to be decided first, and one that was rejected closes nothing', async () => {
      const { companyId, asha: employeeId, casual: typeId } = await company();
      const request = await prisma.hrRequest.create({ data: { companyId, employeeId, kind: 'LEAVE', status: 'WAITING', key: randomUUID(), reason: 'x', askedAt: new Date(), path: 'HR_ONLY', waitingAs: 'OWNER', waitingSince: new Date() } });
      await prisma.hrLeaveRequest.create({ data: { requestId: request.id, companyId, typeId, firstDay: new Date('2027-01-04'), lastDay: new Date('2027-01-04'), part: 'WHOLE' } });
      const may = () => prisma.$transaction((tx) => assertStartMayChange(tx, companyId, new Date('2026-12-26'))).then(() => 'may change', (error: { getResponse: () => { code: string } }) => error.getResponse().code);
      expect([await leaveHasBegun(prisma, companyId), await may()]).toEqual([false, 'LEAVE_ASKED_FOR']);
      await prisma.hrRequest.update({ where: { id: request.id }, data: { status: 'REJECTED', waitingAs: null, waitingSince: null, decidedAt: new Date() } });
      expect([await leaveHasBegun(prisma, companyId), await may()]).toEqual([false, 'may change']);
    });

    it('wait for whoever writes the first line at the same moment', async () => {
      const of = await company();
      let isWritten = () => {};
      const written = new Promise<void>((resolve) => { isWritten = resolve; });
      const writing = as(of, () => prisma.$transaction(async (tx) => {
        await lockHrSetup(tx, of.companyId, 'leave');
        await tx.hrLeaveLine.create({ data: lineOf(of) });
        isWritten();
        await new Promise((resolve) => setTimeout(resolve, 500));
      }));
      await written;
      const answers = await Promise.all([refusal(set(of, 'LEAVE_FROM', '2027-02-01')), refusal(set(of, 'LEAVE_YEAR_START', 4)), writing]);
      expect(answers.slice(0, 2)).toEqual(['409 LEAVE_HAS_BALANCES', '409 LEAVE_HAS_BALANCES']);
      expect(await valuesOf(of)).toEqual([[1, 0, 'NOBODY'], [null, 0, 'NOBODY']]);
    });

    it('are refused when a type would then be given in another way from inside a leave year on', async () => {
      const of = await company();
      await addRules(of, of.casual, { credit: 'MONTHLY', validFrom: parseDay('2027-04-01') });
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-03-01'))).toBe('409 CREDIT_WITH_THE_YEAR');
      await expect(set(of, 'LEAVE_FROM', '2027-03-01')).rejects.toThrow('This does not fit the leave type "Casual leave". How the days are given can change only on the first day of a leave year.');
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-04-01'))).toBe('done');
      expect(await refusal(set(of, 'LEAVE_YEAR_START', 4))).toBe('done');
      expect(await refusal(set(of, 'LEAVE_FROM', '2027-03-01'))).toBe('done');
      expect(await refusal(set(of, 'LEAVE_YEAR_START', 1))).toBe('409 CREDIT_WITH_THE_YEAR');
      expect(await valuesOf(of)).toEqual([[4, 1, 'HR'], ['2027-03-01', 2, 'HR']]);
    });

    it('cannot be taken back either, where a change has not started in the time zone of the company', async () => {
      const of = await company();
      await set(of, 'LEAVE_FROM', '2027-01-01');
      await prisma.tenantRegionalSettings.create({ data: { companyId: of.companyId, timeZone: 'America/New_York' } });
      const { coming: [{ id }] } = (await list(of))[3];
      await line(of);
      expect(await refusal(as(of, () => settings.takeBack(of.hr, 'LEAVE_FROM', id!)))).toBe('409 LEAVE_HAS_BALANCES');
    });
  });

  it('the migration can run again and changes nothing', async () => {
    const of = await company();
    await line(of);
    const kept = () => Promise.all([prisma.hrLeaveType.count(), prisma.hrLeaveTypeVersion.count(), prisma.hrLeaveLine.count()]);
    const before = await as(of, kept);
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270723000000_hr_leave_balances/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    expect([before, await as(of, kept)]).toEqual([[1, 1, 1], [1, 1, 1]]);
  });
});
