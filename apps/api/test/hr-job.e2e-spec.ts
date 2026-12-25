import { randomUUID } from 'crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type HrHandResult, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { settleStaffLogins } from '../src/common/auth/leaver-logins';
import { JobUsageContext } from '../src/common/observability/job-usage-context';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { DepartmentsService } from '../src/modules/employees/departments.service';
import type { CreateEmployeeDto } from '../src/modules/employees/dto/create-employee.dto';
import type { UpdateEmployeeDto } from '../src/modules/employees/dto/update-employee.dto';
import { EmployeesService } from '../src/modules/employees/employees.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import type { ChangeJobDto, JobDto, SetLastDayDto } from '../src/modules/hr-job/job.dto';
import { JobUpkeepService } from '../src/modules/hr-job/job-upkeep.service';
import { JoinersLeaversService } from '../src/modules/hr-job/joiners-leavers.service';
import { payMonth } from '../src/modules/payroll/month-pay';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { selectRunStaff } from '../src/modules/payroll/run-staff';
import { StaffLoginsService } from '../src/modules/staff-logins/staff-logins.service';
import { UsersService } from '../src/modules/users/users.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Noon in India on Thursday, 24 December 2026, unless a test says otherwise. */
const NOON = '2026-12-24T12:00:00+05:30';
const CLOSED = 'SUSPENDED';
const OPEN = ['ACTIVE', null, null];

