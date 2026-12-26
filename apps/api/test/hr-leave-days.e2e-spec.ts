import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { JobUsageContext } from '../src/common/observability/job-usage-context';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { AuditService } from '../src/modules/audit/audit.service';
import { EmployeeImportService } from '../src/modules/employee-import/employee-import.service';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import { giveDueCredits } from '../src/modules/hr-leave/leave-credits';
import { LeaveCreditsService } from '../src/modules/hr-leave/leave-credits.service';
import { LeaveOpeningService } from '../src/modules/hr-leave/leave-opening.service';
import { LeaveTypesService } from '../src/modules/hr-leave/leave-types.service';
import { lockLeave } from '../src/modules/hr-leave/leave.loader';
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const YEARLY = { credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false } as const;
const MONTHLY = { ...YEARLY, credit: 'MONTHLY' } as const;
const BY_HAND = { ...YEARLY, credit: 'NONE', days: 0, carryOver: null } as const;
const MARRIAGE = { kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage' } as const;
const OWED = { ...BY_HAND, kind: 'DAY_OFF_OWED', name: 'Day off owed', shortName: 'Owed' } as const;

/** Leave types, the days that the server gives, hand lines and opening balances on a real database. How many days that makes: the specs in modules/hr-leave. */
(process.env.DATABASE_URL ? describe : describe.skip)('Days of leave (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let types: LeaveTypesService;
  let balances: LeaveBalancesService;
  let opening: LeaveOpeningService;
  let credits: LeaveCreditsService;
  let employees: EmployeesService;
  let jobs: HrJobService;
  let imports: EmployeeImportService;
  let history: HrHistoryService;
  let settings: HrSettingsService;
  let audit: AuditService;
  let office: HrOffice;
  let ownerRole: string;
  let queries = 0;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  type Company = { companyId: string; owner: RequestUser; hr: RequestUser; shop: string };

  async function company({ from = '2027-01-01' as string | null, timeZone }: { from?: string | null; timeZone?: string } = {}): Promise<Company> {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `LD${tag}${n}`, companyName: `Days ${tag} ${n}`, ...plan } });
    companies.push(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const { id: shop } = await prisma.shop.create({ data: { companyId, shopNumber: `LD-${tag}-${n}`, shopName: 'Main shop', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ld-${tag.toLowerCase()}-${n}@e2e.local` } });
    const login = async (name: string) => (await prisma.user.create({ data: { name, email: `ld-${tag.toLowerCase()}-${++seq}@e2e.local`, passwordHash: 'x', roleId: ownerRole, shopId: shop } })).id;
    const signedIn = (id: string, more: Partial<RequestUser>) => ({ id, email: 'x@e2e.local', shopId: null, companyId, tenantShopIds: [shop], permissions: ['employee:read', 'employee:write'], ...more }) as RequestUser;
    const of = { companyId, shop, owner: signedIn(await login('The Owner'), { role: RoleName.OWNER }), hr: signedIn(await login('Meena of HR'), { role: RoleName.ADMIN, isHr: true }) };
    if (from) await leaveFrom(of, from);
    return of;
  }
  const leaveFrom = (of: Company, day: string) =>
    as(of, () => prisma.hrCompanyRule.create({ data: { companyId: of.companyId, key: 'LEAVE_FROM', value: day, validFrom: parseDay('2026-01-01'), reason: 'Leave starts here', setById: of.owner.id } }));
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: { companyId: string }, fn: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  };
  /** 10:00 in India. Only the clock: the database driver needs its timers. */
  const on = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T04:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  type Refused = { code?: string; message: string; details?: Record<string, unknown> };
  /** Status with the code and the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as Refused;
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });
  const refusedWith = (work: Promise<unknown>) => work.then(() => { throw new Error('It was not refused.'); }, (error: HttpException) => error.getResponse() as Refused);

  /** Somebody who has worked here for years, but for what is given. */
  const hire = async ({ companyId, shop }: Company, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) =>
    (await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name, shopId: shop, joiningDate: parseDay('2020-01-01'), ...more } })).id;
  const list = (of: Company) => as(of, () => types.list(of.owner));
  const typeOf = async (of: Company, kind: string) => (await list(of)).find((type) => type.kind === kind && !type.archived)!;
  const add = (of: Company, more: object = {}, user = of.owner) => as(of, () => types.add(user, { ...YEARLY, ...MARRIAGE, validFrom: '2027-01-01', key: randomUUID(), ...more } as never));
  const setRules = (of: Company, id: string, validFrom: string, rules: object, user = of.owner) => as(of, () => types.setRules(user, id, { ...YEARLY, ...rules, validFrom } as never));
  const update = (of: Company, id: string, dto: object, user = of.owner) => as(of, () => types.update(user, id, dto));
  const leaveOf = (of: Company, id: string, year?: number, user = of.owner) => as(of, () => balances.ofPerson(user, id, year));
  const give = (of: Company, id: string, more: object, user = of.owner) => as(of, () => balances.addDays(user, id, { key: randomUUID(), days: 1, day: formatDay(new Date()), reason: 'Agreed with HR', ...more } as never));
  const setOpening = (of: Company, id: string, days: [typeId: string, days: unknown, was?: number | null][], user = of.owner) =>
    as(of, () => opening.set(user, id, { days: days.map(([typeId, number, was = null]) => ({ typeId, days: number, was })) }));
  /** What is left of each type, by its short name. */
  const left = async (of: Company, id: string) => Object.fromEntries((await leaveOf(of, id)).balances.map((balance) => [balance.shortName, balance.left]));
  /** Every line of somebody in the ledger: "YEAR:2027 2027-01-01 12". */
  const ledger = async (employeeId: string, typeId?: string) =>
    (await prisma.hrLeaveLine.findMany({ where: { employeeId, typeId }, orderBy: [{ day: 'asc' }, { key: 'asc' }] })).map(({ key, day, days }) => `${key} ${formatDay(day)} ${days}`);
  /** What the server does every hour. It does not hang on the plan of the company. */
  const hourly = () => JobUsageContext.run({ run: async () => { throw new Error('Active subscription required'); } }, () => TenantContext.runWithSystemAccess(async () => await credits.run()));
  const historyOf = async (of: Company, user = of.owner) =>
    (await as(of, () => history.list(user, { kind: 'leave' }))).data.reverse().map(({ action, employee, changes, reason }) => ({ action, who: employee?.name ?? null, changes: changes.map(({ field, from, to }) => `${field}: ${from} > ${to}`), reason }));

  /** Every read runs in a transaction, which first says whose rows it may see. */
  function countQueries() {
    const { connect } = PrismaPg.prototype;
    jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
      const database = await connect.call(this);
      const start = database.startTransaction.bind(database);
      database.startTransaction = async (level) => {
        const tx = await start(level);
        const read = tx.queryRaw.bind(tx);
        tx.queryRaw = (sql) => { queries += 1; return read(sql); };
        return tx;
      };
      return database;
    });
  }

  beforeAll(async () => {
    countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    ownerRole = (await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } })).id;
    audit = new AuditService(prisma);
    office = new HrOffice({ isEnabled: async (_: string, feature: string) => feature !== 'hr-office' } as never);
    types = new LeaveTypesService(prisma, audit);
    balances = new LeaveBalancesService(prisma, audit);
    opening = new LeaveOpeningService(prisma, audit, balances);
    credits = new LeaveCreditsService(prisma);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    jobs = new HrJobService(prisma, audit, office);
    imports = new EmployeeImportService(prisma, audit, office, {} as never);
    history = new HrHistoryService(prisma, office);
    settings = new HrSettingsService(prisma, audit, office);
  });
  beforeEach(() => { on('2027-01-04'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (!prisma) return;
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('the leave types', () => {
    it('are there from the start, once, also when two people look at the same moment', async () => {
      const of = await company({ from: null });
      const [one, two] = await Promise.all([list(of), list(of)]);
      expect(two).toEqual(one);
      expect(one.map(({ name, shortName, version, people, least, versions }) => [name, shortName, version, people, least?.days ?? null, versions.length])).toEqual([
        ['Earned leave', 'Earned', 1, 0, 12, 1], ['Casual leave', 'Casual', 1, 0, 12, 1], ['Sick leave', 'Sick', 1, 0, 12, 1], ['Leave without pay', 'Unpaid', 1, 0, null, 1],
      ]);
      expect(one[0].versions).toEqual([{ id: expect.any(String), ...YEARLY, afterMonths: 12, carryOver: 45, validFrom: null, state: 'CURRENT', warnings: [] }]);
      expect(await historyOf(of)).toEqual([]);
    });

    it('do not come back once they are in the archive', async () => {
      const of = await company();
      await as(of, () => prisma.hrLeaveType.create({ data: { companyId: of.companyId, kind: 'UNPAID', name: 'Unpaid', shortName: 'Unpaid', archived: true, versions: { create: { ...BY_HAND, forWhom: [], companyId: of.companyId } } } }));
      expect((await list(of)).map(({ name, archived }) => [name, archived])).toEqual([['Unpaid', true]]);
    });

    it('are added once for each key, stand in the history, and not with their days in the audit log', async () => {
      const of = await company();
      await hire(of, 'Asha');
      await hire(of, 'Bala', { employmentType: 'INTERN' });
      const key = randomUUID();
      // The first thing that is done here: the four from the start are there too.
      const rules = { days: 2.5, afterMonths: 6, joining: 'MONTHS_LEFT', carryOver: null, forWhom: ['PART_TIME', 'INTERN'] };
      const [added, pressedTwice] = await Promise.all([add(of, { key, ...rules }), add(of, { key, ...rules })]);
      expect(pressedTwice).toEqual(added);
      expect(added).toMatchObject({ ...MARRIAGE, archived: false, version: 1, people: 1, least: null, versions: [{ ...YEARLY, ...rules, forWhom: ['INTERN', 'PART_TIME'], validFrom: '2027-01-01', state: 'CURRENT' }] });
      expect(await add(of, { key, ...rules, forWhom: ['INTERN', 'PART_TIME'] })).toEqual(added);
      for (const other of [{ days: 3 }, { name: 'Study leave' }, { validFrom: '2027-01-05' }]) expect(await refusal(add(of, { key, ...rules, ...other }))).toBe('409 KEY_USED');
      expect(await list(of)).toHaveLength(5);
      expect(await historyOf(of)).toEqual([{
        action: 'LEAVE_TYPE_ADDED', who: null, reason: null,
        changes: [
          'leaveType: null > Marriage leave', 'leaveKind: null > OTHER', 'shortName: null > Marriage', 'credit: null > YEARLY', 'daysAYear: null > 2.5', 'afterMonths: null > 6', 'joining: null > MONTHS_LEFT',
          'carryOver: null > NO_LIMIT', 'halfDays: null > true', 'forWhom: null > INTERN, PART_TIME', 'onlyHr: null > false', 'validFrom: null > 2027-01-01',
        ],
      }]);
      const [{ newValues }] = await prisma.auditLog.findMany({ where: { companyId: of.companyId, entityType: 'HR_LEAVE_TYPE' } });
      expect(newValues).toMatchObject({ event: 'LEAVE_TYPE_ADDED', name: 'Marriage leave' });
      expect(JSON.stringify(newValues)).not.toContain('2.5');
    });

    it('have names that the header of an Excel file can tell apart', async () => {
      const of = await company();
      const fathers = await add(of, { name: "Father's leave", shortName: 'Father' });
      expect(await refusal(add(of, { name: 'FATHER’S leave', shortName: 'Other' }))).toBe('409 NAME_TAKEN name');
      expect((await refusedWith(add(of, { name: 'Another', shortName: 'casual' })))).toMatchObject({ code: 'NAME_TAKEN', message: 'There is already a leave type called "Casual".', details: { field: 'shortName' } });
      for (const name of ['Name', 'employee NUMBER']) expect(await refusal(add(of, { name, shortName: 'New' }))).toBe('400 name');
      expect(await refusal(update(of, fathers.id, { name: 'name' }))).toBe('400 name');
      expect(await refusal(update(of, fathers.id, { name: 'Sick leave' }))).toBe('409 NAME_TAKEN name');
      expect(await refusal(add(of, { kind: 'CASUAL', name: 'More casual leave', shortName: 'More' }))).toBe('409 KIND_IN_USE kind');
    });

    it('go into the archive and come back, but for the three that the law gives to everybody', async () => {
      const of = await company();
      for (const kind of ['EARNED', 'SICK', 'CASUAL']) expect(await refusal(update(of, (await typeOf(of, kind)).id, { archived: true }))).toBe('409 TYPE_STAYS archived');
      const asha = await hire(of, 'Asha');
      const { id } = await add(of, { carryOver: null });
      await hourly();
      const archived = await update(of, id, { archived: true, version: 1 });
      expect(archived).toMatchObject({ archived: true, version: 2, people: 0 });
      expect(await refusal(setRules(of, id, '2027-02-01', { days: 3 }))).toBe('409 TYPE_ARCHIVED');
      expect(await update(of, id, { archived: true })).toEqual(archived);
      // Days that somebody has are shown still.
      expect((await left(of, asha)).Marriage).toBe(12);

      await add(of, { validFrom: '2027-01-04' });
      expect(await refusal(update(of, id, { archived: false }))).toBe('409 NAME_TAKEN archived');
      on('2027-02-10');
      expect(await update(of, id, { archived: false, name: 'Wedding leave', shortName: 'Wedding' })).toMatchObject({ archived: false, version: 3, people: 1 });
      const { restoredOn } = await prisma.hrLeaveType.findUniqueOrThrow({ where: { id } });
      expect(formatDay(restoredOn!)).toBe('2027-02-10');
      await hourly();
      expect(await ledger(asha, id)).toEqual(['YEAR:2027 2027-01-01 12']);
      expect((await historyOf(of)).slice(1).map(({ action, changes }) => [action, ...changes])).toEqual([
        ['LEAVE_TYPE_ARCHIVED', 'leaveType: null > Marriage leave', 'archived: false > true'],
        ['LEAVE_TYPE_ADDED', ...Array(12).fill(expect.any(String))],
        ['LEAVE_TYPE_CHANGED', 'leaveType: null > Wedding leave', 'name: Marriage leave > Wedding leave', 'shortName: Marriage > Wedding', 'archived: true > false'],
      ]);

      const unpaid = await typeOf(of, 'UNPAID');
      await update(of, unpaid.id, { archived: true });
      await add(of, { ...BY_HAND, kind: 'UNPAID', name: 'Unpaid leave', shortName: 'No pay', validFrom: '2027-02-10' });
      expect(await refusal(update(of, unpaid.id, { archived: false }))).toBe('409 KIND_IN_USE archived');
      expect(await refusal(update(of, randomUUID(), { archived: false }))).toBe('404 TYPE_NOT_FOUND');
    });

    it('are never below the law', async () => {
      const of = await company();
      const [earned, sick] = [await typeOf(of, 'EARNED'), await typeOf(of, 'SICK')];
      expect(await refusedWith(setRules(of, earned.id, '2027-02-01', { days: 11.5, carryOver: 45 }))).toEqual({ code: 'BELOW_LAW', message: 'The law gives at least 12 days a year.', details: { field: 'days' } });
      expect(await refusal(setRules(of, sick.id, '2027-02-01', { forWhom: ['FULL_TIME'] }))).toBe('400 BELOW_LAW forWhom');
      expect(await refusal(add(of, { days: 12.25 }))).toBe('400 RULES_DO_NOT_FIT days');
    });

    it('get rules from a day on; the same day again replaces them, and coming ones can be taken back', async () => {
      const of = await company();
      const { id, versions: [first] } = await typeOf(of, 'CASUAL');
      expect(await setRules(of, id, '2027-06-01', { days: 15 })).toMatchObject({ version: 2, versions: [{ days: 15, validFrom: '2027-06-01', state: 'COMING' }, { days: 12, state: 'CURRENT' }] });
      const changed = await setRules(of, id, '2027-06-01', { days: 18 });
      expect(changed).toMatchObject({ version: 3, versions: [{ days: 18 }, { days: 12 }] });
      // The same once more is no change.
      expect(await setRules(of, id, '2027-06-01', { days: 18 })).toEqual(changed);
      expect(await refusal(as(of, () => types.takeBack(of.owner, id, first.id)))).toBe('409 RULES_HAVE_STARTED');
      expect(await refusal(as(of, () => types.takeBack(of.owner, id, randomUUID())))).toBe('404 RULES_NOT_FOUND');
      expect(await as(of, () => types.takeBack(of.owner, id, changed.versions[0].id, 3))).toMatchObject({ version: 4, versions: [{ days: 12, state: 'CURRENT' }] });
      expect((await historyOf(of)).map(({ action, changes }) => [action, ...changes.slice(1)])).toEqual([
        ['LEAVE_TYPE_CHANGED', 'validFrom: null > 2027-06-01', 'daysAYear: 12 > 15'], ['LEAVE_TYPE_CHANGED', 'validFrom: null > 2027-06-01', 'daysAYear: 15 > 18'], ['LEAVE_TYPE_CHANGED', 'validFrom: 2027-06-01 > null', 'daysAYear: 18 > 12'],
      ]);
      const coming = await add(of, { validFrom: '2027-06-01' });
      expect(coming).toMatchObject({ people: 0, versions: [{ state: 'COMING' }] });
      expect(await refusal(as(of, () => types.takeBack(of.owner, coming.id, coming.versions[0].id)))).toBe('409 ONLY_RULES');
    });

    it('get rules from last month on while nobody has a balance, and from today on after that', async () => {
      const of = await company({ from: '2026-12-01' });
      const { id } = await typeOf(of, 'CASUAL');
      expect(await refusal(setRules(of, id, '2026-11-30', { days: 15 }))).toBe('400 validFrom');
      await setRules(of, id, '2026-12-01', { days: 15 });
      const asha = await hire(of, 'Asha');
      await hourly();
      expect(await ledger(asha, id)).toEqual(['YEAR:2027 2027-01-01 15']);
      expect(await refusedWith(setRules(of, id, '2027-01-03', { days: 18 }))).toEqual({ message: 'Choose a day from 4 January 2027 to 4 January 2028.', details: { field: 'validFrom' } });
      expect(await refusal(setRules(of, id, '2028-01-05', { days: 18 }))).toBe('400 validFrom');
      expect(await refusal(setRules(of, id, '2027-01-04', { days: 18 }))).toBe('done');
    });

    it('are not changed by a page that was opened before somebody else changed them', async () => {
      const of = await company();
      const { id } = await typeOf(of, 'SICK');
      await update(of, id, { name: 'Medical leave', version: 1 }, of.hr);
      const { message, ...refused } = await refusedWith(setRules(of, id, '2027-02-01', { days: 15, version: 1 }));
      expect(refused).toEqual({ code: 'CHANGED_MEANWHILE', details: { by: 'Meena of HR', at: expect.any(String) } });
      expect(message).toMatch(/^Meena of HR changed this/);
      const answers = await Promise.all([refusal(update(of, id, { name: 'Sick days', version: 2 })), refusal(update(of, id, { name: 'Ill', version: 2 }))]);
      expect(answers.sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
    });
  });

  describe('another way of giving the days', () => {
    const keysOf = async (id: string, typeId: string) => (await ledger(id, typeId)).map((line) => line.split(' ')[0]);

    for (const [what, before, after, oldKey, newKey] of [['by the year to by the month', YEARLY, MONTHLY, 'YEAR:2028', 'MONTH:2028-01'], ['by the month to by the year', MONTHLY, YEARLY, 'MONTH:2028-01', 'YEAR:2028']] as const) {
      it(`from ${what} is possible on the first day of the year until the days of it are given`, async () => {
        const [early, late] = [await company(), await company()];
        on('2028-01-01');
        for (const of of [early, late]) {
          await hire(of, 'Asha');
          const { id } = await typeOf(of, 'CASUAL');
          await as(of, () => prisma.hrLeaveTypeVersion.updateMany({ where: { typeId: id }, data: { ...before, forWhom: [] } }));
        }
        const casual = async (of: Company) => (await typeOf(of, 'CASUAL')).id;
        const asha = async (of: Company) => (await prisma.employee.findFirstOrThrow({ where: { companyId: of.companyId } })).id;
        await setRules(early, await casual(early), '2028-01-01', after);
        await hourly();
        expect((await keysOf(await asha(early), await casual(early))).filter((key) => key.includes('2028'))).toEqual([newKey]);
        expect((await keysOf(await asha(late), await casual(late))).filter((key) => key.includes('2028'))).toEqual([oldKey]);

        expect(await refusedWith(setRules(late, await casual(late), '2028-01-01', after))).toEqual({
          code: 'CREDIT_WITH_THE_YEAR', message: 'Days of this leave year are given already. How they are given can change on 1 January 2029.', details: { field: 'validFrom' },
        });
        // Also back to what held before, on the same day: the days of the new way are given now.
        expect(await refusal(setRules(early, await casual(early), '2028-01-01', before))).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
        // Other days by the same way are fine, and another way from the next year on.
        expect(await refusal(setRules(early, await casual(early), '2028-01-01', { ...after, days: 15 }))).toBe('done');
        on('2028-02-01');
        expect(await refusal(setRules(late, await casual(late), '2028-03-01', after))).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
        expect(await refusal(setRules(late, await casual(late), '2029-01-01', after))).toBe('done');
      });
    }

    it('is possible up to the first day of leave, also for earned leave by the month', async () => {
      const of = await company({ from: '2027-04-01' });
      const { id } = await typeOf(of, 'EARNED');
      expect(await refusal(setRules(of, id, '2027-05-01', { ...MONTHLY, carryOver: 45 }))).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
      expect(await refusal(setRules(of, id, '2027-04-01', { ...MONTHLY, carryOver: 45 }))).toBe('done');
      const asha = await hire(of, 'Asha');
      on('2027-05-01');
      await hourly();
      expect(await ledger(asha, id)).toEqual(['MONTH:2027-04 2027-04-01 1', 'MONTH:2027-05 2027-05-01 1']);
    });

    it('cannot come back by taking the rules between away', async () => {
      const of = await company();
      const { id } = await typeOf(of, 'EARNED');
      const { versions: [without] } = await setRules(of, id, '2028-01-01', { carryOver: 45 });
      on('2027-06-01');
      expect(await refusal(setRules(of, id, '2028-01-01', { ...MONTHLY, carryOver: 45 }))).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
      await as(of, () => prisma.hrLeaveTypeVersion.create({ data: { ...MONTHLY, forWhom: [], carryOver: 45, companyId: of.companyId, typeId: id, validFrom: parseDay('2029-01-01') } }));
      expect(await refusal(as(of, () => types.takeBack(of.owner, id, without.id)))).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
    });

    it('nor by taking coming rules away once somebody has the days of that year', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const { id } = await typeOf(of, 'CASUAL');
      await as(of, () => prisma.hrLeaveTypeVersion.updateMany({ where: { typeId: id }, data: { ...MONTHLY, forWhom: [] } }));
      on('2027-06-01');
      const coming = (await setRules(of, id, '2028-01-01', YEARLY)).versions.find(({ validFrom }) => validFrom === '2028-01-01')!;
      const back = () => refusal(as(of, () => types.takeBack(of.owner, id, coming.id)));
      const day = parseDay('2028-01-01');
      const written = await as(of, () => prisma.hrLeaveLine.create({ data: { companyId: of.companyId, employeeId: asha, typeId: id, kind: 'CREDIT', key: 'YEAR:2028', day, days: 12, enteredAt: new Date() } }));
      expect(written.key).toBe('YEAR:2028');
      expect(await back()).toBe('400 CREDIT_WITH_THE_YEAR validFrom');
    });
  });

  describe('the days that the server gives', () => {
    it('are written once: twice, two at once, after days without a server, and with an ended plan', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala', { joiningDate: parseDay('2026-01-20') })];
      const { id: monthly } = await add(of, { ...MONTHLY, days: 10 });
      expect((await left(of, asha)).Earned).toBe(12);
      expect(await ledger(asha)).toEqual([]);
      await Promise.all([hourly(), hourly()]);
      await hourly();
      expect(await ledger(asha)).toEqual(['MONTH:2027-01 2027-01-01 0.83', ...Array(3).fill('YEAR:2027 2027-01-01 12')]);
      expect(await ledger(bala)).toHaveLength(3);
      // The next run comes months later.
      on('2027-04-02');
      await hourly();
      expect(await ledger(asha, monthly)).toEqual(['MONTH:2027-01 2027-01-01 0.83', 'MONTH:2027-02 2027-02-01 0.84', 'MONTH:2027-03 2027-03-01 0.83', 'MONTH:2027-04 2027-04-01 0.83']);
      expect(await ledger(bala, (await typeOf(of, 'EARNED')).id)).toEqual(['YEAR:2027 2027-01-20 12']);
      const lines = await prisma.hrLeaveLine.findMany({ where: { companyId: of.companyId } });
      expect(new Set(lines.map(({ kind, enteredById, reason }) => `${kind} ${enteredById} ${reason}`))).toEqual(new Set(['CREDIT null null']));
      expect(await prisma.hrHistory.count({ where: { companyId: of.companyId, employeeId: { not: null } } })).toBe(0);
    });

    it('come to a company that has never opened the page of the types, and not before the first day', async () => {
      const of = await company({ from: '2028-01-01' });
      const asha = await hire(of, 'Asha');
      on('2027-12-31');
      await hourly();
      expect(await ledger(asha)).toEqual([]);
      on('2028-01-01');
      await hourly();
      expect(await ledger(asha)).toEqual(Array(3).fill('YEAR:2028 2028-01-01 12'));
    });

    it('go to the other companies when one fails', async () => {
      const [broken, fine] = [await company(), await company()];
      const [, asha] = [await hire(broken, 'Bala'), await hire(fine, 'Asha')];
      const breaks = { findMany: async (query: Prisma.HrLeaveTypeFindManyArgs) => { if (query.where!.companyId === broken.companyId) throw new Error('These types are broken'); return prisma.hrLeaveType.findMany(query); } };
      const service = new LeaveCreditsService(new Proxy(prisma, { get: (target, name) => (name === 'hrLeaveType' ? breaks : Reflect.get(target, name)) }));
      expect(await TenantContext.runWithSystemAccess(async () => await service.run())).toMatchObject({ failed: 1 });
      expect(await ledger(asha)).toHaveLength(3);
    });

    it('are written at once for somebody new and after another joining day, from every page', async () => {
      const of = await company();
      const adds = (service: EmployeesService, name: string, joiningDate: string) => as(of, () => service.create(of.owner, { name, employeeCode: `E${++seq}`, joiningDate } as never));
      const { id: asha } = await adds(employees, 'Asha', '2027-01-04');
      expect(await ledger(asha)).toEqual(Array(2).fill('YEAR:2027 2027-01-04 12'));
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2025-06-01', reason: 'Typed wrongly' }));
      expect(await ledger(asha, (await typeOf(of, 'EARNED')).id)).toEqual(['YEAR:2027 2027-01-01 12']);
      const { id: bala } = await adds(employees, 'Bala', '2027-01-04');
      const earlier = new EmployeesService(prisma, {} as never, audit, new HrOffice({ isEnabled: async () => false } as never), { isNeeded: async () => false } as never);
      await as(of, () => earlier.update(of.owner, bala, { joiningDate: '2025-06-01' } as never));
      expect(await ledger(bala)).toHaveLength(3);

      const header = ['Full name', 'Joining day', 'Mobile number', 'Date of birth', 'Shop', 'Employee number'];
      const file = { originalname: 'people.xlsx', buffer: xlsx([header, ['Chitra', '04/03/2024', '9000000001', '14/08/1996', 'Main shop', `C${++seq}`]]) };
      const { checked, errors } = await as(of, () => imports.check(of.owner, file));
      expect(errors).toBe(0);
      await as(of, () => imports.save(of.owner, file, { checked, key: randomUUID() }));
      expect(await ledger((await prisma.employee.findFirstOrThrow({ where: { companyId: of.companyId, name: 'Chitra' } })).id)).toHaveLength(3);
      // When that fails the person is saved all the same.
      const failing = new Proxy(prisma, { get: (target, name) => (name === 'hrLeaveLine' ? { findMany: async () => { throw new Error('Leave is broken'); } } : Reflect.get(target, name)) });
      const { id: devi } = await adds(new EmployeesService(failing, {} as never, audit, office, { isNeeded: async () => false } as never), 'Devi', '2027-01-04');
      expect(await ledger(devi)).toEqual([]);
      await hourly();
      expect(await ledger(devi)).toHaveLength(2);
    });
  });

  describe('a type that goes into the archive', () => {
    it('leaves everybody what is due by then, and nothing of it comes twice', async () => {
      const of = await company({ from: '2026-12-01' });
      const [asha, nila] = [await hire(of, 'Asha'), await hire(of, 'Nila', { joiningDate: null })];
      on('2027-01-02');
      const { id } = await add(of, { ...MONTHLY, validFrom: '2027-01-02' });
      await hourly();
      on('2027-04-02');
      const marriage = async () => [(await left(of, asha)).Marriage, (await left(of, nila)).Marriage];
      expect(await ledger(asha, id)).toEqual(['MONTH:2027-01 2027-01-02 1']);
      expect(await marriage()).toEqual([4, 4]);
      // The job runs at the same moment.
      await Promise.all([update(of, id, { archived: true }), hourly()]);
      expect(await marriage()).toEqual([4, 4]);
      await update(of, id, { archived: false });
      expect(await marriage()).toEqual([4, 4]);
      await hourly();
      expect(await marriage()).toEqual([4, 4]);
      expect(await ledger(asha, id)).toEqual(['MONTH:2027-01 2027-01-02 1', 'MONTH:2027-02 2027-02-01 1', 'MONTH:2027-03 2027-03-01 1', 'MONTH:2027-04 2027-04-01 1']);
    });

    it('needs no first day of leave', async () => {
      const of = await company({ from: null });
      await hire(of, 'Asha');
      const { id } = await add(of);
      expect(await update(of, id, { archived: true })).toMatchObject({ archived: true });
    });
  });

  describe('somebody without a joining day', () => {
    /** In the second leave year. */
    const added = async () => {
      const of = await company();
      on('2028-02-10');
      const { id: nila } = await as(of, () => employees.create(of.owner, { name: 'Nila', employeeCode: `E${++seq}` } as never));
      const [{ id: earned }, { id: casual }, { id: sick }] = [await typeOf(of, 'EARNED'), await typeOf(of, 'CASUAL'), await typeOf(of, 'SICK')];
      return { of, nila, earned, casual, sick };
    };
    const typeDay = (of: Company, id: string, day: string) => as(of, () => jobs.changeJoiningDay(of.owner, id, { day, reason: 'It was missing' }));

    it('sees the days as if nobody waits, but gets no line until the day is typed', async () => {
      const { of, nila, earned, casual, sick } = await added();
      await hourly();
      expect(await ledger(nila)).toEqual([]);
      expect(await leaveOf(of, nila)).toMatchObject({ noJoiningDay: true, misplaced: [] });
      expect(await left(of, nila)).toMatchObject({ Earned: 24, Casual: 12, Sick: 12 });

      await typeDay(of, nila, '2028-01-15');
      expect(await Promise.all([earned, casual, sick].map((type) => ledger(nila, type)))).toEqual([[], ['YEAR:2028 2028-01-15 12'], ['YEAR:2028 2028-01-15 12']]);
      expect(await leaveOf(of, nila)).toMatchObject({ noJoiningDay: false, misplaced: [] });
      expect(await left(of, nila)).toMatchObject({ Earned: 0, Casual: 12, Sick: 12 });
    });

    it('loses nothing when the day lies years back', async () => {
      const { of, nila, earned } = await added();
      const before = await left(of, nila);
      await typeDay(of, nila, '2020-01-01');
      expect(await ledger(nila, earned)).toEqual(['YEAR:2027 2027-01-01 12', 'YEAR:2028 2028-01-01 12']);
      expect(await left(of, nila)).toEqual(before);
    });

    it('keeps the days that were used: of that type alone they are written down', async () => {
      const { of, nila, earned, casual, sick } = await added();
      await give(of, nila, { typeId: casual, days: -2 });
      expect(await Promise.all([earned, casual, sick].map(async (type) => (await ledger(nila, type)).length))).toEqual([0, 3, 0]);
      await setOpening(of, nila, [[sick, 5], [earned, 5]]);
      await setOpening(of, nila, [[sick, 3, 5], [earned, 6, 5]]);
      expect((await ledger(nila, sick)).filter((line) => line.startsWith('YEAR'))).toHaveLength(2);
      expect((await ledger(nila, earned)).filter((line) => line.startsWith('YEAR'))).toEqual([]);
    });
  });

  describe('the list of balances', () => {
    it('has who works here today or later, by name, by shop and by what is searched, in pages', async () => {
      const of = await company();
      const [asha, bala, chitra] = [await hire(of, 'Asha'), await hire(of, 'Bala', { shopId: null, joiningDate: null }), await hire(of, 'Chitra', { joiningDate: parseDay('2027-02-01'), employeeCode: '100%_X' })];
      await hire(of, 'Left', { status: 'EXITED', isActive: false, exitDate: parseDay('2027-01-03') });
      const page = async (query: object = {}) => { const { data, meta } = await as(of, () => balances.list(of.owner, query)); return { names: data.map(({ name }) => name), meta, data }; };
      const { names, data, meta } = await page();
      expect([names, meta]).toEqual([['Asha', 'Bala', 'Chitra'], { nextCursor: null, limit: 50, hasMore: false }]);
      expect(data[0]).toEqual({
        employeeId: asha, name: 'Asha', employeeCode: expect.any(String), designation: null, shop: { id: of.shop, name: 'Main shop' }, noJoiningDay: false, lateDays: 0,
        balances: ['Earned', 'Casual', 'Sick', 'Unpaid'].map((shortName) => expect.objectContaining({ shortName, left: shortName === 'Unpaid' ? null : 12 })),
      });
      expect(data[1]).toMatchObject({ employeeId: bala, shop: null, noJoiningDay: true });
      expect(data[2].balances).toEqual([]);
      expect([(await page({ shopId: of.shop })).names, (await page({ shopId: 'none' })).names, (await page({ search: 'CHI' })).names, (await page({ search: '%_' })).names]).toEqual([['Asha', 'Chitra'], ['Bala'], ['Chitra'], ['Chitra']]);
      const first = await page({ take: 2 });
      expect([first.names, first.meta]).toEqual([['Asha', 'Bala'], { nextCursor: bala, limit: 2, hasMore: true }]);
      expect((await page({ take: 2, cursor: bala })).data.map(({ employeeId }) => employeeId)).toEqual([chitra]);
      // Nothing is written because somebody looks.
      expect(await prisma.hrLeaveLine.count({ where: { companyId: of.companyId } })).toBe(0);
    });

    it('is refused until leave has a first day, and shows that day before it has come', async () => {
      const of = await company({ from: null });
      const asha = await hire(of, 'Asha');
      const { id } = await typeOf(of, 'CASUAL');
      const work = [as(of, () => balances.list(of.owner, {})), leaveOf(of, asha), give(of, asha, { typeId: id }), setOpening(of, asha, [[id, 1]]), as(of, () => opening.template(of.owner)), as(of, () => opening.check(of.owner, undefined))];
      expect(await Promise.all(work.map(refusal))).toEqual(Array(6).fill('403 LEAVE_OFF'));
      await leaveFrom(of, '2028-01-01');
      expect(await left(of, asha)).toEqual({ Earned: 12, Casual: 12, Sick: 12, Unpaid: null });
      expect(await refusedWith(give(of, asha, { typeId: id }))).toEqual({ code: 'LEAVE_NOT_STARTED', message: 'Leave starts on 1 January 2028. Until then enter the opening balance.' });
    });

    it('takes as many queries for 100 people as for one, and so do the job and the setup of a file', async () => {
      const of = await company();
      await hire(of, 'Asha');
      const counted = async () => {
        const counts: number[] = [];
        for (const work of [() => balances.list(of.owner, { take: 100 }), () => types.list(of.owner), () => opening.template(of.owner)]) {
          queries = 0;
          await as<unknown>(of, work);
          counts.push(queries);
        }
        return counts;
      };
      await counted();
      const few = await counted();
      await prisma.employee.createMany({ data: Array.from({ length: 199 }, (_, i) => ({ companyId: of.companyId, employeeCode: `M${i}`, name: `Person ${i}`, joiningDate: parseDay('2020-01-01') })) });
      queries = 0;
      expect(await as(of, () => giveDueCredits(prisma, of.companyId))).toBe(600);
      expect(queries).toBeLessThan(30);
      expect(await counted()).toEqual(few);
      expect(Math.max(...few)).toBeLessThan(15);
    });
  });

  describe('the leave of one person', () => {
    it('has every line of a leave year with the balance after it, and who entered it', async () => {
      const of = await company({ from: '2026-12-01' });
      const asha = await hire(of, 'Asha');
      const { id: casual } = await typeOf(of, 'CASUAL');
      const { id: earned } = await typeOf(of, 'EARNED');
      await setOpening(of, asha, [[casual, 3], [earned, 20]], of.hr);
      await give(of, asha, { typeId: casual, days: -1.5, reason: 'Was here in the old list' });
      const now = await leaveOf(of, asha);
      expect(now).toMatchObject({ canChange: true, years: [2027, 2026], year: { year: 2027, from: '2027-01-01', to: '2027-12-31' }, misplaced: [], opening: { day: '2026-12-01' } });
      expect(now.opening!.days).toEqual([{ typeId: earned, days: 20 }, { typeId: casual, days: 3 }, { typeId: (await typeOf(of, 'SICK')).id, days: null }]);
      const shown = ({ lines }: typeof now, type: string) => lines.filter((line) => line.type.id === type).map(({ day, days, kind, by, after, id }) => [day, kind, days, after, by, id !== null]);
      expect(shown(now, casual)).toEqual([['2027-01-01', 'CREDIT', 12, 12, null, true], ['2027-01-04', 'ADJUSTED', -1.5, 10.5, 'The Owner', true]]);
      expect(shown(now, earned)).toEqual([['2027-01-01', 'CARRIED_OVER', 20, 20, null, false], ['2027-01-01', 'CREDIT', 12, 32, null, false]]);
      const before = await leaveOf(of, asha, 2026);
      expect(shown(before, casual)).toEqual([['2026-12-01', 'OPENING', 3, 3, 'Meena of HR', true]]);
      for (const year of [2025, 2028]) expect(await refusal(leaveOf(of, asha, year))).toBe('400 year');
      expect(await refusal(leaveOf(of, randomUUID()))).toBe('404 NOT_FOUND');
    });

    it('of somebody who has left stays as on their last day, also when that was before leave started here', async () => {
      const of = await company();
      const [asha, bala] = [await hire(of, 'Asha'), await hire(of, 'Bala', { status: 'EXITED', isActive: false, exitDate: parseDay('2025-03-31') })];
      await hourly();
      await as(of, () => jobs.setLastDay(of.owner, asha, { day: '2027-01-04', kind: 'RESIGNED' }));
      on('2028-05-01');
      expect(await leaveOf(of, asha)).toMatchObject({ years: [2027], balances: [{ left: 12 }, { left: 12 }, { left: 12 }, { left: null }] });
      expect(await leaveOf(of, bala)).toMatchObject({ years: [2025], year: { year: 2025 }, opening: null, lines: [] });
      // The last day was entered late: what was given after it can still be looked at.
      const chitra = await hire(of, 'Chitra');
      await hourly();
      await as(of, () => prisma.employee.update({ where: { id: chitra }, data: { status: 'EXITED', isActive: false, exitDate: parseDay('2027-12-31') } }));
      expect(await leaveOf(of, chitra)).toMatchObject({ years: [2028, 2027], year: { year: 2027 } });
      expect((await leaveOf(of, chitra, 2028)).lines.filter(({ kind }) => kind === 'CREDIT')).toHaveLength(3);
    });

    it('says what does not fit after a corrected joining day, with the type', async () => {
      const of = await company();
      const { id: earned } = await typeOf(of, 'EARNED');
      const asha = await hire(of, 'Asha', { joiningDate: parseDay('2025-01-01') });
      await hourly();
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2026-11-15', reason: 'Typed wrongly' }));
      expect((await leaveOf(of, asha)).misplaced).toEqual([{ typeId: earned, text: 'The 12 days of 1 January 2027 do not fit the joining day any more. By that day they come on 15 November 2027. Take them off here, and add them on that day.' }]);
    });
  });

  describe('days by hand', () => {
    it('are added and taken with a reason, once for each key', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const { id: owed } = await add(of, OWED);
      const key = randomUUID();
      const sent = { key, typeId: owed, days: 1, reason: 'Worked on Sunday' };
      const [answer, pressedTwice] = await Promise.all([give(of, asha, sent, of.hr), give(of, asha, sent, of.hr)]);
      expect(pressedTwice).toEqual(answer);
      expect(answer.lines.at(-1)).toMatchObject({ day: '2027-01-04', days: 1, kind: 'ADJUSTED', giveBy: '2027-03-31', reason: 'Worked on Sunday', by: 'Meena of HR', after: 1 });
      expect(answer.balances.find(({ typeId }) => typeId === owed)!.left).toBe(1);
      expect(await Promise.all([give(of, asha, sent, of.hr), give(of, asha, { ...sent, giveBy: '2027-03-31' }, of.hr)])).toEqual([answer, answer]);
      const { id: casual } = await typeOf(of, 'CASUAL');
      for (const other of [{ days: 2 }, { typeId: casual }, { giveBy: '2027-04-30' }, { reason: 'Something else' }]) expect(await refusal(give(of, asha, { ...sent, ...other }))).toBe('409 KEY_USED');
      // The day after: what was sent before is still answered.
      on('2027-03-15');
      expect(await refusal(give(of, asha, { ...sent, day: '2027-01-04' }))).toBe('done');
      expect(await ledger(asha, owed)).toHaveLength(1);
      expect((await historyOf(of)).slice(1)).toEqual([{ action: 'LEAVE_DAYS_ADJUSTED', who: 'Asha', changes: ['leaveType: null > Day off owed', 'leaveDays: null > +1', 'day: null > 2027-01-04', 'giveBy: null > 2027-03-31'], reason: 'Worked on Sunday' }]);
      const [{ newValues }] = await prisma.auditLog.findMany({ where: { companyId: of.companyId, entityType: 'HR_LEAVE_DAYS' } });
      expect(newValues).toEqual({ event: 'LEAVE_DAYS_ADJUSTED' });
      on('2027-04-01');
      expect((await as(of, () => balances.list(of.owner, {}))).data[0].lateDays).toBe(1);
    });

    it('are refused on a day that is not open, for a type that is not for them, and for a day to give by that means nothing', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: parseDay('2027-02-10') });
      on('2027-03-15');
      const [casual, unpaid] = [await typeOf(of, 'CASUAL'), await typeOf(of, 'UNPAID')];
      const interns = await add(of, { forWhom: ['INTERN'], validFrom: '2027-03-15' });
      const archived = await add(of, { name: 'Old', shortName: 'Old', validFrom: '2027-03-15' });
      await update(of, archived.id, { archived: true });
      expect(await refusedWith(give(of, asha, { typeId: casual.id, day: '2027-01-31' }))).toMatchObject({ message: 'Choose a day from 1 February 2027 to 15 March 2027.', details: { field: 'day' } });
      expect(await refusal(give(of, asha, { typeId: casual.id, day: '2027-03-16' }))).toBe('400 day');
      for (const more of [{ typeId: casual.id, day: '2027-02-09' }, { typeId: unpaid.id }, { typeId: interns.id }, { typeId: archived.id }, { typeId: randomUUID() }]) expect(await refusal(give(of, asha, more))).toBe('400 TYPE_NOT_POSSIBLE typeId');
      const { id: owed } = await add(of, { ...OWED, validFrom: '2027-03-15' });
      for (const more of [{ typeId: casual.id, giveBy: '2027-03-31' }, { typeId: owed, giveBy: '2027-03-14' }, { typeId: owed, days: -1, giveBy: '2027-03-31' }]) expect(await refusal(give(of, asha, more))).toBe('400 giveBy');
    });

    it('never bring a balance below zero, on that day or later', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const { id: casual } = await typeOf(of, 'CASUAL');
      on('2027-02-10');
      await give(of, asha, { typeId: casual, days: -7.5 });
      expect(await refusedWith(give(of, asha, { typeId: casual, day: '2027-01-05', days: -5 }))).toEqual({ code: 'BELOW_ZERO', message: 'At most 4.5 days can be taken away. Otherwise a balance falls below zero.', details: { field: 'days', most: 4.5 } });
      const answers = await Promise.all([refusal(give(of, asha, { typeId: casual, days: -4.5 })), refusal(give(of, asha, { typeId: casual, days: -4 }))]);
      expect(answers.sort()).toEqual(['409 BELOW_ZERO days', 'done']);
    });

    it('that take days which are due write those down first, so no later change takes them back', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: parseDay('2025-01-01') });
      const { id: earned } = await typeOf(of, 'EARNED');
      await give(of, asha, { typeId: earned, days: -10 });
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2026-11-15', reason: 'Typed wrongly' }));
      expect((await left(of, asha)).Earned).toBe(2);
      expect(await ledger(asha, earned)).toHaveLength(2);
    });

    it('are not for the own record, whatever says that it is their own, but the Owner', async () => {
      const of = await company();
      const { id: casual } = await typeOf(of, 'CASUAL');
      const [byLogin, byMark, owners] = [await hire(of, 'Meena', { userId: of.hr.id }), await hire(of, 'Meena again'), await hire(of, 'The Owner', { userId: of.owner.id })];
      const hr = { ...of.hr, ownEmployeeId: byMark };
      for (const own of [byLogin, byMark]) {
        expect(await refusal(give(of, own, { typeId: casual }, hr))).toBe('403 OWN_RECORD');
        expect(await refusal(setOpening(of, own, [[casual, 1]], hr))).toBe('403 OWN_RECORD');
        expect((await leaveOf(of, own, undefined, hr)).canChange).toBe(false);
      }
      expect(await refusal(give(of, owners, { typeId: casual }))).toBe('done');
      for (const more of [{ apiKeyId: 'x' }, { supportSessionId: 'x' }]) expect((await leaveOf(of, owners, undefined, { ...of.owner, ...more })).canChange).toBe(false);
    });
  });

  describe('the opening balance of one person', () => {
    it('is kept also when it is 0, and a correction is a line of its own', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      const [{ id: casual }, { id: earned }] = [await typeOf(of, 'CASUAL'), await typeOf(of, 'EARNED')];
      const answer = await setOpening(of, asha, [[casual, 0], [earned, 7.25]]);
      expect(answer.opening!.days).toEqual([{ typeId: earned, days: 7.25 }, { typeId: casual, days: 0 }, { typeId: expect.any(String), days: null }]);
      expect(await left(of, asha)).toMatchObject({ Casual: 12, Earned: 19.25 });
      await setOpening(of, asha, [[casual, 2, 0], [earned, 7.25, 7.25]], of.hr);
      await setOpening(of, asha, [[casual, 1.75, 2]]);
      expect((await ledger(asha, earned))[0]).toBe('OPENING 2027-01-01 7.25');
      const lines = (await leaveOf(of, asha)).lines.filter(({ type }) => type.id === casual).map(({ kind, days, reason }) => [kind, days, reason]);
      expect(lines).toEqual([['OPENING', 0, null], ['CREDIT', 12, null], ['ADJUSTED', 2, 'Opening balance corrected'], ['ADJUSTED', -0.25, 'Opening balance corrected']]);
      expect(await historyOf(of)).toEqual([
        { action: 'LEAVE_OPENING_SET', who: 'Asha', reason: null, changes: ['leaveType: null > Casual leave', 'leaveDays: null > 0', 'leaveType: null > Earned leave', 'leaveDays: null > 7.25'] },
        { action: 'LEAVE_OPENING_SET', who: 'Asha', reason: null, changes: ['leaveType: null > Casual leave', 'leaveDays: 0 > 2'] },
        { action: 'LEAVE_OPENING_SET', who: 'Asha', reason: null, changes: ['leaveType: null > Casual leave', 'leaveDays: 2 > 1.75'] },
      ]);
      const audited = await prisma.auditLog.findMany({ where: { companyId: of.companyId, entityType: 'HR_LEAVE_OPENING' } });
      expect(audited.map(({ newValues }) => newValues)).toEqual(Array(3).fill({ event: 'LEAVE_OPENING_SET', people: 1, changed: 1 }));
    });

    it('is refused with the type it is about, and then nothing of it is saved', async () => {
      const of = await company();
      const [asha, joins] = [await hire(of, 'Asha'), await hire(of, 'Joseph', { joiningDate: parseDay('2027-01-02') })];
      const [{ id: casual }, { id: sick }, { id: unpaid }] = [await typeOf(of, 'CASUAL'), await typeOf(of, 'SICK'), await typeOf(of, 'UNPAID')];
      const { id: interns } = await add(of, { forWhom: ['INTERN'] });
      const about = async (days: Parameters<typeof setOpening>[2]) => { const { code, message, details } = await refusedWith(setOpening(of, asha, days)); return { code, message, details }; };
      for (const wrong of [-1, 366, 4.125, '4', null, undefined]) {
        expect(await about([[sick, 5], [casual, wrong]])).toEqual({ code: undefined, message: 'Type a number from 0 to 365 with at most two decimals.', details: { field: 'days', typeId: casual } });
      }
      for (const typeId of [unpaid, interns, randomUUID()]) expect(await about([[sick, 5], [typeId, 1]])).toEqual({ code: 'TYPE_NOT_POSSIBLE', message: 'This type is not for this person.', details: { field: 'typeId', typeId } });
      expect(await refusedWith(setOpening(of, joins, [[casual, 1]]))).toMatchObject({ code: 'NOT_HERE_THEN', message: 'Joseph did not work here on 1 January 2027.' });
      expect(await refusal(setOpening(of, randomUUID(), [[casual, 1]]))).toBe('404 NOT_FOUND');
      expect(await ledger(asha)).toEqual([]);

      await setOpening(of, asha, [[casual, 5], [interns, 0]], of.hr);
      expect(await ledger(asha)).toEqual(['OPENING 2027-01-01 5']);
      expect(await about([[casual, 6, null]])).toEqual({ code: 'CHANGED_MEANWHILE', message: expect.any(String), details: { typeId: casual, by: 'Meena of HR', at: expect.any(String) } });
      await give(of, asha, { typeId: casual, days: -15 });
      expect(await about([[casual, 2.99, 5]])).toEqual({ code: 'BELOW_ZERO', message: 'At least 3 days. Otherwise a balance falls below zero.', details: { field: 'days', typeId: casual, least: 3 } });
      expect(await refusal(setOpening(of, asha, [[casual, 3, 5]]))).toBe('done');
    });

    it('can stay or go for a type that is no longer for the person', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { employmentType: 'INTERN' });
      const { id: interns } = await add(of, { forWhom: ['INTERN'] });
      await setOpening(of, asha, [[interns, 5]]);
      await prisma.employee.update({ where: { id: asha }, data: { employmentType: 'FULL_TIME' } });
      expect((await leaveOf(of, asha)).opening!.days).toContainEqual({ typeId: interns, days: 5 });
      expect(await refusedWith(setOpening(of, asha, [[interns, 6, 5]]))).toMatchObject({ code: 'TYPE_NOT_POSSIBLE', details: { typeId: interns } });
      expect(await refusal(setOpening(of, asha, [[interns, 0, 5]]))).toBe('done');
    });

    it('can go when the joining day turns out to lie after the first day of leave, and the page says so', async () => {
      const of = await company();
      const study = await add(of, { name: 'Study leave', shortName: 'Study' });
      const { id: earned } = await typeOf(of, 'EARNED');
      const asha = await hire(of, 'Asha', { joiningDate: parseDay('2026-12-01') });
      await setOpening(of, asha, [[earned, 30]]);
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2027-01-15', reason: 'Typed wrongly' }));
      const says = { typeId: earned, text: 'Asha did not work here on 1 January 2027, so the opening balance of 30 days does not fit any more. Set it to 0.' };
      expect(await leaveOf(of, asha)).toMatchObject({ opening: { day: '2027-01-01', days: [{ typeId: earned, days: 30 }] }, misplaced: [says] });
      expect(await refusedWith(setOpening(of, asha, [[earned, 31, 30]]))).toMatchObject({ code: 'TYPE_NOT_POSSIBLE', details: { typeId: earned } });
      // Of a type in the archive the window has no field, so nothing tells HR to use it.
      const bala = await hire(of, 'Bala', { joiningDate: parseDay('2026-12-01') });
      await setOpening(of, bala, [[study.id, 5]]);
      await as(of, () => jobs.changeJoiningDay(of.owner, bala, { day: '2027-01-15', reason: 'Typed wrongly' }));
      await update(of, study.id, { archived: true });
      expect(await leaveOf(of, bala)).toMatchObject({ misplaced: [] });

      expect((await setOpening(of, asha, [[earned, 0, 30]])).misplaced).toEqual([]);
      expect(await left(of, asha)).toMatchObject({ Earned: 0 });
    });

    it('that is lowered rests on no day that can still go away', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: parseDay('2025-01-01') });
      const { id: earned } = await typeOf(of, 'EARNED');
      await setOpening(of, asha, [[earned, 10]]);
      const now = new Date();
      const leave = { companyId: of.companyId, employeeId: asha };
      const { id: requestId } = await as(of, () => prisma.hrRequest.create({ data: { ...leave, kind: 'LEAVE', status: 'APPROVED', key: randomUUID(), reason: 'Family', askedAt: now, decidedAt: now } }));
      await as(of, () => prisma.hrLeaveLine.create({ data: { ...leave, requestId, typeId: earned, day: parseDay('2027-01-04'), days: -10, kind: 'TAKEN', enteredAt: now } }));
      await setOpening(of, asha, [[earned, 0, 10]]);
      await as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2026-11-15', reason: 'Typed wrongly' }));
      expect((await left(of, asha)).Earned).toBe(2);
    });
  });

  function xlsx(rows: unknown[][]): Buffer {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Any name');
    return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
  }

  describe('opening balances from an Excel file', () => {
    const file = (rows: unknown[][]) => ({ originalname: 'opening.xlsx', buffer: xlsx(rows) });
    const rowsOf = async (of: Company, user = of.owner) => {
      const { day, file: buffer } = await as(of, () => opening.template(user));
      const book = XLSX.read(buffer, { type: 'buffer' });
      const read = (sheet: string) => XLSX.utils.sheet_to_json<string[]>(book.Sheets[sheet], { header: 1, defval: '' });
      return { day, names: book.SheetNames, rows: read('Opening balances'), about: read('How to') };
    };
    const check = (of: Company, sent: ReturnType<typeof file>, user = of.owner) => as(of, () => opening.check(user, sent));
    const save = (of: Company, sent: ReturnType<typeof file>, checked: string, key = randomUUID(), user = of.owner) => as(of, () => opening.save(user, sent, { checked, key }));
    /** Checked, and then saved. */
    const load = async (of: Company, rows: unknown[][], user = of.owner) => { const sent = file(rows); return save(of, sent, (await check(of, sent, user)).checked, undefined, user); };
    const codesOf = ({ rows }: Awaited<ReturnType<typeof check>>) => rows.flatMap(({ row, problems }) => problems.map(({ column, code }) => `${row} ${column} ${code}`));

    it('is filled in from the template for 14 people, again with other numbers, and never added twice', async () => {
      const of = await company();
      const ids: string[] = [];
      for (let i = 0; i < 14; i += 1) ids.push(await hire(of, `Person ${String(i).padStart(2, '0')}`));
      await hire(of, 'Joins later', { joiningDate: parseDay('2027-01-02') });
      const own = await hire(of, 'Meena', { userId: of.hr.id });
      const { day, names, rows, about } = await rowsOf(of, of.hr);
      expect([day, names, rows.length]).toEqual(['2027-01-01', ['Opening balances', 'How to'], 15]);
      expect([rows[0], rows[1]]).toEqual([['Employee number', 'Name', 'Earned leave', 'Casual leave', 'Sick leave'], [expect.any(String), 'Person 00', '', '', '']]);
      expect(about.at(-1)).toEqual(['Sick leave', 'What the person has left at the start of 1 January 2027, before the days given on that day. Without the days of 2027. An empty cell is 0.']);

      const filled = rows.map((row, i) => (i ? [row[0], row[1], 10 + i, '2.5', ''] : row));
      const key = randomUUID();
      const sent = file(filled);
      const checked = await check(of, sent, of.hr);
      expect(checked).toMatchObject({ people: 14, errors: 0, warnings: 0 });
      const saved = await save(of, sent, checked.checked, key, of.hr);
      expect(saved).toEqual({ people: 14, changed: 14 });
      // Pressed twice, and later: the same answer. With another file the key is used.
      expect(await save(of, sent, checked.checked, key, of.hr)).toEqual(saved);
      expect(await refusal(save(of, file([...filled, []].slice(0, 5)), checked.checked, key, of.hr))).toBe('409 KEY_USED');
      const { id: earned } = await typeOf(of, 'EARNED');
      expect(await ledger(ids[0], earned)).toEqual(['OPENING 2027-01-01 11']);

      const other = filled.map((row, i) => (i === 1 ? [row[0], row[1], 9, 2.5, 0] : row));
      expect([await load(of, filled), await load(of, other), await load(of, other)]).toEqual([{ people: 14, changed: 0 }, { people: 14, changed: 1 }, { people: 14, changed: 0 }]);
      expect((await rowsOf(of)).rows.slice(1, 4)).toEqual([[expect.any(String), 'Meena', '', '', ''], [expect.any(String), 'Person 00', '9', '2.5', '0'], [expect.any(String), 'Person 01', '12', '2.5', '0']]);
      expect(await ledger(ids[0], earned)).toEqual(['OPENING 2027-01-01 11', expect.stringMatching(/^OPENING:[0-9a-f-]{36} 2027-01-01 -2$/), 'YEAR:2027 2027-01-01 12']);
      expect((await historyOf(of)).filter(({ who }) => who === 'Person 00')).toEqual([
        { action: 'LEAVE_OPENING_SET', who: 'Person 00', reason: 'From an Excel file', changes: ['leaveType: null > Earned leave', 'leaveDays: null > 11', 'leaveType: null > Casual leave', 'leaveDays: null > 2.5', 'leaveType: null > Sick leave', 'leaveDays: null > 0'] },
        { action: 'LEAVE_OPENING_SET', who: 'Person 00', reason: 'From an Excel file', changes: ['leaveType: null > Earned leave', 'leaveDays: 11 > 9'] },
      ]);
      const code = (await prisma.employee.findUniqueOrThrow({ where: { id: own } })).employeeCode;
      const withOwn = file([...filled, [code, 'Meena', 5, 5, 5]]);
      expect(codesOf(await check(of, withOwn, of.hr))).toEqual(['16 Employee number OWN_RECORD']);
      expect(await refusal(save(of, withOwn, (await check(of, withOwn, of.hr)).checked, undefined, of.hr))).toBe('409 HAS_ERRORS');
      expect(codesOf(await check(of, withOwn))).toEqual([]);
      const imported = await prisma.hrLeaveImport.findMany({ where: { companyId: of.companyId }, orderBy: { savedAt: 'asc' } });
      expect(imported.map(({ people, changed }) => [people, changed])).toEqual([[14, 14], [14, 0], [14, 1], [14, 0]]);
    });

    it('is checked again when something changed since the check', async () => {
      const of = await company({ from: '2027-02-01' });
      const asha = await hire(of, 'Asha', { employeeCode: 'A-1' });
      const { id: casual } = await typeOf(of, 'CASUAL');
      const rows = [['Employee number', 'Name', 'Earned leave', 'Casual leave', 'Sick leave'], ['A-1', 'Asha', 1, 2, 3]];
      const sent = file(rows);
      const changes: (() => Promise<unknown>)[] = [
        () => as(of, () => prisma.hrCompanyRule.updateMany({ where: { companyId: of.companyId }, data: { value: '2027-03-01' } })),
        () => update(of, casual, { name: 'Casual days' }),
        () => update(of, casual, { name: 'Casual leave' }),
        () => setOpening(of, asha, [[casual, 9]]),
      ];
      for (const change of changes) {
        const { checked } = await check(of, sent);
        await change();
        const refused = await refusedWith(save(of, sent, checked));
        expect(refused).toMatchObject({ code: 'CHECK_AGAIN', details: { checked: { people: 1 } } });
        expect((refused.details!.checked as { checked: string }).checked).not.toBe(checked);
      }
      expect(await ledger(asha)).toEqual(['OPENING 2027-03-01 9']);
    });

    it('names everybody whose month is closed when it is checked, and once more when one is closed before it is saved', async () => {
      const of = await company();
      const ids: string[] = [];
      for (const [i, name] of ['Asha', 'Bala', 'Devi', 'Ravi', 'Kavitha'].entries()) ids.push(await hire(of, name, { employeeCode: `K-${i + 1}` }));
      const close = async (people: string[]) => {
        for (const employeeId of people) {
          const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId: of.companyId, month: parseDay('2027-01-01'), employeeId, key: randomUUID(), lockedAt: new Date(), lockedById: of.owner.id } });
          await prisma.hrLockedDay.create({ data: { lockId, employeeId, date: parseDay('2027-01-15'), companyId: of.companyId, shopId: of.shop, day: {}, pay: {} } });
        }
      };
      const cost = async (sent: ReturnType<typeof file>) => { queries = 0; await check(of, sent); return queries; };
      const header = ['Employee number', 'Name', 'Earned leave', 'Casual leave', 'Sick leave'];
      await load(of, [header, ['K-2', 'Bala', 5, 5, 5], ['K-3', 'Devi', 3, 3, 3]]);
      // A first number, another one, the same ones, a first 0, and somebody without a closed month.
      const [asha, bala, ...others] = [['K-1', 'Asha', 1, '', ''], ['K-2', 'Bala', 5, 6, 5], ['K-3', 'Devi', 3, 3, 3], ['K-4', 'Ravi', '', 0, ''], ['K-5', 'Kavitha', 7, 7, 7]];
      const [all, rest] = [file([header, asha, bala, ...others]), file([header, ...others])];
      await check(of, all);
      const before = await cost(all);
      await close(ids.slice(0, 4));
      expect(await cost(all)).toBe(before);

      const checked = await check(of, all);
      expect([checked.errors, codesOf(checked)]).toEqual([2, ['2 Employee number MONTH_LOCKED', '3 Employee number MONTH_LOCKED']]);
      expect(checked.rows[0].problems[0].text).toBe('January 2027 is closed and keeps what Asha had left then. Open the month again first, or delete the row and use "Add or take days" instead.');
      expect(await refusal(save(of, all, checked.checked))).toBe('409 HAS_ERRORS');

      const fine = await check(of, rest);
      expect(fine.errors).toBe(0);
      await close([ids[4]]);
      const again = await refusedWith(save(of, rest, fine.checked));
      expect([again.code, codesOf(again.details!.checked as typeof checked)]).toEqual(['CHECK_AGAIN', ['4 Employee number MONTH_LOCKED']]);
      expect(await ledger(ids[4])).toEqual([]);
      expect(await load(of, [header, ...others.slice(0, 2)])).toEqual({ people: 2, changed: 1 });
      const { id: casual } = await typeOf(of, 'CASUAL');
      expect(await refusedWith(setOpening(of, ids[0], [[casual, 2]]))).toMatchObject({ code: 'MONTH_LOCKED', message: 'January 2027 is closed and keeps what Asha had left then. Open the month again first, or use "Add or take days" instead.' });
    });

    it('is saved once when it is sent twice at the same moment, and one of two different files is checked again', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { employeeCode: 'A-1' });
      const header = ['Employee number', 'Earned leave', 'Casual leave', 'Sick leave'];
      const [one, two] = [file([header, ['A-1', 1, 1, 1]]), file([header, ['A-1', 2, 2, 2]])];
      const { checked } = await check(of, one);
      const key = randomUUID();
      expect(await Promise.all([1, 2, 3].map(() => save(of, one, checked, key)))).toEqual(Array(3).fill({ people: 1, changed: 1 }));
      const [first, second] = [(await check(of, one)).checked, (await check(of, two)).checked];
      expect((await Promise.all([refusal(save(of, two, second)), refusal(save(of, two, second))])).sort()).toEqual(['409 CHECK_AGAIN', 'done']);
      expect(await refusal(save(of, one, first))).toBe('409 CHECK_AGAIN');
      expect((await left(of, asha)).Casual).toBe(14);
    });
  });

  describe('at the same moment', () => {
    it('a person, the job and a file leave the same balance as one after the other', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { employeeCode: 'A-1' });
      const { id: casual } = await typeOf(of, 'CASUAL');
      const sent = { originalname: 'o.xlsx', buffer: xlsx([['Employee number', 'Earned leave', 'Casual leave', 'Sick leave'], ['A-1', 1, 1, 1]]) };
      const { checked } = await as(of, () => opening.check(of.owner, sent));
      await Promise.all([
        hourly(), hourly(), as(of, () => opening.save(of.owner, sent, { checked, key: randomUUID() })), give(of, asha, { typeId: casual, days: -2 }),
        as(of, () => jobs.changeJoiningDay(of.owner, asha, { day: '2019-06-01', reason: 'Typed wrongly' })), setRules(of, casual, '2027-06-01', { days: 15 }),
      ]);
      expect((await left(of, asha)).Casual).toBe(11);
      expect((await ledger(asha, casual)).filter((line) => line.startsWith('YEAR'))).toHaveLength(1);
    });

    it('whoever only names somebody does not wait for a change of their days; whoever changes them, a leave type or the first day does', async () => {
      const of = await company();
      const { id: casual } = await typeOf(of, 'CASUAL');
      const [boss, asha] = [await hire(of, 'Boss'), await hire(of, 'Asha')];
      let isLocked = () => {};
      let release = () => {};
      const locked = new Promise<void>((resolve) => { isLocked = resolve; });
      const done = new Promise<void>((resolve) => { release = resolve; });
      const holding = as(of, () => prisma.$transaction(async (tx) => { await lockLeave(tx, of.companyId, [boss]); isLocked(); await done; }, { timeout: 20_000 }));
      await locked;
      await as(of, () => prisma.employee.update({ where: { id: asha }, data: { reportsToId: boss } }));
      const finished: string[] = [];
      const waiting = [
        as(of, () => jobs.setLastDay(of.owner, boss, { day: '2027-01-31', kind: 'RESIGNED' })).then(() => finished.push('job')),
        setRules(of, casual, '2027-06-01', { days: 15 }).then(() => finished.push('type')),
        as(of, () => settings.set(of.owner, 'LEAVE_FROM', { value: '2027-02-01', from: '2027-01-04', reason: 'Later' })).then(() => finished.push('first day')),
      ];
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(finished).toEqual([]);
      release();
      await Promise.all([holding, ...waiting]);
      expect(finished.sort()).toEqual(['first day', 'job', 'type']);
    });
  });

  it('another company sees and changes nothing', async () => {
    const [of, other] = [await company(), await company()];
    const asha = await hire(of, 'Asha');
    const { id: casual } = await typeOf(of, 'CASUAL');
    await setOpening(of, asha, [[casual, 5]]);
    expect(await refusal(leaveOf(other, asha))).toBe('404 NOT_FOUND');
    expect(await refusal(give(other, asha, { typeId: casual }))).toBe('404 NOT_FOUND');
    expect(await refusal(setOpening(other, asha, [[casual, 9, 5]]))).toBe('404 NOT_FOUND');
    expect(await refusal(update(other, casual, { name: 'Ours' }))).toBe('404 TYPE_NOT_FOUND');
    expect(await refusal(setRules(other, casual, '2027-06-01', { days: 15 }))).toBe('404 TYPE_NOT_FOUND');
    const theirs = await hire(other, 'Bala');
    expect(await refusal(give(other, theirs, { typeId: casual }))).toBe('400 TYPE_NOT_POSSIBLE typeId');
    expect((await as(other, () => balances.list(other.owner, {}))).data.map(({ name }) => name)).toEqual(['Bala']);
    expect((await as(other, () => balances.list(other.owner, { cursor: asha }))).data).toEqual([]);
    expect(await historyOf(other)).toEqual([]);
  });
});
