import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type HrPayInputKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrJobService } from '../src/modules/hr-job/hr-job.service';
import { LeaveBalancesService } from '../src/modules/hr-leave/leave-balances.service';
import type { CreatePayrollRunDto } from '../src/modules/payroll/dto/create-payroll-run.dto';
import { HiddenPayService } from '../src/modules/payroll/hidden-pay.service';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import type { NewPayInputDto } from '../src/modules/payroll/month/pay-inputs.dto';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { isNumberKind } from '../src/modules/payroll/month/typed-inputs';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { monthStart } from '../src/modules/payroll/pay-months';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { RunPaymentsService } from '../src/modules/payroll/payments/run-payments.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { loadLastPays } from '../src/modules/payroll/run/last-pays.loader';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

const MIGRATIONS = ['20270724100000_hr_leaver_kinds', '20270724101000_hr_run_people', '20270724102000_hr_run_last_day', '20270724103000_hr_run_inputs', '20270724124000_hr_input_checks'];
const OF_RUN: readonly HrPayInputKind[] = ['LEAVE_DAYS', 'DAYS_WORKED', 'EARLIER_DAYS'];

/** Leaver runs and extra runs beside the monthly ones, on a real database (no Redis, no HTTP). What each of them pays: other-run.spec.ts. */
(process.env.DATABASE_URL ? describe : describe.skip)('Leaver and extra runs (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let jobs: HrJobService;
  let balances: LeaveBalancesService;
  let setup: PaySetupService;
  let payments: RunPaymentsService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(240_000);

  const [NOVEMBER, DECEMBER, JANUARY] = ['2026-11', '2026-12', '2027-01'];
  const LAST = '2026-12-11';
  const FIVE_TIMES = [1, 2, 3, 4, 5];
  type FullRun = Awaited<ReturnType<typeof fullRun>>;
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; basic: string; bonus: string };

  /** Noon in India on a day. Only the clock: the database driver needs its timers. */
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
  const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
  };

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    inputs = new PayInputsService(prisma, audit, office);
    hiddenPay = new HiddenPayService(prisma, payroll, office, audit);
    history = new HrHistoryService(prisma, office);
    jobs = new HrJobService(prisma, audit, office);
    balances = new LeaveBalancesService(prisma, audit);
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
    payments = new RunPaymentsService(prisma, audit, payroll, { begin: async () => undefined } as never, new PayrollBooks(payrollPortStub()));
  });
  beforeEach(() => { at('2026-12-14'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // Payments hold their file, a file holds the run, and payslips hold the employees.
    const ofTests = { where: { companyId: { in: companies } } };
    await prisma.hrPayment.deleteMany(ofTests);
    await prisma.hrPaymentFile.deleteMany(ofTests);
    await prisma.payslipVersion.deleteMany(ofTests);
    await prisma.payrollRun.deleteMany(ofTests);
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  const RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
  async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `lv-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from a month on. */
  async function payCompany(firstMonth = DECEMBER): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `LV${tag}${++seq}`, companyName: `Leavers ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'payroll:read'] });
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `LV-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `lv-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
    await startedFrom(prisma, companyId, firstMonth);
    const { id: bonus } = await prisma.salaryComponent.create({ data: { companyId, code: 'BONUS', name: 'Festival bonus', type: 'EARNING', kind: 'BONUS', wageGroup: 'ALLOWANCE' } });
    return { companyId, shopId, owner, hr, accountant, basic: basic.id, bonus };
  }
  /** Somebody who has worked here for years on 18,000, is in PF with pension and in ESI, and is free from professional tax. */
  async function paid(of: Own, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}): Promise<string> {
    const { companyId, shopId, owner, basic } = of;
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } });
    const day = parseDay('2026-01-01');
    await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId: basic, amount: 18_000, payType: 'MONTHLY', typedOn: day, createdAt: day, effectiveFrom: day } });
    await setCovers(prisma, { companyId, userId: owner.id, employeeId }, '2026-10', { pf: 'PF_AND_PENSION', esi: 'IN' });
    await freeFromTax(prisma, companyId, employeeId);
    await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'UPI', upiId: `${name.toLowerCase()}@bank`, applied: true, enteredAt: day } });
    return employeeId;
  }
  const versionOf = async (of: Own, employeeId: string) => (await as(of, () => jobs.of(of.owner, employeeId))).version;
  const leaves = async (of: Own, employeeId: string, day = LAST, user = of.owner) => {
    const version = await versionOf(of, employeeId);
    return as(of, () => jobs.setLastDay(user, employeeId, { day, kind: 'RESIGNED', reason: 'As agreed', version }));
  };
  const stays = async (of: Own, employeeId: string, user = of.owner) => {
    const version = await versionOf(of, employeeId);
    return as(of, () => jobs.takeBackLastDay(user, employeeId, { reason: 'Stays after all', version }));
  };
  const leaver = async (of: Own, name = 'Asha', more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
    const id = await paid(of, name, more);
    await leaves(of, id);
    return id;
  };

  const make = (of: Own, dto: Partial<CreatePayrollRunDto>, user = of.hr) => as(of, () => payroll.createRun(user, { key: randomUUID(), ...dto }));
  const leaverRun = async (of: Own, employeeId: string, user = of.hr) => (await make(of, { type: 'LEAVER', employeeIds: [employeeId] }, user)).id;
  const extraRun = async (of: Own, month: string, employeeIds: string[], ownerOnly?: true) =>
    (await make(of, { type: 'EXTRA', periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), employeeIds, ownerOnly }, ownerOnly ? of.owner : of.hr)).id;
  const monthlyRun = async (of: Own, month: string) => (await as(of, () => payroll.createRun(of.hr, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }))).id;

  type More = Partial<NewPayInputDto> & { user?: RequestUser; month?: string };
  /** Types something for a run. A number takes the place of the one that is there. */
  async function type(of: Own, runId: string, employeeId: string, kind: HrPayInputKind, value: string, { user = of.hr, month = DECEMBER, ...more }: More = {}) {
    const live = await prisma.hrPayInput.findFirst({ where: { employeeId, runId, kind, takenOutAt: null } });
    const replaces = live?.id ?? null;
    const content = OF_RUN.includes(kind) || isNumberKind(kind) ? { number: value, replaces } : kind === 'PAY_BEFORE' || kind === 'EARLIER_PAY' ? { amount: value, replaces } : { amount: value };
    return as(of, () => inputs.add(user, { employeeId, month, kind, runId, key: randomUUID(), reason: 'As told', ...content, ...more }));
  }
  const typeLeave = async (of: Own, runId: string, employeeId: string, days = '5', user = of.hr) => {
    await type(of, runId, employeeId, 'LEAVE_DAYS', days, { user });
    if (days === '0') return;
    await type(of, runId, employeeId, 'DAYS_WORKED', '77', { user });
    await type(of, runId, employeeId, 'PAY_BEFORE', '54000', { user });
  };
  const bonusFor = (of: Own, runId: string, employeeId: string, month: string) => type(of, runId, employeeId, 'EARNING', '5000', { componentId: of.bonus, month });

  const calculate = (of: Own, runId: string) => as(of, () => payroll.generate(of.owner, runId));
  const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
  const review = (of: Own, runId: string) => as(of, () => sendForReview(payroll, of.owner, runId));
  const approve = async (of: Own, runId: string) => {
    const { netTotal, reviewedAt } = await read(of, runId);
    return as(of, () => payroll.approve(of.owner, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
  };
  const finish = async (of: Own, runId: string) => { await calculate(of, runId); await review(of, runId); await approve(of, runId); };
  const sendBack = (of: Own, runId: string) => as(of, () => payroll.returnToDraft(of.owner, runId, { reason: 'Once more' }));
  const remove = (of: Own, runId: string, user = of.hr) => as(of, () => payroll.deleteRun(user, runId));
  /** "Asha 2026-12 9079.59" for each payslip. */
  const slipsOf = ({ payslips }: FullRun) => payslips.map(({ employee, month, net }) => `${employee.name} ${month} ${net}`).sort();
  const linesOf = ({ payslips }: FullRun) => payslips.flatMap(({ lines }) => lines.map(({ name, amount }) => `${name} ${amount}`));
  const listed = async (of: Own, user: RequestUser) => (await as(of, () => payroll.listRuns(user, { types: 'ALL' }))).map(({ id }) => id);
  const holders = (employeeId: string, month: string) => prisma.payslip.count({ where: { employeeId, holdsMonth: monthStart(month) } });

  /** Leave has begun here, and these people have days of earned leave. */
  async function withLeave(of: Own, days: Record<string, number>): Promise<string> {
    const { companyId, owner } = of;
    // Leave works only beside attendance.
    for (const feature of ['hr-attendance', 'hr-leave'] as const) await flags.setEnabled(companyId, feature, true);
    await prisma.hrCompanyRule.create({ data: { companyId, key: 'LEAVE_FROM', value: '2026-12-01', validFrom: parseDay('2026-01-01'), reason: 'Leave starts here', setById: owner.id } });
    const rules = { credit: 'NONE' as const, days: 0, afterMonths: 0, joining: 'ALL' as const, carryOver: null, halfDays: true, forWhom: [], onlyHr: false };
    const { id: typeId } = await prisma.hrLeaveType.create({ data: { companyId, kind: 'EARNED', name: 'Earned leave', shortName: 'Earned', versions: { create: { ...rules, companyId } } } });
    for (const [employeeId, number] of Object.entries(days)) {
      await prisma.hrLeaveLine.create({ data: { companyId, employeeId, typeId, kind: 'ADJUSTED', day: parseDay('2026-12-01'), days: number, reason: 'From the old book', enteredById: owner.id, enteredAt: new Date() } });
    }
    return typeId;
  }
  const leaveLeft = async (of: Own, employeeId: string) => (await as(of, () => balances.ofPerson(of.owner, employeeId))).balances.find(({ kind }) => kind === 'EARNED')!;

  const refusedWith = (work: Promise<unknown>) => work.then(() => { throw new Error('This was not refused'); }, (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: Record<string, unknown> };
    return { status: error.getStatus(), code, message, details };
  });
  /** Status with the code or the named field of a refusal, or 'done'. */
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  const both = (...works: (() => Promise<unknown>)[]) => Promise.all(works.map((work) => outcome(work())));

  describe('what the database keeps', () => {
    it('knows a kind of a last pay only with a run, and a hold once for each of them', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);
      const input = (data: Partial<Prisma.HrPayInputUncheckedCreateInput>) =>
        prisma.hrPayInput.create({ data: { companyId: own.companyId, employeeId: asha, month: monthStart(DECEMBER), kind: 'GRATUITY', key: randomUUID(), reason: 'As told', enteredById: own.hr.id, enteredAt: new Date(), ...data } });
      expect(await refusedBy(input({ amount: 100 }))).toBe('hr_pay_inputs_run_check');
      expect(await refusedBy(input({ kind: 'UNPAID_DAYS', number: 1, runId }))).toBe('hr_pay_inputs_run_check');
      expect(await refusedBy(input({ kind: 'LEAVE_DAYS', amount: 1, runId }))).toBe('hr_pay_inputs_value_check');
      expect(await refusedBy(input({ kind: 'PAY_BEFORE', amount: 0, runId }))).toBe('written');
      await input({ kind: 'HOLD' });
      await input({ kind: 'HOLD', runId });
      await expect(input({ kind: 'HOLD', runId })).rejects.toMatchObject({ code: 'P2002' });
      await expect(input({ kind: 'HOLD' })).rejects.toMatchObject({ code: 'P2002' });
    });

    it('running the migrations again changes nothing', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      const of = { where: { companyId: own.companyId } };
      const rows = async () => ({
        runs: await prisma.payrollRun.findMany(of), people: await prisma.hrRunPerson.findMany(of), inputs: await prisma.hrPayInput.findMany({ ...of, orderBy: { id: 'asc' } }),
        law: await prisma.hrLawValue.findMany({ where: { key: { in: ['LEAVE_DAY_PAY', 'LEAVER_PAY'] } }, orderBy: { key: 'asc' } }),
      });
      const before = await rows();
      expect([before.people.length, before.inputs.length, before.law.length]).toEqual([1, 3, 2]);
      const checks = await prisma.$queryRaw<{ name: string; rule: string }[]>`SELECT conname AS name, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conrelid = 'hr_pay_inputs'::regclass AND contype = 'c'`;
      for (const name of MIGRATIONS) {
        const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
        await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      }
      // A later migration can allow more kinds, and the tests after this one need its checks as they were.
      for (const { name, rule } of checks) await prisma.$executeRawUnsafe(`ALTER TABLE hr_pay_inputs DROP CONSTRAINT "${name}", ADD CONSTRAINT "${name}" ${rule}`);
      expect(await rows()).toEqual(before);
    });
  });

  describe('a last pay', () => {
    it('is made once for each key, pays the days and the leave, and is over in every list', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const key = randomUUID();
      const first = await make(own, { type: 'LEAVER', employeeIds: [asha], key });
      expect(first).toMatchObject({ periodYear: 2026, periodMonth: 12 });
      expect((await make(own, { type: 'LEAVER', employeeIds: [asha], key })).id).toBe(first.id);
      const bala = await leaver(own, 'Bala');
      expect(await outcome(make(own, { type: 'LEAVER', employeeIds: [bala], key }))).toBe('409 KEY_USED');
      expect(await refusedWith(make(own, { type: 'LEAVER', employeeIds: [asha] }))).toMatchObject({ code: 'DUPLICATE_RECORD', details: { id: first.id } });

      await calculate(own, first.id);
      expect(await read(own, first.id)).toMatchObject({ type: 'LEAVER', lastDay: LAST, payDue: '2026-12-13', people: [{ id: asha, name: 'Asha' }], payslips: [], notCalculated: [{ reason: 'LEAVE_DAY_UNKNOWN' }] });
      await typeLeave(own, first.id, asha);
      await finish(own, first.id);
      const run = await read(own, first.id);
      expect([slipsOf(run), linesOf(run)]).toEqual([['Asha 2026-12 9079.59'], ['Basic pay 6387.10', 'Unused leave 3506.49', 'PF 766.00', 'ESI 48.00']]);
      // Of the two who left only one is still to be paid.
      const people = await prisma.employee.findMany({ where: { companyId: own.companyId } });
      const open = await as(own, () => loadLastPays(prisma, own.companyId, people, parseDay('2026-12-14'), 'Asia/Kolkata'));
      expect(open?.map(({ name, due, payOpen }) => [name, formatDay(due), payOpen])).toEqual([['Bala', '2026-12-13', true]]);
      const { data } = await as(own, () => history.list(own.owner, { kind: 'run', take: 100 }));
      expect(data.filter(({ action }) => action === 'RUN_MADE')).toHaveLength(1);
    });

    it('is not made without a last working day, too early, or for somebody who left before the start', async () => {
      const own = await payCompany();
      const [asha, bala, chitra] = [await paid(own, 'Asha'), await paid(own, 'Bala'), await paid(own, 'Chitra', { exitDate: parseDay('2026-11-20'), status: 'EXITED' })];
      await leaves(own, bala, '2027-01-08');
      expect([await outcome(leaverRun(own, asha)), await outcome(leaverRun(own, bala)), await outcome(leaverRun(own, chitra))]).toEqual(['409 NO_LAST_DAY', '409 TOO_EARLY', '409 BEFORE_START']);
      expect(await outcome(make(own, { type: 'LEAVER', employeeIds: [asha, bala] }))).toBe('400 employeeIds');
      expect(await prisma.payrollRun.count({ where: { companyId: own.companyId } })).toBe(0);
    });

    it('can follow another one for a gratuity, which asks nothing about the leave', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const first = await leaverRun(own, asha);
      await typeLeave(own, first, asha);
      await finish(own, first);
      const second = await leaverRun(own, asha);
      await type(own, second, asha, 'GRATUITY', '50000');
      await finish(own, second);
      expect([slipsOf(await read(own, second)), await holders(asha, DECEMBER)]).toEqual([['Asha 2026-12 50000.00'], 1]);
      // The second one needs nothing of December.
      expect(await outcome(sendBack(own, first))).toBe('done');
    });

    it('takes what the monthly run of the same month has left over, and names what stays', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await leaves(own, asha, '2026-12-20');
      const { id: damage } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'DAMAGE', name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
      await as(own, () => inputs.add(own.hr, { employeeId: asha, month: DECEMBER, kind: 'DEDUCTION', componentId: damage, amount: '5000', key: randomUUID(), reason: 'Broken glass' }));
      const monthly = await monthlyRun(own, DECEMBER);
      await finish(own, monthly);
      // Half of 11,612.90 less PF 1,394 and ESI 88 is 4,324.45.
      expect(linesOf(await read(own, monthly))).toContain('Damage 4324.45');
      const last = await leaverRun(own, asha);
      await type(own, last, asha, 'LEAVE_DAYS', '0');
      const leftIn = async () => (await as(own, () => payroll.checkRun(own.owner, last))).lookAt.filter(({ code }) => code === 'LEFT_OWED').map(({ text }) => text);
      await calculate(own, last);
      expect([slipsOf(await read(own, last)), await leftIn()]).toEqual([[], ['₹675.55 of Damage of December 2026 is left. It is not taken from this pay: collect it, and record it on the page Advances.']]);
      await type(own, last, asha, 'ARREARS_BY_HAND', '5000');
      await calculate(own, last);
      expect(await leftIn()).toEqual([]);
      await finish(own, last);
      expect(linesOf(await read(own, last))).toEqual(['Arrears 5000.00', 'PF for December 2026 600.00', 'ESI for December 2026 37.00', 'Damage 675.55']);
    });

    it('needs nothing of the monthly run when it has a gratuity alone, so that one can still go back', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const monthly = await monthlyRun(own, DECEMBER);
      await finish(own, monthly);
      const last = await leaverRun(own, asha);
      await type(own, last, asha, 'LEAVE_DAYS', '0');
      await type(own, last, asha, 'GRATUITY', '50000');
      await finish(own, last);
      expect(await outcome(sendBack(own, monthly))).toBe('done');
    });

    it('holds the monthly run with arrears, also of a part that adds nothing to the wages for PF and ESI', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await leaves(own, asha, '2026-12-31');
      const { id: rent } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'RENT', name: 'House rent', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' } });
      const since = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.create({ data: { companyId: own.companyId, employeeId: asha, componentId: rent, amount: 4_000, payType: 'MONTHLY', typedOn: since, createdAt: since, effectiveFrom: since } });
      const monthly = await monthlyRun(own, DECEMBER);
      await finish(own, monthly);
      await as(own, () => payroll.addStructureLine(own.owner, asha, { componentId: rent, amount: 6_000, effectiveFrom: '2026-12-01', reason: 'As agreed' }));
      const last = await leaverRun(own, asha);
      await type(own, last, asha, 'LEAVE_DAYS', '0');
      await finish(own, last);
      expect(slipsOf(await read(own, last))).toEqual(['Asha 2026-12 2000.00']);
      expect(await outcome(sendBack(own, monthly))).toBe('409 LATER_RUN_USES_IT');
      await sendBack(own, last);
      expect(await outcome(sendBack(own, monthly))).toBe('done');
    });
  });

  describe('nothing is paid twice', () => {
    it('a leaver run and the monthly run, one after the other in both orders', async () => {
      const own = await payCompany();
      const [asha, bala] = [await leaver(own), await leaver(own, 'Bala')];
      const [one, monthly] = [await leaverRun(own, asha), await monthlyRun(own, DECEMBER)];
      await typeLeave(own, one, asha);
      await finish(own, one);
      await finish(own, monthly);
      expect(slipsOf(await read(own, monthly))).toEqual(['Bala 2026-12 5573.10']);
      // The monthly run was first here, so only the leave is left.
      const other = await leaverRun(own, bala);
      await typeLeave(own, other, bala);
      await finish(own, other);
      expect(slipsOf(await read(own, other))).toEqual(['Bala 2026-12 3506.49']);
      expect([await holders(asha, DECEMBER), await holders(bala, DECEMBER)]).toEqual([1, 1]);
    });

    // Not it.each, which the wrapper in system-access.ts does not know.
    for (const time of FIVE_TIMES) {
      it(`a leaver run and the monthly run at the same moment (${time})`, async () => {
        const own = await payCompany();
        const asha = await leaver(own);
        const [one, monthly] = [await leaverRun(own, asha), await monthlyRun(own, DECEMBER)];
        await typeLeave(own, one, asha);
        await calculate(own, one);
        await calculate(own, monthly);
        const outcomes = await both(() => review(own, one), () => review(own, monthly));
        expect(outcomes.filter((each) => each === 'done')).toHaveLength(1);
        expect(await holders(asha, DECEMBER)).toBe(1);
      });
    }

    it('a missed month is paid by an extra run once, also after that went back and was deleted', async () => {
      const own = await payCompany(NOVEMBER);
      const asha = await paid(own, 'Asha');
      const bala = await paid(own, 'Bala');
      const november = await monthlyRun(own, NOVEMBER);
      await as(own, () => inputs.add(own.hr, { employeeId: asha, month: NOVEMBER, kind: 'LEAVE_OUT', key: randomUUID(), reason: 'Not yet' }));
      await finish(own, november);
      expect(slipsOf(await read(own, november))).toEqual(['Bala 2026-11 15705.00']);
      const extra = await extraRun(own, NOVEMBER, [asha]);
      await finish(own, extra);
      expect(slipsOf(await read(own, extra))).toEqual(['Asha 2026-11 15705.00']);
      await sendBack(own, extra);
      expect(await holders(asha, NOVEMBER)).toBe(0);
      await remove(own, extra);
      const again = await extraRun(own, NOVEMBER, [asha, bala]);
      await finish(own, again);
      expect([slipsOf(await read(own, again)), await holders(asha, NOVEMBER), await holders(bala, NOVEMBER)]).toEqual([['Asha 2026-11 15705.00'], 1, 1]);
    });
  });

  describe('a bonus of an extra run', () => {
    it('is never in the monthly run, whatever becomes of the extra one, and both together take the PF and ESI of the month', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const [extra, monthly] = [await extraRun(own, DECEMBER, [asha]), await monthlyRun(own, DECEMBER)];
      await bonusFor(own, extra, asha, DECEMBER);
      const net = async () => { await calculate(own, monthly); return slipsOf(await read(own, monthly)); };
      expect(await net()).toEqual(['Asha 2026-12 15705.00']);
      await finish(own, extra);
      expect(slipsOf(await read(own, extra))).toEqual(['Asha 2026-12 4681.00']);
      expect(await net()).toEqual(['Asha 2026-12 16024.00']);
      await sendBack(own, extra);
      expect(await net()).toEqual(['Asha 2026-12 15705.00']);
      await remove(own, extra);
      expect([await net(), await prisma.hrPayInput.count({ where: { employeeId: asha } })]).toEqual([['Asha 2026-12 15705.00'], 0]);
    });

    it('is typed for the month of the run and for its people alone, and a monthly run is not deleted', async () => {
      const own = await payCompany();
      const [asha, bala] = [await paid(own, 'Asha'), await paid(own, 'Bala')];
      const [extra, monthly] = [await extraRun(own, DECEMBER, [asha]), await monthlyRun(own, DECEMBER)];
      expect(await outcome(bonusFor(own, extra, bala, DECEMBER))).toBe('409 NOT_IN_RUN');
      expect(await outcome(bonusFor(own, extra, asha, JANUARY))).toMatch(/^400/);
      expect(await outcome(type(own, extra, asha, 'GRATUITY', '100'))).toBe('400 kind');
      expect(await outcome(bonusFor(own, monthly, asha, DECEMBER))).toBe('400 runId');
      expect(await outcome(remove(own, monthly))).toBe('409 MONTHLY_STAYS');
      await bonusFor(own, extra, asha, DECEMBER);
      const { run, people } = await as(own, () => inputs.list(own.hr, DECEMBER, false, extra));
      expect(people.map(({ employee }) => employee.name)).toEqual(['Asha']);
      expect(run).toMatchObject({ months: [], people: [{ employeeId: asha, leave: null, inputs: [{ kind: 'EARNING', amount: '5000.00', runId: extra }] }] });
      await calculate(own, extra);
      await review(own, extra);
      expect([await outcome(bonusFor(own, extra, asha, DECEMBER)), await outcome(remove(own, extra))]).toEqual(['409 RUN_NOT_DRAFT', '409 RUN_NOT_DRAFT']);
    });
  });

  describe('another last working day', () => {
    it('takes a draft with it, waits for one that is further, and leaves a paid one as it is', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const draft = await leaverRun(own, asha);
      await typeLeave(own, draft, asha);
      await leaves(own, asha, '2026-12-10');
      expect([await prisma.payrollRun.count({ where: { id: draft } }), await prisma.hrPayInput.count({ where: { runId: draft } })]).toEqual([0, 0]);

      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      await calculate(own, runId);
      await review(own, runId);
      expect(await outcome(leaves(own, asha, '2026-12-12'))).toBe('409 RUN_NOT_DRAFT');
      await approve(own, runId);
      expect(await outcome(stays(own, asha))).toBe('409 RUN_NOT_DRAFT');
      await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'PAID', paidAt: new Date() } });

      at('2027-02-01');
      await stays(own, asha);
      expect(await holders(asha, DECEMBER)).toBe(1);
      // Nobody has said on how many days of January there was work.
      const january = await monthlyRun(own, JANUARY);
      await calculate(own, january);
      expect((await read(own, january)).notCalculated).toMatchObject([{ reason: 'SAY_DAYS' }]);
      await as(own, () => inputs.add(own.hr, { employeeId: asha, month: JANUARY, kind: 'UNPAID_DAYS', number: '31', replaces: null, key: randomUUID(), reason: 'Was away' }));
      await calculate(own, january);
      expect(slipsOf(await read(own, january))).toEqual(['Asha 2027-01 0.00']);
    });

    it('is free also after a bank file was made and the run went back, and the file stays', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const old = await leaverRun(own, asha);
      await typeLeave(own, old, asha);
      await finish(own, old);
      const { id: fileId } = await prisma.hrPaymentFile.create({ data: { companyId: own.companyId, runId: old, ownerOnly: false, no: 1, layout: 'GENERAL 1', format: 'xlsx', employeeIds: [asha], total: 9_079.59, sha256: 'a'.repeat(64), madeById: own.hr.id, madeAt: new Date() } });
      await sendBack(own, old);
      await leaves(own, asha, '2026-12-10');
      // Nobody is in it any more, and it is in nobody's list.
      expect([await prisma.hrPaymentFile.count({ where: { id: fileId } }), await prisma.payrollRun.count({ where: { id: old } }), await prisma.hrRunPerson.count({ where: { runId: old } }), await prisma.hrPayInput.count({ where: { runId: old } })]).toEqual([1, 1, 0, 0]);
      expect([await listed(own, own.owner), await listed(own, own.hr), await outcome(read(own, old)), await outcome(remove(own, old))]).toEqual([[], [], '404', '404']);
      const next = await leaverRun(own, asha);
      expect(await read(own, next)).toMatchObject({ lastDay: '2026-12-10' });
      // Taken back with a file of its own, and hidden.
      await prisma.hrPaymentFile.create({ data: { companyId: own.companyId, runId: next, ownerOnly: false, no: 1, layout: 'GENERAL 1', format: 'xlsx', employeeIds: [asha], total: 1, sha256: 'b'.repeat(64), madeById: own.hr.id, madeAt: new Date() } });
      await as(own, () => hiddenPay.set(own.owner, asha, { hidden: true }));
      await stays(own, asha);
      expect(await listed(own, own.owner)).toEqual([]);
    });

    it('stops the payment of a run that was made for the old one', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      await finish(own, runId);
      await prisma.employee.update({ where: { id: asha }, data: { exitDate: parseDay('2026-12-20') } });
      const { id, amount } = await prisma.hrPayment.findFirstOrThrow({ where: { runId } });
      const sent = { expectedTotal: amount.toFixed(2), notPaidBy: [] };
      expect(await outcome(as(own, () => payments.record(own.hr, runId, { ...sent, ids: [id], how: 'CASH', date: '2026-12-14', reference: null, fileId: null })))).toBe('409 LAST_DAY_CHANGED');
      expect(await outcome(as(own, () => payments.makeFile(own.hr, runId, { ...sent, format: 'xlsx', no: 1, payments: [{ id, bankAccountId: randomUUID() }] })))).toBe('409 LAST_DAY_CHANGED');
      expect(await outcome(sendBack(own, runId))).toBe('done');
    });

    it('does not stop a payment that came back, because that run stays and its pay is still owed', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      await finish(own, runId);
      const pay = async () => {
        const { id, amount } = await prisma.hrPayment.findFirstOrThrow({ where: { runId, state: 'OPEN' } });
        return as(own, () => payments.record(own.hr, runId, { ids: [id], expectedTotal: amount.toFixed(2), notPaidBy: [], how: 'CASH', date: '2026-12-14', reference: null, fileId: null }));
      };
      await pay();
      await leaves(own, asha, '2026-12-12');
      const { id: paidOne } = await prisma.hrPayment.findFirstOrThrow({ where: { runId, state: 'PAID' } });
      await as(own, () => payments.undo(own.hr, paidOne, { as: 'CAME_BACK', date: '2026-12-14', reason: 'The account is closed' }));
      expect(await outcome(pay())).toBe('done');
    });

    it('stops the approval of a run that was made for the old one', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      await calculate(own, runId);
      await review(own, runId);
      // As after a payment that was recorded by mistake, while which the day could change.
      await prisma.employee.update({ where: { id: asha }, data: { exitDate: parseDay('2026-12-20') } });
      expect(await outcome(approve(own, runId))).toBe('409 LAST_DAY_CHANGED');
      await sendBack(own, runId);
      await calculate(own, runId);
      expect((await read(own, runId)).notCalculated).toMatchObject([{ reason: 'LAST_DAY_CHANGED' }]);
    });

    for (const time of FIVE_TIMES) {
      it(`and the review of the run at the same moment: one of them (${time})`, async () => {
        const own = await payCompany();
        const asha = await leaver(own);
        const runId = await leaverRun(own, asha);
        await typeLeave(own, runId, asha);
        await calculate(own, runId);
        const outcomes = await both(() => review(own, runId), () => leaves(own, asha, '2026-12-10'));
        expect(outcomes.filter((each) => each === 'done')).toHaveLength(1);
        const { exitDate } = await prisma.employee.findUniqueOrThrow({ where: { id: asha } });
        const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
        expect([formatDay(exitDate!), run?.status]).toEqual(outcomes[0] === 'done' ? [LAST, 'REVIEW'] : ['2026-12-10', undefined]);
      });
    }
  });

  describe('the unused leave', () => {
    it('goes off the balance with the approval, comes back with the run, and goes again', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      await withLeave(own, { [asha]: 5 });
      const runId = await leaverRun(own, asha);
      expect((await as(own, () => inputs.list(own.hr, DECEMBER, false, runId))).run!.people[0].leave).toEqual({ isAsked: true, left: '5', months: { from: '2026-09', to: '2026-11' }, before: { from: '2026-09', to: '2026-11' } });
      expect(await outcome(type(own, runId, asha, 'LEAVE_DAYS', '5.5'))).toBe('400 number');
      await typeLeave(own, runId, asha);
      await finish(own, runId);
      expect(await leaveLeft(own, asha)).toMatchObject({ left: 0, takenThisYear: 5 });
      await sendBack(own, runId);
      expect(await leaveLeft(own, asha)).toMatchObject({ left: 5, takenThisYear: 0 });
      await finish(own, runId);
      const lines = await prisma.hrLeaveLine.findMany({ where: { employeeId: asha, kind: 'PAID_OUT' }, orderBy: { enteredAt: 'asc' } });
      expect([(await leaveLeft(own, asha)).left, lines.map(({ key, days }) => [key, Number(days)])]).toEqual([0, [[`PAID_OUT:${runId}:1`, -5], [`PAID_OUT_BACK:${runId}:1`, 5], [`PAID_OUT:${runId}:2`, -5]]]);
    });

    it('can be put right by a second run as long as days are left, which goes by what the payslip pays', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      await withLeave(own, { [asha]: 5 });
      const first = await leaverRun(own, asha);
      await typeLeave(own, first, asha, '2');
      await finish(own, first);
      const second = await leaverRun(own, asha);
      const leaveOf = async () => (await as(own, () => inputs.list(own.hr, DECEMBER, false, second))).run!.people[0].leave;
      expect(await leaveOf()).toMatchObject({ isAsked: false, left: '3' });
      expect(await outcome(type(own, second, asha, 'LEAVE_DAYS', '4'))).toBe('400 number');
      await typeLeave(own, second, asha, '3');
      await finish(own, second);
      expect((await leaveLeft(own, asha)).left).toBe(0);
      const third = await leaverRun(own, asha);
      expect((await as(own, () => inputs.list(own.hr, DECEMBER, false, third))).run!.people[0]).toMatchObject({ leave: null, takes: expect.not.arrayContaining(['LEAVE_DAYS']) });
    });

    it('has no line where leave is not in use', async () => {
      const own = await payCompany();
      const asha = await leaver(own);
      const runId = await leaverRun(own, asha);
      await typeLeave(own, runId, asha);
      await finish(own, runId);
      await sendBack(own, runId);
      expect(await prisma.hrLeaveLine.count({ where: { employeeId: asha } })).toBe(0);
    });

    for (const time of FIVE_TIMES) {
      it(`never falls below nothing when days are taken away at the moment of the approval (${time})`, async () => {
        const own = await payCompany();
        const asha = await leaver(own);
        const typeId = await withLeave(own, { [asha]: 5 });
        const runId = await leaverRun(own, asha);
        await typeLeave(own, runId, asha);
        await calculate(own, runId);
        await review(own, runId);
        const less = () => as(own, () => balances.addDays(own.owner, asha, { key: randomUUID(), typeId, days: -3, day: LAST, reason: 'Counted again' }));
        const outcomes = await both(() => approve(own, runId), less);
        expect(outcomes.filter((each) => each === 'done')).toHaveLength(1);
        if (outcomes[1] === 'done') expect(outcomes[0]).toBe('409 LEAVE_CHANGED');
        expect((await leaveLeft(own, asha)).left).toBe(outcomes[0] === 'done' ? 0 : 2);
      });
    }
  });

  describe('who', () => {
    it('is nobody for themselves, and nobody but the Owner for hidden pay', async () => {
      const own = await payCompany();
      const meena = await leaver(own, 'Meena', { userId: own.hr.id });
      expect(await outcome(leaverRun(own, meena))).toBe('403 OWN_RECORD');
      const asha = await leaver(own);
      await as(own, () => hiddenPay.set(own.owner, asha, { hidden: true }));
      expect(await outcome(leaverRun(own, asha))).toBe('403 PAY_HIDDEN');
      const runId = await leaverRun(own, asha, own.owner);
      expect(await read(own, runId)).toMatchObject({ ownerOnly: true });
      expect([await listed(own, own.owner), await listed(own, own.hr), await listed(own, own.accountant)]).toEqual([[runId], [], []]);
      expect(await outcome(read(own, runId, own.hr))).toBe('404');
      await typeLeave(own, runId, asha, '5', own.owner);
      await calculate(own, runId);
      await review(own, runId);
      // Whoever may not know of the run is told nothing of it.
      const { code, message } = await refusedWith(leaves(own, asha, '2026-12-10', own.hr));
      expect([code, message]).toEqual(['RUN_NOT_DRAFT', 'The last working day cannot change at the moment. Ask the Owner.']);
    });

    it('is nobody but the Owner once everybody in a finished run is hidden, also in the audit log', async () => {
      const own = await payCompany();
      const [asha, bala] = [await leaver(own), await paid(own, 'Bala')];
      const [last, together] = [await leaverRun(own, asha), await extraRun(own, DECEMBER, [asha, bala])];
      await typeLeave(own, last, asha, '0');
      await finish(own, last);
      await bonusFor(own, together, asha, DECEMBER);
      await finish(own, together);
      await as(own, () => hiddenPay.set(own.owner, asha, { hidden: true }));
      const aboutLast = () => prisma.auditLog.count({ where: { companyId: own.companyId, entityId: last } });
      const before = await aboutLast();
      for (const user of [own.hr, own.accountant]) {
        expect(await outcome(read(own, last, user))).toBe('404');
        // Bala is in the other one, although nothing is paid to him by it.
        expect(await listed(own, user)).toEqual([together]);
        expect((await read(own, together, user)).people).toEqual([{ id: bala, name: 'Bala' }]);
        expect((await as(own, () => history.list(user, { kind: 'run', take: 100 }))).data.some(({ runId }) => runId === last)).toBe(false);
      }
      expect((await listed(own, own.owner)).sort()).toEqual([last, together].sort());
      await sendBack(own, together);
      await sendBack(own, last);
      expect(await outcome(read(own, last, own.hr))).toBe('404');
      await remove(own, last, own.owner);
      // The total of the run was the pay of one person.
      for (const user of [own.hr, own.accountant]) {
        const lines = (await as(own, () => history.list(user, { take: 100 }))).data;
        expect(lines.filter(({ runId }) => runId === last)).toEqual([]);
        expect(JSON.stringify(lines)).not.toMatch(/5573\.10/);
      }
      expect([await aboutLast(), await prisma.payrollRun.count({ where: { id: last } })]).toEqual([before, 0]);
    });

    it('is taken out of the drafts of HR when the pay is hidden, and a run without anybody goes', async () => {
      const own = await payCompany();
      const [asha, bala] = [await leaver(own), await paid(own, 'Bala')];
      const [last, together, alone] = [await leaverRun(own, asha), await extraRun(own, DECEMBER, [asha, bala]), await extraRun(own, DECEMBER, [asha])];
      for (const [runId, id] of [[together, asha], [together, bala], [alone, asha]] as const) await bonusFor(own, runId, id, DECEMBER);
      await calculate(own, together);
      await as(own, () => hiddenPay.set(own.owner, asha, { hidden: true }));
      expect((await prisma.payrollRun.findMany({ where: { id: { in: [last, together, alone] } }, select: { id: true } })).map(({ id }) => id)).toEqual([together]);
      expect(await read(own, together, own.hr)).toMatchObject({ people: [{ id: bala }], payslips: [{ employeeId: bala }] });
      expect(await prisma.hrPayInput.count({ where: { employeeId: asha } })).toBe(0);
      expect(await outcome(extraRun(own, DECEMBER, [bala], true))).toBe('409 MIXED_PAY');
    });
  });

  it('what the Owner typed for a month of the Owner\'s is in no list of inputs of HR, also not by the run', async () => {
    const own = await payCompany(NOVEMBER);
    const asha = await paid(own, 'Asha');
    await as(own, () => hiddenPay.set(own.owner, asha, { hidden: true }));
    await as(own, () => inputs.add(own.owner, { employeeId: asha, month: NOVEMBER, kind: 'EARNING', componentId: own.bonus, amount: '20000', key: randomUUID(), reason: 'Between us' }));
    const { id: november } = await as(own, () => payroll.createRun(own.owner, { periodYear: 2026, periodMonth: 11, ownerOnly: true }));
    await finish(own, november);
    await as(own, () => hiddenPay.set(own.owner, asha, { hidden: false }));
    const extra = await extraRun(own, DECEMBER, [asha]);
    for (const user of [own.hr, own.accountant]) {
      expect(await outcome(as(own, () => inputs.list(user, NOVEMBER, false, extra)))).toBe('400 month');
      expect((await as(own, () => inputs.list(user, DECEMBER, false, extra))).people.map(({ employee }) => employee.name)).toEqual(['Asha']);
    }
  });

  it('the start of the new payroll taken back deletes the drafts of both kinds', async () => {
    const own = await payCompany();
    const asha = await leaver(own);
    await typeLeave(own, await leaverRun(own, asha), asha);
    await bonusFor(own, await extraRun(own, DECEMBER, [asha]), asha, DECEMBER);
    const { version } = await as(own, () => setup.get(own.owner));
    await as(own, () => setup.takeBackStart(own.owner, false, version));
    expect([await prisma.payrollRun.count({ where: { companyId: own.companyId } }), await prisma.hrPayInput.count({ where: { companyId: own.companyId } })]).toEqual([0, 0]);
  });

  it('200 people in an extra run are calculated in time, with as many queries as 3', async () => {
    const own = await payCompany();
    const { companyId, owner, basic, bonus } = own;
    const day = parseDay('2026-01-01');
    const crowd = async (count: number) => {
      const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
      await prisma.employee.createMany({ data: staff });
      await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
      const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart('2026-10'), enteredById: owner.id, enteredAt: day }));
      await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
      await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
      const ids = staff.map(({ id }) => id);
      await freeFromTax(prisma, companyId, ...ids);
      const runId = await extraRun(own, DECEMBER, ids);
      await prisma.hrPayInput.createMany({ data: ids.map((employeeId) => ({ companyId, employeeId, month: monthStart(DECEMBER), runId, kind: 'EARNING' as const, componentId: bonus, amount: 5_000, key: randomUUID(), reason: 'Festival', enteredById: owner.id, enteredAt: day })) });
      return runId;
    };
    const measure = async (runId: string) => {
      const [counts, seconds]: number[][] = [[], []];
      for (const work of [() => calculate(own, runId), () => read(own, runId)]) {
        const start = performance.now();
        counts.push(await queries.of(work));
        seconds.push((performance.now() - start) / 1000);
      }
      return { counts, seconds };
    };
    const [few, many] = [await crowd(3), await crowd(200)];
    // The time zone of the company is kept for a while, so whoever reads first asks once more. The second time each run has payslips.
    await measure(few);
    await measure(many);
    const [small, large] = [await measure(few), await measure(many)];
    expect(large.counts).toEqual(small.counts);
    expect(large.seconds[0]).toBeLessThan(5);
    expect(large.seconds[1]).toBeLessThan(2);
    expect((await read(own, many)).payslips).toHaveLength(200);
  });
});