/** The job of employees by date on a real database (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Job history of employees (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let jobs: HrJobService;
  let upkeep: JobUpkeepService;
  let joinersLeavers: JoinersLeaversService;
  let employees: EmployeesService;
  let departments: DepartmentsService;
  let history: HrHistoryService;
  let logins: StaffLoginsService;
  let people: UsersService;
  let roles: Record<string, string>;
  /** Companies with the switch hr-people, and with hr-office. */
  const withParts = new Set<string>();
  const withHrRole = new Set<string>();
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; owner: RequestUser; main: string; second: string; sales: string; accounts: string };
  type Worker = { id: string; userId: string; sessionId: string };

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hj-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }

  async function company({ isOn = true, timeZone }: { isOn?: boolean; timeZone?: string } = {}): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HJ${tag}${n}`, companyName: `Jobs ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (isOn) withParts.add(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const shop = async (shopName: string) => (await prisma.shop.create({ data: { companyId, shopNumber: `HJ-${tag}-${++seq}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `hj-${tag.toLowerCase()}-${seq}@e2e.local` } })).id;
    const department = async (name: string) => (await prisma.department.create({ data: { companyId, name } })).id;
    const [main, second] = [await shop('Main shop'), await shop('Shop 2')];
    const [sales, accounts] = [await department('Sales'), await department('Accounts')];
    const id = await account('Suganya', RoleName.OWNER, companyId);
    return { companyId, main, second, sales, accounts, owner: { id, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [main, second], permissions: ['employee:read', 'employee:write'] } };
  }

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>(of: Company, fn: (owner: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId: of.companyId, inRLSTx: false, systemAccess: false }, async () => await fn(of.owner));
  };
  /** Added on the page "New employee". */
  const hire = async (of: Company, name: string, more: Partial<CreateEmployeeDto> = {}) => (await as(of, (owner) => employees.create(owner, { name, employeeCode: `E${++seq}`, shopId: of.main, ...more }))).id;
  /** Saved on the form "Edit", as the desktop app does. */
  const edit = (of: Company, id: string, dto: UpdateEmployeeDto) => as(of, (owner) => employees.update(owner, id, dto));
  const jobOf = (of: Company, id: string) => as(of, (owner) => jobs.of(owner, id));
  const change = (of: Company, id: string, more: Omit<ChangeJobDto, 'reason'> & { reason?: string }) => as(of, (owner) => jobs.change(owner, id, { reason: 'Asked by the shop', ...more }));
  const takeBack = (of: Company, id: string, from: string) => as(of, (owner) => jobs.takeBack(owner, id, { from }));
  const joins = (of: Company, id: string, day: string) => as(of, (owner) => jobs.changeJoiningDay(owner, id, { day, reason: 'Starts on another day' }));
  const leaves = (of: Company, id: string, day: string, more: Partial<SetLastDayDto> = {}) => as(of, (owner) => jobs.setLastDay(owner, id, { day, kind: 'RESIGNED', ...more }));
  const stays = (of: Company, id: string) => as(of, (owner) => jobs.takeBackLastDay(owner, id, { reason: 'Stays after all' }));
  const archive = (of: Company, departmentId: string, archived = true) => as(of, (owner) => departments.change(owner, departmentId, { archived }));
  /** What the server does every hour and when it starts. A worker runs it beside the meter for the jobs of a company, which refuses work when the plan has ended. */
  const hourly = () => JobUsageContext.run({ run: async () => { throw new Error('Active subscription required'); } }, () => TenantContext.runWithSystemAccess(async () => await upkeep.run()));

  /** Priya of the examples: Main shop, Sales, Cashier, reports to Ravi. */
  async function priya(of: Company) {
    const ravi = await hire(of, 'Ravi');
    return { ravi, id: await hire(of, 'Priya', { departmentId: of.sales, designation: 'Cashier', reportsToId: ravi }) };
  }

  /** Oldest first: "2027-02-01 COMING: Main shop, Accounts, Cashier, Ravi [department]" */
  const table = ({ lines }: JobDto) => lines.map((line) => `${line.from ?? 'any day'} ${line.state}: ${[line.shop?.name, line.department?.name, line.designation, line.manager?.name].map((text) => text ?? '-').join(', ')}${line.changed.length ? ` [${line.changed.join(', ')}]` : ''}`).reverse();
  const tableOf = async (of: Company, id: string) => table(await jobOf(of, id));
  /** What all other pages read: "Main shop, Sales, Cashier, Ravi" */
  const record = async (id: string) => {
    const { shop, department, designation, reportsTo } = await prisma.employee.findUniqueOrThrow({ where: { id }, select: { shop: true, department: true, designation: true, reportsTo: true } });
    return [shop?.shopName, department?.name, designation, reportsTo?.name].map((text) => text ?? '-').join(', ');
  };
  const statusOf = async (id: string) => {
    const { status, isActive, exitDate } = await prisma.employee.findUniqueOrThrow({ where: { id } });
    return [status, exitDate?.toISOString().slice(0, 10) ?? '-', ...(isActive ? [] : ['archived'])].join(' ');
  };
  /** The HR history of somebody, oldest first: "JOB_CHANGED: designation Cashier > Lead, from - > 2027-01-15" */
  const story = async (of: Company, employeeId: string) => (await as(of, (owner) => history.list(owner, { employeeId, take: 100 }))).data.reverse().filter(({ action }) => action !== 'EMPLOYEE_ADDED')
    .map(({ action, changes, reason }) => `${action}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);

  /** Somebody who has joined the HR app and is signed in on a phone. */
  async function worker(of: Company, name = 'Asha', more: Partial<CreateEmployeeDto> = {}, role: RoleName = RoleName.STAFF): Promise<Worker> {
    const userId = await account(name, role, of.companyId);
    const id = await hire(of, name, { userId, ...more });
    if (role === RoleName.STAFF) await prisma.staffLogin.create({ data: { companyId: of.companyId, employeeId: id, userId, phoneE164: `+9190000${String(++seq).padStart(5, '0')}`, expiresAt: new Date(), joinedAt: new Date(), joinedBy: 'SMS' } });
    const { id: sessionId } = await prisma.session.create({ data: { userId, refreshHash: 'x', client: 'hr-app', deviceId: `phone-${tag}-${++seq}`, activeCompanyId: of.companyId, expiresAt: new Date('2030-01-01') } });
    return { id, userId, sessionId };
  }
  /** Status of the login, from when on it only sends, and until when. In India. */
  const loginOf = async ({ userId }: Pick<Worker, 'userId'>) => {
    const { status, workEndedAt, sendsUntil } = await prisma.companyMembership.findFirstOrThrow({ where: { userId } });
    return [status, ...[workEndedAt, sendsUntil].map((moment) => moment && new Date(moment.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16))];
  };
  const isSignedIn = async ({ sessionId }: Worker) => (await prisma.session.findUniqueOrThrow({ where: { id: sessionId } })).revokedAt === null;
  const checksIn = (of: Company, employeeId: string, instant: string, refused = false) => prisma.hrPunch.create({ data: {
    companyId: of.companyId, employeeId, key: randomUUID(), kind: 'IN', secondsAgo: 1, timeSure: true, phoneTime: instant, deviceId: 'phone', time: new Date(instant), receivedAt: new Date(instant), refused, marks: [], place: 'AT_SHOP', shopId: of.main, photo: 'NONE',
  } });
  /** HR types a time of the day, or sets its two halves. */
  const corrects = (of: Company, employeeId: string, day: string, entry: { checkIn: Date } | { first: HrHandResult; second: HrHandResult }) => prisma.hrDayCorrection.create({ data: {
    companyId: of.companyId, employeeId, date: parseDay(day), kind: 'first' in entry ? 'RESULT' : 'TIMES', ...entry, reason: 'Phone was broken', basis: { kind: 'WORK', holiday: null, shift: null }, correctedAt: new Date(),
  } });

  /** Status with the code and the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });
  const message = (work: Promise<unknown>) => work.then(() => 'done', (error: Error) => error.message);
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await prisma.role.createMany({ data: [{ name: RoleName.STAFF, permissions: [] }], skipDuplicates: true });
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    const audit = new AuditService(prisma);
    const office = new HrOffice({ isEnabled: async (companyId: string, feature: string) => (feature === 'hr-people' ? withParts : withHrRole).has(companyId) } as unknown as FeatureFlagsService);
    jobs = new HrJobService(prisma, audit, office);
    upkeep = new JobUpkeepService(prisma, office);
    joinersLeavers = new JoinersLeaversService(prisma, audit, office);
    employees = new EmployeesService(prisma, {} as never, audit, office, { isNeeded: async () => false } as never);
    departments = new DepartmentsService(prisma, audit, office);
    history = new HrHistoryService(prisma, office);
    logins = new StaffLoginsService(prisma, {} as never, { assertUserLimit: async () => undefined } as never, audit, {} as never, { isEnabled: async () => true } as never, office);
    people = new UsersService(prisma, { get: () => undefined } as never, audit, {} as never, {} as never, {} as never, {} as never, office);
  });
  beforeEach(() => { at(NOON); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('company separation', () => {
    it('nobody and nothing of another company can be used, and it is answered like an unknown id', async () => {
      const [a, b] = [await company(), await company()];
      const [mine, theirs] = [await hire(a, 'Asha'), await hire(b, 'Bala')];
      for (const id of [theirs, randomUUID()]) {
        expect(await refusal(jobOf(a, id))).toBe('404 NOT_FOUND');
        expect(await refusal(change(a, id, { from: '2027-01-15', designation: 'Lead' }))).toBe('404 NOT_FOUND');
        expect(await refusal(takeBack(a, id, '2027-01-15'))).toBe('404 NOT_FOUND');
        expect(await refusal(joins(a, id, '2027-01-15'))).toBe('404 NOT_FOUND');
        expect(await refusal(leaves(a, id, '2027-01-15'))).toBe('404 NOT_FOUND');
        expect(await refusal(stays(a, id))).toBe('404 NOT_FOUND');
        expect(await refusal(change(a, mine, { from: '2027-01-15', managerId: id }))).toBe('400 MANAGER_NOT_FOUND managerId');
      }
      for (const shopId of [b.main, randomUUID()]) expect(await refusal(change(a, mine, { from: '2027-01-15', shopId }))).toBe('400 SHOP_NOT_FOUND shopId');
      for (const departmentId of [b.sales, randomUUID()]) expect(await refusal(change(a, mine, { from: '2027-01-15', departmentId }))).toBe('400 DEPARTMENT_NOT_FOUND departmentId');
      expect(await tableOf(b, theirs)).toEqual(['any day CURRENT: Main shop, -, -, -']);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const theirs = await hire(b, 'Bala');
      await leaves(b, theirs, '2027-01-15');
      const counts = (of: Company) => as(of, () => Promise.all([prisma.hrJobLine.count(), prisma.hrLastDay.count()]));
      expect(await counts(b)).toEqual([1, 1]);
      expect(await counts(a)).toEqual([0, 0]);
      const row = { companyId: b.companyId, employeeId: theirs };
      await expect(as(a, () => prisma.hrJobLine.create({ data: { ...row, validFrom: new Date('2027-02-01'), employmentType: 'FULL_TIME', applied: false } }))).rejects.toThrow(/row-level security/);
      await expect(as(a, () => prisma.hrLastDay.create({ data: { ...row, day: new Date('2027-02-01'), kind: 'OTHER', enteredAt: new Date() } }))).rejects.toThrow(/row-level security/);
    });
  });

  describe('changing the job', () => {
    /** With the coming line of the examples. */
    async function withAccounts() {
      const of = await company();
      const { id, ravi } = await priya(of);
      await change(of, id, { from: '2027-02-01', departmentId: of.accounts });
      return { of, id, ravi };
    }

    it('goes on into later lines, up to one that changed the field itself', async () => {
      const { of, id } = await withAccounts();
      expect(table(await change(of, id, { from: '2027-01-15', designation: 'Senior cashier' }))).toEqual([
        'any day CURRENT: Main shop, Sales, Cashier, Ravi',
        '2027-01-15 COMING: Main shop, Sales, Senior cashier, Ravi [designation]',
        '2027-02-01 COMING: Main shop, Accounts, Senior cashier, Ravi [department]',
      ]);
      // The same start day: one entry with both.
      expect(table(await change(of, id, { from: '2027-01-15', shopId: of.second }))).toEqual([
        'any day CURRENT: Main shop, Sales, Cashier, Ravi',
        '2027-01-15 COMING: Shop 2, Sales, Senior cashier, Ravi [shop, designation]',
        '2027-02-01 COMING: Shop 2, Accounts, Senior cashier, Ravi [department]',
      ]);
      expect(await record(id)).toBe('Main shop, Sales, Cashier, Ravi');
    });

    it('is taken back as a whole, shop included, with everything it carried on', async () => {
      const { of, id } = await withAccounts();
      await change(of, id, { from: '2027-01-15', designation: 'Senior cashier' });
      await change(of, id, { from: '2027-01-15', shopId: of.second });
      expect(table(await takeBack(of, id, '2027-01-15'))).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi', '2027-02-01 COMING: Main shop, Accounts, Cashier, Ravi [department]']);
      await change(of, id, { from: '2027-01-15', designation: 'Senior cashier', shopId: of.second });
      expect(table(await takeBack(of, id, '2027-02-01'))).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi', '2027-01-15 COMING: Shop 2, Sales, Senior cashier, Ravi [shop, designation]']);
      expect(await refusal(takeBack(of, id, '2027-02-01'))).toBe('404 NO_CHANGE_THEN');
    });

    it('a later line that HR entered stays, also when it says the same as the one before', async () => {
      const { of, id } = await withAccounts();
      expect(table(await change(of, id, { from: '2027-01-15', departmentId: of.accounts })).slice(1)).toEqual([
        '2027-01-15 COMING: Main shop, Accounts, Cashier, Ravi [department]', '2027-02-01 COMING: Main shop, Accounts, Cashier, Ravi [department]',
      ]);
      expect(table(await takeBack(of, id, '2027-01-15'))).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi', '2027-02-01 COMING: Main shop, Accounts, Cashier, Ravi [department]']);
    });

    it('the last value of a field counts; who, when and why stand with the change', async () => {
      const of = await company();
      const { id } = await priya(of);
      await change(of, id, { from: '2027-01-15', designation: 'Lead', employmentType: 'PART_TIME', legalGroup: 'WORKER', apprentice: true });
      const job = await change(of, id, { from: '2027-01-15', designation: 'Senior cashier', reason: 'Runs the evening counter' });
      expect(job.lines[0]).toEqual({
        from: '2027-01-15', state: 'COMING', changed: ['designation', 'employmentType', 'legalGroup', 'apprentice'],
        shop: { id: of.main, name: 'Main shop' }, department: { id: of.sales, name: 'Sales' }, designation: 'Senior cashier', manager: { id: expect.any(String), name: 'Ravi', employeeCode: expect.any(String) },
        employmentType: 'PART_TIME', legalGroup: 'WORKER', apprentice: true, reason: 'Runs the evening counter', by: 'Suganya', at: new Date().toISOString(),
      });
      expect(job).toMatchObject({ version: 3, joiningDay: null, lastDay: null, leads: [], canChange: true });
      expect((await jobOf(of, (await prisma.employee.findFirstOrThrow({ where: { companyId: of.companyId, name: 'Ravi' } })).id)).leads).toEqual([{ id, name: 'Priya' }]);
    });

    it('a change that changes nothing writes nothing', async () => {
      const of = await company();
      const { id } = await priya(of);
      const before = await jobOf(of, id);
      expect(await change(of, id, { from: '2027-01-15', designation: 'Cashier', shopId: of.main })).toEqual(before);
      expect(await story(of, id)).toEqual([]);
    });

    it('starts from the first day of last month to one year ahead, while the person works here', async () => {
      const of = await company();
      const id = await hire(of, 'Asha', { joiningDate: '2026-11-10' });
      const from = (day: string) => refusal(change(of, id, { from: day, designation: `From ${day}` }));
      expect(await from('2026-10-31')).toBe('400 DAY_TOO_EARLY from');
      expect(await from('2026-11-09')).toBe('400 BEFORE_JOINING from');
      expect(await from('2027-12-25')).toBe('400 DAY_TOO_LATE from');
      expect(await message(change(of, id, { from: '2026-10-31', designation: 'x' }))).toBe('Choose 1 November 2026 or later.');
      for (const day of ['2026-11-10', '2027-12-24']) expect(await from(day)).toBe('done');
      await leaves(of, id, '2027-06-30');
      expect(await from('2027-07-01')).toBe('400 AFTER_LAST_DAY from');
      expect(await from('2027-06-30')).toBe('done');
    });

    it('from a day in the past it holds at once', async () => {
      const of = await company();
      const { id } = await priya(of);
      expect(table(await change(of, id, { from: '2026-12-10', shopId: of.second, designation: 'Lead' }))).toEqual([
        'any day PAST: Main shop, Sales, Cashier, Ravi', '2026-12-10 CURRENT: Shop 2, Sales, Lead, Ravi [shop, designation]',
      ]);
      expect(await record(id)).toBe('Shop 2, Sales, Lead, Ravi');
      expect(await refusal(takeBack(of, id, '2026-12-10'))).toBe('409 CHANGE_HAS_STARTED');
      expect(await refusal(takeBack(of, id, '2026-12-24'))).toBe('409 CHANGE_HAS_STARTED');
    });

    it('stands in the HR history with names, also one of the legal group alone', async () => {
      const { of, id } = await withAccounts();
      await change(of, id, { from: '2026-12-24', legalGroup: 'SUPERVISOR' });
      await takeBack(of, id, '2027-02-01');
      expect(await story(of, id)).toEqual([
        'JOB_CHANGED: departmentId Sales > Accounts, from - > 2027-02-01 (Asked by the shop)',
        'JOB_CHANGED: legalGroup - > SUPERVISOR, from - > 2026-12-24 (Asked by the shop)',
        'JOB_CHANGE_TAKEN_BACK: departmentId Accounts > Sales, from 2027-02-01 > -',
      ]);
    });

    it('a department from the archive cannot be chosen, and one that somebody gets later cannot go there', async () => {
      const { of, id } = await withAccounts();
      expect(await message(archive(of, of.accounts))).toBe('1 person has this department today or later. Give them another department first.');
      // The change that would give it to them is taken back with the last day.
      await leaves(of, id, '2027-01-31');
      expect(await refusal(archive(of, of.accounts))).toBe('done');
      expect(await refusal(change(of, id, { from: '2027-01-15', departmentId: of.accounts }))).toBe('400 DEPARTMENT_ARCHIVED departmentId');
    });

    it('of two who change the same job the second one hears who was faster', async () => {
      const of = await company();
      const { id } = await priya(of);
      const { version } = await jobOf(of, id);
      await as(of, (owner) => jobs.change(owner, id, { from: '2027-01-15', designation: 'Lead', reason: 'First', version }));
      const at = new Date().toISOString();
      const second = as(of, (owner) => jobs.setLastDay(owner, id, { day: '2027-01-31', kind: 'RETIRED', version }));
      await expect(second).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE', details: { by: 'Suganya', at } } });
      // The old form counts as well, and a page that sends none is not refused.
      const opened = (await jobOf(of, id)).version;
      await edit(of, id, { shopId: of.second });
      expect(await refusal(as(of, (owner) => jobs.takeBack(owner, id, { from: '2027-01-15', version: opened })))).toBe('409 CHANGED_MEANWHILE');
      await edit(of, id, { phone: '9000000161' });
      expect((await jobOf(of, id)).version).toBe(opened + 1);
      expect(await refusal(takeBack(of, id, '2027-01-15'))).toBe('done');
    });
  });

  describe('the manager', () => {
    it('works here on the first day, and is somebody else', async () => {
      const of = await company();
      const id = await hire(of, 'Priya');
      const [ravi, arun] = [await hire(of, 'Ravi'), await hire(of, 'Arun', { joiningDate: '2027-01-15' })];
      await leaves(of, ravi, '2026-12-31');
      const reportsTo = (managerId: string, from: string) => refusal(change(of, id, { from, managerId }));
      expect(await reportsTo(id, '2027-01-15')).toBe('400 OWN_MANAGER managerId');
      expect(await reportsTo(arun, '2027-01-14')).toBe('400 MANAGER_NOT_HERE managerId');
      expect(await reportsTo(ravi, '2027-01-01')).toBe('400 MANAGER_NOT_HERE managerId');
      expect(await message(change(of, id, { from: '2027-01-01', managerId: ravi }))).toBe('Ravi does not work here on 1 January 2027.');
      expect(await reportsTo(ravi, '2026-12-31')).toBe('done');
      expect(await reportsTo(arun, '2027-01-15')).toBe('done');
      // A manager who leaves stays on the lines.
      at('2027-01-05T12:00:00+05:30');
      await hourly();
      expect(await statusOf(ravi)).toBe('EXITED 2026-12-31');
      expect(await record(id)).toBe('Main shop, -, -, Ravi');
    });

    it('nobody can report to somebody who reports to them, today or on a later day', async () => {
      const of = await company();
      const { id, ravi } = await priya(of);
      expect(await message(change(of, ravi, { from: '2026-12-24', managerId: id }))).toBe('Priya reports to Ravi. Two people cannot report to each other.');
      // From 1 February the other way round. Priya's change cannot be taken back before that of Ravi.
      await change(of, id, { from: '2027-02-01', managerId: null });
      expect(await refusal(change(of, ravi, { from: '2027-01-31', managerId: id }))).toBe('400 MANAGER_LOOP managerId');
      await change(of, ravi, { from: '2027-02-01', managerId: id });
      expect(await refusal(takeBack(of, id, '2027-02-01'))).toBe('400 MANAGER_LOOP managerId');
      await takeBack(of, ravi, '2027-02-01');
      expect(await refusal(takeBack(of, id, '2027-02-01'))).toBe('done');
    });

    it('finds a circle over several people that closes only later', async () => {
      const of = await company();
      const { id, ravi } = await priya(of);
      const [kavya, bala] = [await hire(of, 'Kavya'), await hire(of, 'Bala', { reportsToId: id })];
      await change(of, kavya, { from: '2027-03-01', managerId: bala });
      expect(await message(change(of, ravi, { from: '2027-01-15', managerId: kavya }))).toBe('Kavya reports to Bala, Bala reports to Priya, Priya reports to Ravi. People cannot report to each other in a circle.');
    });

    it('a circle from before stays, and is no reason to refuse something else', async () => {
      const of = await company();
      const { id, ravi } = await priya(of);
      await prisma.employee.update({ where: { id: ravi }, data: { reportsToId: id } });
      await hourly();
      expect(await record(ravi)).toBe('Main shop, -, -, Priya');
      expect(await refusal(change(of, id, { from: '2027-01-15', designation: 'Lead' }))).toBe('done');
      expect(await refusal(takeBack(of, id, '2027-01-15'))).toBe('done');
    });

    it('a circle from before does not let another one in', async () => {
      const of = await company();
      const { id, ravi } = await priya(of);
      const meena = await hire(of, 'Meena', { reportsToId: id });
      await prisma.employee.update({ where: { id: ravi }, data: { reportsToId: id } });
      await hourly();
      expect(await message(change(of, id, { from: '2027-01-15', managerId: meena }))).toBe('Meena reports to Priya. Two people cannot report to each other.');
    });

    it('a last day does not take back the change that keeps two managers apart', async () => {
      const of = await company();
      const { id, ravi } = await priya(of);
      await change(of, id, { from: '2027-02-01', managerId: null });
      await change(of, ravi, { from: '2027-02-01', managerId: id });
      expect(await message(leaves(of, id, '2027-01-31'))).toBe('Changes of Priya after this last day are taken back with it. Then Ravi reports to Priya. Two people cannot report to each other. Choose another manager for Ravi first.');
      expect(await refusal(leaves(of, id, '2027-01-31'))).toBe('400 MANAGER_LOOP day');
      expect(await refusal(edit(of, id, { exitDate: '2027-01-31' }))).toBe('400 MANAGER_LOOP exitDate');
      expect(await statusOf(id)).toBe('ACTIVE -');
      expect(await refusal(leaves(of, id, '2027-02-01'))).toBe('done');
      await takeBack(of, ravi, '2027-02-01');
      expect(await refusal(leaves(of, id, '2027-01-31', { reason: 'One day earlier' }))).toBe('done');
    });

    it('two changes at the same moment make no circle', async () => {
      const of = await company();
      const [a, b] = [await hire(of, 'Asha'), await hire(of, 'Bala')];
      const both = await Promise.all([refusal(change(of, a, { from: '2026-12-24', managerId: b })), refusal(change(of, b, { from: '2026-12-24', managerId: a }))]);
      expect(both.sort()).toEqual(['400 MANAGER_LOOP managerId', 'done']);
    });

    it('the old form refuses a circle only where the company has the job history', async () => {
      for (const [isOn, answer] of [[true, '400 MANAGER_LOOP managerId'], [false, 'done']] as const) {
        const of = await company({ isOn });
        const { id, ravi } = await priya(of);
        expect(await refusal(edit(of, ravi, { reportsToId: id }))).toBe(answer);
      }
    });
  });

  describe('the record of today', () => {
    for (const isOn of [true, false]) it(`a coming move stays when something else is saved and the server starts again, with the switch ${isOn ? 'on' : 'off'}`, async () => {
      const of = await company({ isOn });
      const { id } = await priya(of);
      await change(of, id, { from: '2027-02-01', shopId: of.second, designation: 'Lead' });
      await edit(of, id, { phone: '9000000161', shopId: of.main, departmentId: of.sales, designation: 'Cashier' });
      await hourly();
      await edit(of, id, { designation: 'Senior cashier' });
      expect(await tableOf(of, id)).toEqual([
        'any day PAST: Main shop, Sales, Cashier, Ravi',
        '2026-12-24 CURRENT: Main shop, Sales, Senior cashier, Ravi [designation]',
        '2027-02-01 COMING: Shop 2, Sales, Lead, Ravi [shop, designation]',
      ]);
      // It comes true by itself, with the first run after midnight in the company.
      at('2027-01-31T23:35:00+05:30');
      await hourly();
      expect(await record(id)).toBe('Main shop, Sales, Senior cashier, Ravi');
      at('2027-02-01T00:35:00+05:30');
      expect((await tableOf(of, id)).at(-1)).toBe('2027-02-01 CURRENT: Shop 2, Sales, Lead, Ravi [shop, designation]');
      await hourly();
      expect(await record(id)).toBe('Shop 2, Sales, Lead, Ravi');
    });

    it('the day begins when it begins in the company', async () => {
      const of = await company({ timeZone: 'Asia/Dubai' });
      const { id } = await priya(of);
      await change(of, id, { from: '2026-12-25', designation: 'Lead' });
      for (const [instant, designation] of [['2026-12-24T19:59:00Z', 'Cashier'], ['2026-12-24T20:01:00Z', 'Lead']]) {
        at(instant);
        await hourly();
        expect(await record(id)).toBe(`Main shop, Sales, ${designation}, Ravi`);
      }
    });

    it('of two changes from today the second one stays, and one that is changed back leaves the first value', async () => {
      const of = await company();
      const { id } = await priya(of);
      const today = '2026-12-24';
      await change(of, id, { from: today, designation: 'Lead', shopId: of.second });
      await change(of, id, { from: today, designation: 'Senior cashier', shopId: of.main });
      await hourly();
      expect(await record(id)).toBe('Main shop, Sales, Senior cashier, Ravi');
      await change(of, id, { from: today, designation: 'Cashier', shopId: of.second });
      await change(of, id, { from: today, shopId: of.main });
      await hourly();
      expect(await record(id)).toBe('Main shop, Sales, Cashier, Ravi');
      expect(await tableOf(of, id)).toHaveLength(2);
    });

    it('takes over what an older server saved, from today and without a name', async () => {
      const of = await company();
      const { id } = await priya(of);
      await prisma.employee.update({ where: { id }, data: { designation: 'Lead', shopId: of.second, exitDate: parseDay('2027-03-31') } });
      const { id: added } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: 'OLD', name: 'Old', shopId: of.second } });
      await hourly();
      const job = await jobOf(of, id);
      expect(table(job)).toEqual(['any day PAST: Main shop, Sales, Cashier, Ravi', '2026-12-24 CURRENT: Shop 2, Sales, Lead, Ravi [shop, designation]']);
      expect(job.lines[0]).toMatchObject({ by: null, at: null, reason: null });
      expect(job.lastDay).toMatchObject({ day: '2027-03-31', kind: 'OTHER', reason: 'Entered on the old form', by: null });
      expect(await tableOf(of, added)).toEqual(['any day CURRENT: Shop 2, -, -, -']);
      expect(await prisma.hrJobLine.count({ where: { employeeId: added } })).toBe(1);
      await hourly();
      expect(await jobOf(of, id)).toEqual(job);
    });

    it('for somebody who has not started it is the joining day, and for somebody who has left the last day', async () => {
      const of = await company();
      const arun = await hire(of, 'Arun', { joiningDate: '2027-01-15' });
      await edit(of, arun, { departmentId: of.sales });
      expect(await tableOf(of, arun)).toEqual(['any day PAST: Main shop, -, -, -', '2027-01-15 CURRENT: Main shop, Sales, -, - [department]']);
      expect(await record(arun)).toBe('Main shop, Sales, -, -');

      const kumar = await hire(of, 'Kumar', { status: 'EXITED', exitDate: '2026-11-30' });
      await edit(of, kumar, { departmentId: of.accounts });
      expect(await tableOf(of, kumar)).toEqual(['any day PAST: Main shop, -, -, -', '2026-11-30 CURRENT: Main shop, Accounts, -, - [department]']);
      expect(await record(kumar)).toBe('Main shop, Accounts, -, -');
    });

    it('of somebody whose last day was over before the status said so, it is that day; nothing is lost with the status', async () => {
      for (const isSwitchedOnLater of [false, true]) {
        const of = await company({ isOn: false });
        const kumar = await hire(of, 'Kumar', { status: 'ON_NOTICE', exitDate: '2026-11-30' });
        await edit(of, kumar, { shopId: of.second, departmentId: of.accounts });
        expect(await record(kumar)).toBe('Shop 2, Accounts, -, -');
        if (isSwitchedOnLater) {
          withParts.add(of.companyId);
          await hourly();
        } else await edit(of, kumar, { status: 'EXITED' });
        expect([await statusOf(kumar), await record(kumar)]).toEqual(['EXITED 2026-11-30', 'Shop 2, Accounts, -, -']);
        expect((await story(of, kumar)).filter((line) => line.startsWith('JOB_CHANGE_TAKEN_BACK'))).toEqual([]);
      }
    });

    it('saves on the old form go into the history as before, with whoever saved them on the line', async () => {
      const of = await company({ isOn: false });
      const { id } = await priya(of);
      await edit(of, id, { designation: 'Lead' });
      expect((await jobOf(of, id)).lines[0]).toMatchObject({ from: '2026-12-24', designation: 'Lead', by: 'Suganya', reason: null });
      expect(await story(of, id)).toEqual(['EMPLOYEE_CHANGED: designation Cashier > Lead']);
    });

    it('two people who save the same person at once leave one line of today, and it is the record', async () => {
      const of = await company();
      const { id } = await priya(of);
      await Promise.all([edit(of, id, { designation: 'One' }), change(of, id, { from: '2026-12-24', designation: 'Two' }), edit(of, id, { shopId: of.second }), hourly()]);
      const [shop, , designation] = (await record(id)).split(', ');
      expect(shop).toBe('Shop 2');
      expect(['One', 'Two']).toContain(designation);
      expect(await tableOf(of, id)).toEqual(['any day PAST: Main shop, Sales, Cashier, Ravi', `2026-12-24 CURRENT: Shop 2, Sales, ${designation}, Ravi [shop, designation]`]);
    });
  });

  describe('the last day', () => {
    it('today or later is notice, and the day after it the person has left', async () => {
      const of = await company();
      const id = await hire(of, 'Anand');
      const job = await leaves(of, id, '2026-12-31', { reason: 'Moves to Madurai' });
      expect(job.lastDay).toEqual({ day: '2026-12-31', kind: 'RESIGNED', reason: 'Moves to Madurai', by: 'Suganya', at: new Date().toISOString(), loginSendsUntil: null, loginClosedAt: null });
      expect(await statusOf(id)).toBe('ON_NOTICE 2026-12-31');
      at('2026-12-31T23:35:00+05:30');
      await hourly();
      expect(await statusOf(id)).toBe('ON_NOTICE 2026-12-31');
      at('2027-01-01T00:35:00+05:30');
      await hourly();
      expect(await statusOf(id)).toBe('EXITED 2026-12-31');
      expect(await story(of, id)).toEqual([
        'LAST_DAY_SET: exitDate - > 2026-12-31, leavingKind - > RESIGNED, status ACTIVE > ON_NOTICE (Moves to Madurai)',
        'EMPLOYEE_CHANGED: status ON_NOTICE > EXITED (By the system: last day was 31 December 2026)',
      ]);
      const early = await hire(of, 'Early');
      await leaves(of, early, '2026-12-01');
      expect(await statusOf(early)).toBe('EXITED 2026-12-01');
    });

    it('asks for a reason where the rules ask for one, and for a day that is open', async () => {
      const of = await company();
      const id = await hire(of, 'Anand', { joiningDate: '2026-11-10' });
      const day = '2026-12-31';
      for (const kind of ['OTHER', 'DISMISSED'] as const) expect(await refusal(leaves(of, id, day, { kind }))).toBe('400 REASON_MISSING reason');
      expect(await refusal(leaves(of, id, '2026-10-31'))).toBe('400 DAY_TOO_EARLY day');
      expect(await refusal(leaves(of, id, '2026-11-09'))).toBe('400 BEFORE_JOINING day');
      expect(await refusal(leaves(of, id, '2027-12-25'))).toBe('400 DAY_TOO_LATE day');
      await leaves(of, id, day);
      expect(await refusal(leaves(of, id, '2027-01-15'))).toBe('400 REASON_MISSING reason');
      expect(await refusal(leaves(of, id, day, { kind: 'RETIRED' }))).toBe('400 REASON_MISSING reason');
      // The same again changes nothing.
      const before = await jobOf(of, id);
      expect(await leaves(of, id, day)).toEqual(before);
      expect(await story(of, id)).toHaveLength(1);
      await leaves(of, id, '2027-01-15', { reason: 'Two weeks more' });
      const entries = await prisma.hrLastDay.findMany({ where: { employeeId: id }, orderBy: { day: 'asc' } });
      expect(entries).toMatchObject([{ takenBackAt: expect.any(Date), takenBackById: of.owner.id, takenBackReason: 'Two weeks more' }, { takenBackAt: null, reason: 'Two weeks more' }]);
    });

    it('takes back the job changes after it, and they do not come back with the person', async () => {
      const of = await company();
      const { id } = await priya(of);
      await change(of, id, { from: '2027-01-31', designation: 'Lead' });
      await change(of, id, { from: '2027-02-01', shopId: of.second, departmentId: of.accounts });
      expect(table(await leaves(of, id, '2027-01-31'))).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi', '2027-01-31 COMING: Main shop, Sales, Lead, Ravi [designation]']);
      expect(await story(of, id)).toContain('JOB_CHANGE_TAKEN_BACK: shopId Shop 2 > Main shop, departmentId Accounts > Sales, from 2027-02-01 > -');
      const job = await stays(of, id);
      expect([await statusOf(id), job.lastDay, job.lines.length]).toEqual(['ACTIVE -', null, 2]);
      expect((await story(of, id)).at(-1)).toBe('LAST_DAY_TAKEN_BACK: exitDate 2027-01-31 > -, leavingKind RESIGNED > -, status ON_NOTICE > ACTIVE (Stays after all)');
      expect(await refusal(stays(of, id))).toBe('409 NO_LAST_DAY');
    });

    it('names a change that it takes back only when that changed something', async () => {
      const of = await company();
      const { id } = await priya(of);
      await change(of, id, { from: '2027-02-01', departmentId: of.accounts });
      await change(of, id, { from: '2027-01-15', departmentId: of.accounts });
      await leaves(of, id, '2027-01-31');
      expect(await tableOf(of, id)).toHaveLength(2);
      expect((await story(of, id)).filter((line) => line.startsWith('JOB_CHANGE_TAKEN_BACK'))).toEqual([]);
    });

    it('that an older server saved takes back later changes too, and the history says so', async () => {
      const of = await company();
      const { id } = await priya(of);
      await change(of, id, { from: '2027-02-01', departmentId: of.accounts });
      await prisma.employee.update({ where: { id }, data: { exitDate: parseDay('2027-01-31') } });
      await hourly();
      // Of one moment: in any order.
      const told = await story(of, id);
      expect(told.filter((line) => line.includes('By the system')).sort()).toEqual([
        'EMPLOYEE_CHANGED: status ACTIVE > ON_NOTICE (By the system: last day is 31 January 2027)',
        'JOB_CHANGE_TAKEN_BACK: departmentId Accounts > Sales, from 2027-02-01 > - (By the system: last day is 31 January 2027)',
      ]);
      expect(await tableOf(of, id)).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi']);
      await hourly();
      expect(await story(of, id)).toHaveLength(told.length);
    });

    it('that an older server saved is told, too, when HR changes the job before the server looks', async () => {
      const of = await company();
      const { id } = await priya(of);
      await change(of, id, { from: '2027-02-01', departmentId: of.accounts });
      await prisma.employee.update({ where: { id }, data: { exitDate: parseDay('2027-01-31') } });
      await change(of, id, { from: '2027-01-15', designation: 'Lead' });
      await hourly();
      expect((await story(of, id)).filter((line) => line.startsWith('JOB_CHANGE_TAKEN_BACK'))).toEqual(['JOB_CHANGE_TAKEN_BACK: departmentId Accounts > Sales, from 2027-02-01 > -']);
      expect(await tableOf(of, id)).toEqual(['any day CURRENT: Main shop, Sales, Cashier, Ravi', '2027-01-15 COMING: Main shop, Sales, Lead, Ravi [designation]']);
    });

    it('is taken back with the archive, and also from somebody who has none and does not work here by the status', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      await edit(of, asha, { isActive: false });
      await stays(of, asha);
      expect(await statusOf(asha)).toBe('ACTIVE -');
      expect((await story(of, asha)).at(-1)).toBe('LAST_DAY_TAKEN_BACK: exitDate 2026-12-24 > -, leavingKind OTHER > -, isActive false > true (Stays after all)');

      const bala = await hire(of, 'Bala', { status: 'ON_NOTICE' });
      await stays(of, bala);
      expect(await statusOf(bala)).toBe('ACTIVE -');
      expect(await refusal(stays(of, bala))).toBe('409 NO_LAST_DAY');

      // On notice, in the archive, and the day over: exited, and back again with the page of the job.
      const kumar = await hire(of, 'Kumar', { status: 'ON_NOTICE', exitDate: '2026-12-31' });
      await edit(of, kumar, { isActive: false });
      at('2027-01-02T12:00:00+05:30');
      await hourly();
      expect(await statusOf(kumar)).toBe('EXITED 2026-12-31 archived');
      await edit(of, kumar, { isActive: true, exitDate: null });
      expect(await statusOf(kumar)).toBe('EXITED -');
      await stays(of, kumar);
      expect(await statusOf(kumar)).toBe('ACTIVE -');
    });

    it('nobody comes back to a department in the archive', async () => {
      const of = await company();
      const { id } = await priya(of);
      await leaves(of, id, '2026-12-23');
      await archive(of, of.sales);
      const back = [() => stays(of, id), () => leaves(of, id, '2027-01-31', { reason: 'Stays longer' })];
      for (const comesBack of back) expect(await message(comesBack())).toBe('Their department is in the archive. Take it out of the archive first.');
      expect(await statusOf(id)).toBe('EXITED 2026-12-23');
      expect(await refusal(leaves(of, id, '2026-12-22', { reason: 'One day earlier' }))).toBe('done');
      await archive(of, of.sales, false);
      expect(await refusal(stays(of, id))).toBe('done');
    });

    it('never marks somebody as left who works on with an old last day; payroll still names them, and HR decides', async () => {
      const of = await company();
      const [here, left] = [await hire(of, 'Here'), await hire(of, 'Left')];
      await prisma.employee.updateMany({ where: { id: { in: [here, left] } }, data: { exitDate: parseDay('2026-10-31') } });
      await hourly();
      expect(await Promise.all([here, left].map(statusOf))).toEqual(['ACTIVE 2026-10-31', 'ACTIVE 2026-10-31']);
      const people = await prisma.employee.findMany({ where: { companyId: of.companyId }, orderBy: { name: 'asc' } });
      const pay = people.map(({ id }) => ({ employeeId: id, componentId: 'c', amount: new Prisma.Decimal(18_000), payType: 'MONTHLY' as const, effectiveFrom: parseDay('2026-01-01'), effectiveTo: null, endReason: null, component: { name: 'Basic pay', type: 'EARNING' as const } }));
      expect(selectRunStaff(people, pay, payMonth(2026, 12)).notCalculated).toMatchObject([{ name: 'Here', reason: 'LAST_DAY_IN_PAST' }, { name: 'Left', reason: 'LAST_DAY_IN_PAST' }]);
      // However old it is: "left on that day", or "still works here".
      await leaves(of, left, '2026-10-31', { reason: 'Left then' });
      await stays(of, here);
      expect(await Promise.all([here, left].map(statusOf))).toEqual(['ACTIVE -', 'EXITED 2026-10-31']);
    });

    it('is not before a day with a check-in that counts', async () => {
      const of = await company();
      const id = await hire(of, 'Anand');
      await checksIn(of, id, '2026-12-14T09:01:00+05:30');
      await checksIn(of, id, '2026-12-18T09:02:00+05:30');
      await checksIn(of, id, '2026-12-21T09:00:00+05:30', true);
      expect(await message(leaves(of, id, '2026-12-17'))).toBe('Anand worked on 18 December 2026. Choose that day or a later one.');
      expect(await refusal(leaves(of, id, '2026-12-17'))).toBe('400 WORKED_AFTER day');
      expect(await refusal(leaves(of, id, '2026-12-18'))).toBe('done');
    });

    it('is not before a day that HR entered by hand as worked, nor the joining day after it', async () => {
      const of = await company();
      const id = await hire(of, 'Anand', { joiningDate: '2026-11-02' });
      await corrects(of, id, '2026-12-11', { checkIn: new Date('2026-12-11T09:00:00+05:30') });
      const present = await corrects(of, id, '2026-12-16', { first: 'ABSENT', second: 'PRESENT' });
      await corrects(of, id, '2026-12-18', { first: 'ABSENT', second: 'UNPAID_LEAVE' });
      expect(await message(leaves(of, id, '2026-12-15'))).toBe('Anand worked on 16 December 2026. Choose that day or a later one.');
      await prisma.hrDayCorrection.update({ where: { id: present.id }, data: { undoneAt: new Date() } });
      expect(await message(leaves(of, id, '2026-12-10'))).toBe('Anand worked on 11 December 2026. Choose that day or a later one.');
      expect(await message(joins(of, id, '2026-12-12'))).toBe('Anand worked on 11 December 2026. Choose that day or an earlier one.');
      expect(await refusal(joins(of, id, '2026-12-11'))).toBe('done');
      expect(await refusal(leaves(of, id, '2026-12-11'))).toBe('done');
    });

    it('follows the old form with the switch on or off, and by the day, not by the status', async () => {
      for (const isOn of [true, false]) {
        const of = await company({ isOn });
        const id = await hire(of, 'Anand');
        await edit(of, id, { status: 'ON_NOTICE', exitDate: '2026-12-31' });
        expect((await jobOf(of, id)).lastDay).toMatchObject({ day: '2026-12-31', kind: 'OTHER', reason: 'Entered on the old form', by: 'Suganya' });
        await leaves(of, id, '2026-12-31', { kind: 'RETIRED', reason: 'Is 60' });
        await edit(of, id, { status: 'EXITED' });
        expect((await jobOf(of, id)).lastDay).toMatchObject({ day: '2026-12-31', kind: 'RETIRED' });
        await edit(of, id, { status: 'ACTIVE', exitDate: null });
        expect((await jobOf(of, id)).lastDay).toBeNull();
        // Archived without one: it is today.
        await edit(of, id, { isActive: false });
        expect((await jobOf(of, id)).lastDay).toMatchObject({ day: '2026-12-24', kind: 'OTHER' });
        expect(await prisma.hrLastDay.count({ where: { employeeId: id } })).toBe(3);
      }
    });

    it('changes no status by itself where the company does not have the job history', async () => {
      const of = await company({ isOn: false });
      const { id, userId } = await worker(of, 'Anand', { exitDate: '2026-12-31' });
      for (const instant of [NOON, '2027-01-05T12:00:00+05:30']) {
        at(instant);
        await hourly();
        expect([await statusOf(id), await loginOf({ userId })]).toEqual(['ACTIVE 2026-12-31', OPEN]);
      }
    });
  });

  describe('the login of a leaver', () => {
    it('entered before: open until the last day is over, two days more to send, then closed', async () => {
      const of = await company();
      const anand = await worker(of, 'Anand');
      expect((await leaves(of, anand.id, '2026-12-31')).lastDay).toMatchObject({ loginSendsUntil: '2027-01-02', loginClosedAt: null });
      // The guard compares the time itself, so both moments are there from the start.
      expect(await loginOf(anand)).toEqual(['ACTIVE', '2027-01-01T00:00', '2027-01-03T00:00']);
      at('2027-01-02T23:35:00+05:30');
      await hourly();
      expect([await loginOf(anand), await isSignedIn(anand)]).toEqual([['ACTIVE', '2027-01-01T00:00', '2027-01-03T00:00'], true]);
      at('2027-01-03T00:35:00+05:30');
      await hourly();
      expect([await loginOf(anand), await isSignedIn(anand)]).toEqual([[CLOSED, '2027-01-01T00:00', '2027-01-03T00:00'], false]);
      expect((await jobOf(of, anand.id)).lastDay).toMatchObject({ loginSendsUntil: null, loginClosedAt: '2027-01-02T19:05:00.000Z' });
      expect((await story(of, anand.id)).at(-1)).toBe('LOGIN_CLOSED:  (Closed by the system: last day was 31 December 2026)');
      const told = (await story(of, anand.id)).length;
      await hourly();
      expect(await story(of, anand.id)).toHaveLength(told);
    });

    it('entered late: only sending from now on, for two whole days after today', async () => {
      const of = await company();
      const anand = await worker(of, 'Anand');
      at('2027-01-10T11:00:00+05:30');
      expect((await leaves(of, anand.id, '2026-12-31')).lastDay).toMatchObject({ loginSendsUntil: '2027-01-12' });
      expect(await loginOf(anand)).toEqual(['ACTIVE', '2027-01-01T00:00', '2027-01-13T00:00']);
      at('2027-01-13T00:35:00+05:30');
      await hourly();
      expect((await loginOf(anand))[0]).toBe(CLOSED);
    });

    it('opens again when the last day is taken back, or moves to later', async () => {
      const of = await company();
      const [anand, bala] = [await worker(of, 'Anand'), await worker(of, 'Bala')];
      for (const { id } of [anand, bala]) await leaves(of, id, '2026-12-24');
      at('2026-12-28T12:00:00+05:30');
      await hourly();
      expect([await loginOf(anand), await loginOf(bala)].map(([status]) => status)).toEqual([CLOSED, CLOSED]);
      await stays(of, anand.id);
      expect(await loginOf(anand)).toEqual(OPEN);
      expect(await story(of, anand.id)).toContain('LOGIN_OPENED_AGAIN: ');
      expect((await leaves(of, bala.id, '2027-01-31', { reason: 'One month more' })).lastDay).toMatchObject({ loginSendsUntil: '2027-02-02', loginClosedAt: null });
      expect(await loginOf(bala)).toEqual(['ACTIVE', '2027-02-01T00:00', '2027-02-03T00:00']);
    });

    it('belongs to two records of somebody who came back: it ends with the later one', async () => {
      const of = await company();
      const old = await hire(of, 'Kumar', { exitDate: '2026-06-30', status: 'EXITED' });
      const now = await worker(of, 'Kumar');
      await prisma.companyMembership.updateMany({ where: { userId: now.userId }, data: { isHr: true, ownEmployeeId: old } });
      for (let i = 0; i < 3; i++) await hourly();
      expect([await loginOf(now), await isSignedIn(now)]).toEqual([OPEN, true]);
      // A correction of the old record neither.
      await leaves(of, old, '2026-06-30', { kind: 'RETIRED', reason: 'Was 60' });
      expect(await loginOf(now)).toEqual(OPEN);
      expect((await jobOf(of, old)).lastDay).toMatchObject({ loginSendsUntil: null, loginClosedAt: null });
      await leaves(of, now.id, '2026-12-31');
      expect(await loginOf(now)).toEqual(['ACTIVE', '2027-01-01T00:00', '2027-01-03T00:00']);
      at('2027-01-03T00:35:00+05:30');
      for (let i = 0; i < 2; i++) await hourly();
      expect((await loginOf(now))[0]).toBe(CLOSED);
      for (const id of [old, now.id]) expect((await story(of, id)).filter((line) => line.startsWith('LOGIN_'))).toEqual(id === old ? [] : ['LOGIN_CLOSED:  (Closed by the system: last day was 31 December 2026)']);
      await stays(of, old);
      expect((await loginOf(now))[0]).toBe('ACTIVE');
    });

    it('of somebody who works for HR alone comes back only with the Owner, also while the phone may still send', async () => {
      const of = await company();
      withHrRole.add(of.companyId);
      const [meena, latha] = [await worker(of, 'Meena'), await worker(of, 'Latha')];
      for (const { id, userId } of [meena, latha]) await prisma.companyMembership.updateMany({ where: { userId }, data: { isHr: true, ownEmployeeId: id } });
      const hr: Company = { ...of, owner: { ...of.owner, id: latha.userId, role: RoleName.STAFF, isHr: true, ownEmployeeId: latha.id, accessibleShopIds: [of.main, of.second] } };
      await leaves(of, meena.id, '2026-12-24');
      const ended = ['ACTIVE', '2026-12-25T00:00', '2026-12-27T00:00'];
      expect(await loginOf(meena)).toEqual(ended);
      at('2026-12-26T12:00:00+05:30');
      expect(await refusal(stays(hr, meena.id))).toBe('403 OWNER_ONLY');
      expect([await loginOf(meena), await statusOf(meena.id)]).toEqual([ended, 'ON_NOTICE 2026-12-24']);
      expect(await refusal(stays(of, meena.id))).toBe('done');
      expect(await loginOf(meena)).toEqual(OPEN);
    });

    it('stays paused when somebody paused it on the Users page after the last day', async () => {
      const of = await company();
      const anand = await worker(of, 'Anand');
      await prisma.companyMembership.updateMany({ where: { userId: anand.userId }, data: { defaultShopId: of.main } });
      await leaves(of, anand.id, '2026-12-31');
      await as(of, (owner) => people.update(owner, anand.userId, { isActive: false }));
      expect(await loginOf(anand)).toEqual([CLOSED, null, null]);
      await hourly();
      await stays(of, anand.id);
      expect(await loginOf(anand)).toEqual([CLOSED, null, null]);
    });

    it('one that HR has blocked stays blocked, before the last day and after it was taken back', async () => {
      const of = await company();
      const anand = await worker(of, 'Anand');
      await as(of, (owner) => logins.block(owner, anand.id));
      await leaves(of, anand.id, '2026-12-24');
      at('2026-12-28T12:00:00+05:30');
      await hourly();
      expect(await loginOf(anand)).toEqual([CLOSED, null, null]);
      expect((await jobOf(of, anand.id)).lastDay).toMatchObject({ loginClosedAt: null });
      await stays(of, anand.id);
      expect(await loginOf(anand)).toEqual([CLOSED, null, null]);
    });

    it('a paid login stays open, and an invitation that waits is cancelled', async () => {
      const of = await company();
      const paid = await worker(of, 'Anand', {}, RoleName.ACCOUNTANT);
      const invited = await hire(of, 'Bala');
      await prisma.staffLogin.create({ data: { companyId: of.companyId, employeeId: invited, phoneE164: '+919000099999', expiresAt: new Date('2027-06-01'), codeHash: 'x', codeExpiresAt: new Date('2027-06-01') } });
      for (const id of [paid.id, invited]) await leaves(of, id, '2026-12-24');
      await hourly();
      expect(await prisma.staffLogin.count({ where: { employeeId: invited } })).toBe(1);
      at('2026-12-27T00:35:00+05:30');
      await hourly();
      expect([await loginOf(paid), await isSignedIn(paid)]).toEqual([OPEN, true]);
      expect(await prisma.staffLogin.count({ where: { employeeId: invited } })).toBe(0);
      expect(await story(of, invited)).toContain('LOGIN_INVITATION_CANCELLED: ');
    });

    it('an invitation to work for HR alone is cancelled when the last day is over', async () => {
      const of = await company();
      const [meena, latha] = [await hire(of, 'Meena'), await hire(of, 'Latha')];
      const invite = (employeeId: string | null, email: string) => prisma.userInvitation.create({ data: { email, roleId: roles[RoleName.STAFF], shopId: of.main, isHr: true, employeeId, tokenHash: randomUUID(), invitedById: of.owner.id, expiresAt: new Date('2027-01-31') } });
      const [hers, other, unnamed] = [await invite(meena, 'meena@e2e.local'), await invite(latha, 'latha@e2e.local'), await invite(null, 'nobody@e2e.local')];
      const isOpen = async ({ id }: { id: string }) => (await prisma.userInvitation.findUniqueOrThrow({ where: { id } })).consumedAt === null;
      await leaves(of, meena, '2026-12-24');
      at('2026-12-24T23:35:00+05:30');
      await hourly();
      expect(await isOpen(hers)).toBe(true);
      at('2026-12-25T00:35:00+05:30');
      for (let i = 0; i < 2; i++) await hourly();
      expect(await Promise.all([hers, other, unnamed].map(isOpen))).toEqual([false, true, true]);
      expect((await story(of, meena)).filter((line) => line.startsWith('HR_'))).toEqual(['HR_INVITATION_CANCELLED: email - > meena@e2e.local (By the system: last day was 24 December 2026)']);
    });

    it('the one of somebody who works for HR alone closes too', async () => {
      const of = await company();
      const meena = await worker(of, 'Meena');
      await prisma.companyMembership.updateMany({ where: { userId: meena.userId }, data: { isHr: true, ownEmployeeId: meena.id } });
      await prisma.employee.update({ where: { id: meena.id }, data: { userId: null } });
      expect((await leaves(of, meena.id, '2026-12-24')).hrLogin).toBe('OPEN');
      at('2026-12-27T00:35:00+05:30');
      await hourly();
      expect((await loginOf(meena))[0]).toBe(CLOSED);
      expect((await jobOf(of, meena.id)).hrLogin).toBe('CLOSED');
      expect((await stays(of, meena.id)).hrLogin).toBe('OPEN');
      // Blocked by HR: that is not for the last day to open.
      await prisma.companyMembership.updateMany({ where: { userId: meena.userId }, data: { status: 'SUSPENDED' } });
      expect((await jobOf(of, meena.id)).hrLogin).toBeNull();
      expect((await jobOf(of, (await worker(of)).id)).hrLogin).toBeNull();
    });

    it('stays open when it becomes a paid one in the same moment', async () => {
      const of = await company();
      const { id: employeeId, userId } = await worker(of);
      const now = new Date();
      const paid = await account('Paid', RoleName.OWNER, of.companyId);
      const { roleId } = await prisma.companyMembership.findFirstOrThrow({ where: { userId: paid } });
      const { closed } = await as(of, () => prisma.$transaction((tx) => settleStaffLogins(tx, prisma, { companyId: of.companyId, employeeId, userId }, {
        ends: { workEndedAt: now, sendsUntil: now }, now,
        // Between the reading and the writing.
        endsOf: async () => { await tx.companyMembership.updateMany({ where: { userId }, data: { roleId } }); return undefined; },
      })));
      expect([closed, await loginOf({ userId })]).toEqual([false, OPEN]);
    });

    it('switching the job history on closes the logins of those who left earlier, and of nobody who works on', async () => {
      const of = await company({ isOn: false });
      const [left, withoutDay, lately, oldDay, here] = [await worker(of, 'Left'), await worker(of, 'No day'), await worker(of, 'Lately'), await worker(of, 'Old day'), await worker(of, 'Here')];
      const set = (who: Worker, data: Prisma.EmployeeUncheckedUpdateInput) => prisma.employee.update({ where: { id: who.id }, data });
      await set(left, { status: 'EXITED', exitDate: parseDay('2026-06-30') });
      await set(withoutDay, { status: 'EXITED' });
      await set(lately, { isActive: false, exitDate: parseDay('2026-12-23') });
      await set(oldDay, { exitDate: parseDay('2026-06-30') });
      await hourly();
      for (const who of [left, withoutDay, lately, oldDay, here]) expect(await loginOf(who)).toEqual(OPEN);
      withParts.add(of.companyId);
      await hourly();
      const now = '2026-12-24T12:00';
      expect(await loginOf(left)).toEqual([CLOSED, '2026-07-01T00:00', '2026-07-03T00:00']);
      expect(await loginOf(withoutDay)).toEqual([CLOSED, now, now]);
      expect(await loginOf(lately)).toEqual(['ACTIVE', '2026-12-24T00:00', '2026-12-26T00:00']);
      for (const who of [oldDay, here]) expect(await loginOf(who)).toEqual(OPEN);
      // A last day from before has no name: the Owner stands for the server.
      const [line] = (await as(of, (owner) => history.list(owner, { employeeId: left.id, kind: 'login' }))).data;
      expect(line).toMatchObject({ action: 'LOGIN_CLOSED', by: 'Suganya', reason: 'Closed by the system: last day was 30 June 2026' });
      // Switched off again: no login ends by itself, and one that was closed is not opened.
      withParts.delete(of.companyId);
      await hourly();
      expect([await loginOf(lately), (await loginOf(left))[0]]).toEqual([OPEN, CLOSED]);
    });
  });

  describe('the joining day', () => {
    it('moves with a reason, and the change of the old day with it', async () => {
      const of = await company();
      const id = await hire(of, 'Arun', { joiningDate: '2027-01-15' });
      await change(of, id, { from: '2027-01-15', departmentId: of.sales });
      expect(await joins(of, id, '2027-01-20')).toMatchObject({ joiningDay: '2027-01-20', lines: [{ from: '2027-01-20', department: { name: 'Sales' } }, { from: null }] });
      expect((await story(of, id)).at(-1)).toBe('JOB_CHANGED: joiningDate 2027-01-15 > 2027-01-20 (Starts on another day)');
      expect(await refusal(joins(of, id, '2027-12-25'))).toBe('400 DAY_TOO_LATE day');
      await leaves(of, id, '2027-06-30');
      expect(await refusal(joins(of, id, '2027-07-01'))).toBe('400 AFTER_LAST_DAY day');
    });

    it('meets only changes between the old day and the new one', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha');
      await change(of, asha, { from: '2026-12-24', designation: 'Lead' });
      expect(await refusal(joins(of, asha, '2027-01-02'))).toBe('done');
      expect(await tableOf(of, asha)).toEqual(['any day PAST: Main shop, -, -, -', '2026-12-24 CURRENT: Main shop, -, Lead, - [designation]']);

      // A home shop from before the first day, as the roster kept it.
      const arun = await hire(of, 'Arun', { joiningDate: '2027-01-15' });
      await prisma.hrHomeShop.create({ data: { companyId: of.companyId, employeeId: arun, shopId: of.second, validFrom: parseDay('2026-11-12'), applied: true } });
      await prisma.employee.update({ where: { id: arun }, data: { shopId: of.second } });
      for (const day of ['2027-01-20', '2027-01-10']) expect(await refusal(joins(of, arun, day))).toBe('done');
      expect(await tableOf(of, arun)).toEqual(['any day PAST: Main shop, -, -, -', '2026-11-12 CURRENT: Shop 2, -, -, - [shop]']);
    });

    it('saved wrong on the old form can be put right again, and loses no change', async () => {
      const of = await company({ isOn: false });
      const arun = await hire(of, 'Arun', { joiningDate: '2027-01-15' });
      await change(of, arun, { from: '2027-01-15', departmentId: of.sales });
      await change(of, arun, { from: '2027-01-20', designation: 'Lead' });
      const before = await tableOf(of, arun);
      for (const wrong of ['2027-01-20', '2027-01-25', '2027-01-18']) {
        await edit(of, arun, { joiningDate: wrong });
        await edit(of, arun, { joiningDate: '2027-01-15' });
        expect(await tableOf(of, arun)).toEqual(before);
      }
    });

    it('that moves with a last day in one save takes its change along, and none is said to be gone', async () => {
      const of = await company();
      const arun = await hire(of, 'Arun', { joiningDate: '2027-01-15' });
      await change(of, arun, { from: '2027-01-15', departmentId: of.sales });
      await edit(of, arun, { joiningDate: '2026-12-28', exitDate: '2027-01-10' });
      expect(await tableOf(of, arun)).toEqual(['any day PAST: Main shop, -, -, -', '2026-12-28 CURRENT: Main shop, Sales, -, - [department]']);
      expect((await story(of, arun)).filter((line) => line.startsWith('JOB_CHANGE_TAKEN_BACK'))).toEqual([]);

      // Somebody from before the job lines, with a shop from today on.
      const { id } = await prisma.employee.create({ data: { companyId: of.companyId, employeeCode: 'OLD', name: 'Old', shopId: of.second } });
      await prisma.hrHomeShop.createMany({ data: [{ validFrom: null, shopId: of.main }, { validFrom: parseDay('2026-12-24'), shopId: of.second }].map((line) => ({ ...line, companyId: of.companyId, employeeId: id, applied: true })) });
      expect(await refusal(edit(of, id, { status: 'EXITED', exitDate: '2026-12-10' }))).toBe('done');
      expect(await record(id)).toBe('Main shop, -, -, -');
    });

    it('is not after a change of the job or a check-in that counts', async () => {
      const of = await company();
      const id = await hire(of, 'Asha', { joiningDate: '2026-11-02' });
      await checksIn(of, id, '2026-11-20T09:01:00+05:30');
      expect(await message(joins(of, id, '2026-11-21'))).toBe('Asha worked on 20 November 2026. Choose that day or an earlier one.');
      expect(await refusal(joins(of, id, '2026-11-21'))).toBe('400 WORKED_BEFORE day');
      await change(of, id, { from: '2026-11-16', designation: 'Lead' });
      expect(await refusal(joins(of, id, '2026-11-17'))).toBe('400 AFTER_JOB_CHANGE day');
      expect(await refusal(joins(of, id, '2026-11-16'))).toBe('done');
    });

    it('nobody starts before they are 14, on the new pages and on the old form, where the company has the job history', async () => {
      const of = await company();
      const id = await hire(of, 'Asha', { dateOfBirth: '2013-01-16', joiningDate: '2027-01-16' });
      expect(await refusal(joins(of, id, '2027-01-15'))).toBe('400 UNDER_14 day');
      expect(await refusal(edit(of, id, { joiningDate: '2027-01-15' }))).toBe('400 UNDER_14 joiningDate');
      expect(await refusal(edit(of, id, { dateOfBirth: '2013-01-17' }))).toBe('400 UNDER_14 dateOfBirth');
      expect(await refusal(hire(of, 'Young', { dateOfBirth: '2012-12-25' }))).toBe('400 UNDER_14 dateOfBirth');
      expect(await refusal(edit(of, id, { phone: '9000000161' }))).toBe('done');
      expect(await refusal(hire(await company({ isOn: false }), 'Young', { dateOfBirth: '2012-12-25' }))).toBe('done');
    });
  });

  describe('who may change it', () => {
    it('with the HR role the Owner and HR, and only the Owner for the own record', async () => {
      const of = await company();
      withHrRole.add(of.companyId);
      const meena = await worker(of, 'Meena');
      const asha = await hire(of, 'Asha');
      const admin: Company = { ...of, owner: { ...of.owner, id: await account('Admin', RoleName.ADMIN, of.companyId), role: RoleName.ADMIN } };
      const hr: Company = { ...of, owner: { ...of.owner, id: meena.userId, role: RoleName.STAFF, isHr: true, ownEmployeeId: meena.id, accessibleShopIds: [of.main, of.second] } };
      const steps = (who: Company, id: string) => Promise.all([
        refusal(change(who, id, { from: '2026-12-24', designation: `By ${who.owner.role}` })), refusal(takeBack(who, id, '2027-01-15')), refusal(joins(who, id, '2026-12-01')), refusal(leaves(who, id, '2026-12-31')), refusal(stays(who, id)),
      ]);
      expect(new Set(await steps(admin, asha))).toEqual(new Set(['403 PEOPLE_READ_ONLY']));
      expect(new Set(await steps(hr, meena.id))).toEqual(new Set(['403 OWN_RECORD']));
      expect([(await jobOf(admin, asha)).canChange, (await jobOf(hr, meena.id)).canChange, (await jobOf(hr, asha)).canChange, (await jobOf(of, meena.id)).canChange]).toEqual([false, false, true, true]);
      expect(await refusal(change(hr, asha, { from: '2026-12-24', designation: 'By HR' }))).toBe('done');
      expect(await refusal(change(of, meena.id, { from: '2026-12-24', designation: 'By the Owner' }))).toBe('done');
      for (const dto of [{ shopId: of.second }, { departmentId: of.sales }, { designation: 'Lead' }, { reportsToId: asha }, { employmentType: 'INTERN' }] as UpdateEmployeeDto[]) {
        expect(await refusal(edit(hr, meena.id, dto))).toBe('403 OWN_RECORD');
      }
      expect(await refusal(edit(hr, meena.id, { phone: '9000000161' }))).toBe('done');
    });

    it('somebody who reads for another system sees that nothing can be changed', async () => {
      const of = await company();
      const id = await hire(of, 'Asha');
      for (const more of [{ apiKeyId: 'key' }, { supportSessionId: 'support' }]) {
        expect((await jobOf({ ...of, owner: { ...of.owner, ...more } }, id)).canChange).toBe(false);
      }
    });
  });

  describe('the report of joiners and leavers', () => {
    const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
    const report = (of: Company, more: object = {}) => as(of, (owner) => joinersLeavers.list(owner, { ...DECEMBER, ...more }));
    /** "2026-12-02 JOINED Asha: Main shop, Sales, Cashier" */
    const told = async (of: Company, more: object = {}) =>
      (await report(of, more)).data.map(({ day, step, name, shop, department, designation, leaving }) => `${day} ${step} ${name}: ${[shop?.name, department?.name, designation].map((text) => text ?? '-').join(', ')}${leaving ? ` [${leaving}]` : ''}`);

    it('has each person with the job of the day they joined or left, up to today', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: '2026-12-02', departmentId: of.sales, designation: 'Cashier' });
      await change(of, asha, { from: '2026-12-10', shopId: of.second, designation: 'Lead' });
      const bala = await hire(of, 'Bala', { joiningDate: '2024-01-01' });
      await leaves(of, bala, '2026-12-20', { kind: 'RETIRED' });
      const chitra = await hire(of, 'Chitra', { joiningDate: '2026-12-02' });
      await leaves(of, chitra, '2026-12-24');
      await leaves(of, await hire(of, 'Leaves later', { joiningDate: '2024-01-01' }), '2026-12-28');
      await hire(of, 'Joins later', { joiningDate: '2026-12-28' });
      expect(await told(of)).toEqual([
        '2026-12-02 JOINED Asha: Main shop, Sales, Cashier', '2026-12-02 JOINED Chitra: Main shop, -, -', '2026-12-20 LEFT Bala: Main shop, -, - [RETIRED]', '2026-12-24 LEFT Chitra: Main shop, -, - [RESIGNED]',
      ]);
      expect((await report(of)).meta).toEqual({ to: '2026-12-24', noJoiningDay: 0, noLastDay: 0 });
      // The shop of that day, not the one of today.
      expect([await told(of, { shopId: of.second }), await told(of, { shopId: 'none' })]).toEqual([[], []]);
      expect(await told(of, { from: '2026-12-21' })).toEqual(['2026-12-24 LEFT Chitra: Main shop, -, - [RESIGNED]']);

      await stays(of, bala);
      expect((await told(of)).filter((text) => text.includes('Bala'))).toEqual([]);
    });

    it('has a last day from the old form, and says how many people have no day', async () => {
      const of = await company();
      await edit(of, await hire(of, 'Asha'), { exitDate: '2026-12-15', status: 'EXITED' });
      await hire(of, 'Bala');
      const gone = await hire(of, 'Gone', { joiningDate: '2024-01-01' });
      await prisma.employee.update({ where: { id: gone }, data: { status: 'EXITED' } });
      expect(await told(of)).toEqual(['2026-12-15 LEFT Asha: Main shop, -, - [OTHER]']);
      // Asha stands in the table as somebody who left, but nobody can say when she joined.
      expect((await report(of)).meta).toMatchObject({ noJoiningDay: 2, noLastDay: 1 });
      expect((await report(of, { from: '2026-12-16' })).meta).toMatchObject({ noJoiningDay: 1, noLastDay: 1 });
    });

    it('has people whose pay is hidden: there is no pay in it', async () => {
      const of = await company();
      const asha = await hire(of, 'Asha', { joiningDate: '2026-12-02', basicSalary: 18000 });
      await prisma.employee.update({ where: { id: asha }, data: { payHiddenAt: new Date() } });
      const hr: Company = { ...of, owner: { ...of.owner, id: await account('Meena', RoleName.STAFF, of.companyId), role: RoleName.STAFF, isHr: true } };
      const { data } = await report(hr);
      expect(data.map(({ name }) => name)).toEqual(['Asha']);
      expect(Object.keys(data[0]).sort()).toEqual(['day', 'department', 'designation', 'employeeCode', 'employeeId', 'employmentType', 'leaving', 'name', 'shop', 'step']);
    });

    it('nobody and no shop of another company is in it', async () => {
      const [a, b] = [await company(), await company()];
      await hire(a, 'Asha', { joiningDate: '2026-12-02' });
      await leaves(b, await hire(b, 'Bala', { joiningDate: '2026-12-02' }), '2026-12-20');
      expect([await told(a), (await told(b)).length]).toEqual([['2026-12-02 JOINED Asha: Main shop, -, -'], 2]);
      expect(await refusal(report(a, { shopId: b.main }))).toBe('400 shopId');
      const { content } = await as(a, (owner) => joinersLeavers.file(owner, { ...DECEMBER, format: 'csv' }));
      expect(content.toString('utf8')).not.toContain('Bala');
      const exportsOf = (of: Company) => prisma.auditLog.count({ where: { companyId: of.companyId, action: 'EXPORT_REPORT' } });
      expect([await exportsOf(a), await exportsOf(b)]).toEqual([1, 0]);
    });

    it('refuses a period that is too long, turned around or still to come', async () => {
      const of = await company();
      expect(await refusal(report(of, { from: '2026-10-01' }))).toBe('done');
      expect(await refusal(report(of, { from: '2026-09-30' }))).toBe('400 to');
      expect(await refusal(report(of, { to: '2026-11-30' }))).toBe('400 to');
      expect(await refusal(report(of, { from: '2026-12-25' }))).toBe('400 from');
    });

    it('a file is written down with what was in it, and one that is refused is not', async () => {
      const of = await company();
      await hire(of, 'Asha', { joiningDate: '2026-12-02' });
      await hire(of, 'Bala', { joiningDate: '2026-12-03' });
      const file = (more: object = {}) => as(of, (owner) => joinersLeavers.file(owner, { ...DECEMBER, format: 'csv', ...more }));
      const { name, content } = await file({ search: ' bala ', shopId: of.main });
      expect(name).toBe('joiners-and-leavers-2026-12-01-to-2026-12-24.csv');
      expect(content.toString('utf8').trim().split('\r\n').slice(1)).toEqual([expect.stringContaining('"Bala","Joined","2026-12-03"')]);
      expect((await file({ format: 'xlsx' })).content.subarray(0, 2).toString()).toBe('PK');
      expect(await refusal(file({ shopId: randomUUID() }))).toBe('400 shopId');
      const logged = await prisma.auditLog.findMany({ where: { companyId: of.companyId, action: 'EXPORT_REPORT' }, orderBy: { createdAt: 'asc' } });
      const period = { report: 'joiners-and-leavers', from: '2026-12-01', to: '2026-12-24' };
      expect(logged.map(({ entityType, newValues }) => [entityType, newValues])).toEqual(expect.arrayContaining([
        ['EMPLOYEE', { ...period, format: 'csv', shopId: of.main, searched: true, people: 1 }], ['EMPLOYEE', { ...period, format: 'xlsx', people: 2 }],
      ]));
      expect(logged).toHaveLength(2);

      // In the history too, for everybody who may see the staff lines, and nothing the Owner is told of.
      const { data } = await as(of, (owner) => history.list({ ...owner, role: RoleName.ADMIN, permissions: ['employee:write'] }, { kind: 'employee' }));
      const exported = data.filter(({ action }) => action === 'STAFF_EXPORTED');
      expect(exported.map(({ employee, changes }) => [employee, changes])).toEqual(['2', '1'].map((count) => [null, [{ field: 'period', from: null, to: '2026-12-01 to 2026-12-24' }, { field: 'employeeCount', from: null, to: count }]]));
      expect(await prisma.hrOwnerAlert.count({ where: { companyId: of.companyId, history: { action: 'STAFF_EXPORTED' } } })).toBe(0);
    });

    it('with an HR role is only for the Owner and HR', async () => {
      const of = await company();
      withHrRole.add(of.companyId);
      const both = async (more: Partial<RequestUser>) => {
        const who: Company = { ...of, owner: { ...of.owner, ...more } };
        return [await refusal(report(who)), await refusal(as(who, (user) => joinersLeavers.file(user, { ...DECEMBER, format: 'csv' })))];
      };
      expect(await both({ role: RoleName.ADMIN })).toEqual(Array(2).fill('403 PEOPLE_READ_ONLY'));
      expect(await both({ role: RoleName.STAFF, isHr: true })).toEqual(['done', 'done']);
    });
  });

  it('one person that fails keeps nobody else waiting', async () => {
    const of = await company();
    const [broken, fine] = [await hire(of, 'Broken'), await hire(of, 'Fine')];
    for (const id of [broken, fine]) await change(of, id, { from: '2026-12-25', designation: 'Lead' });
    at('2026-12-25T12:00:00+05:30');
    const settle = jest.spyOn(upkeep as unknown as { bringUpToDate: (who: { employeeId: string }) => Promise<void> }, 'bringUpToDate');
    const real = settle.getMockImplementation() ?? JobUpkeepService.prototype['bringUpToDate' as never];
    settle.mockImplementation(function (this: JobUpkeepService, ...args: [{ employeeId: string }]) {
      return args[0].employeeId === broken ? Promise.reject(new Error('Broken')) : (real as (...all: unknown[]) => Promise<void>).apply(upkeep, args);
    });
    expect((await hourly()).failed).toBe(1);
    settle.mockRestore();
    expect([await record(broken), await record(fine)]).toEqual(['Main shop, -, -, -', 'Main shop, -, Lead, -']);
    expect((await hourly()).failed).toBe(0);
    expect(await record(broken)).toBe('Main shop, -, Lead, -');
  });
});
