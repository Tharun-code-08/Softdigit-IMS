import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import type { TrialDto, WorkOutTrialDto } from '../src/modules/payroll/trial/trial.dto';
import { TrialService } from '../src/modules/payroll/trial/trial.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { payReady, startedFrom } from './helpers/pay-ready';

/** A month before the start worked out in the new way, on a real database (no Redis, no HTTP), beside the run of before. */
(process.env.DATABASE_URL ? describe : describe.skip)('A month on trial (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let trial: TrialService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  const [OCTOBER, NOVEMBER, DECEMBER] = ['2026-10', '2026-11', '2026-12'];
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; manager: RequestUser; basic: string; pf: string };

  /** Noon in India on a day. Only the clock: the database driver needs its timers. */
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    payroll = new PayrollService(prisma, new AuditService(prisma), new HrOffice(flags), new PayrollBooks(payrollPortStub()));
    trial = new TrialService(prisma);
  });
  beforeEach(() => { at('2026-12-28'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `pt-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:private', 'payroll:read', 'payroll:manage'], ...marks };
  }
  /** Registered for PF and ESI since October 2026, and not started. */
  async function payCompany(place?: 'TOWN'): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PT${tag}${++seq}`, companyName: `Trial ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr, manager] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true }), await login(companyId, 'Mani', RoleName.SALES)];
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PT-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pt-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic, pf } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place });
    return { companyId, shopId, owner, hr, manager, basic: basic.id, pf: pf.id };
  }
  const payLine = ({ companyId }: Own, employeeId: string, componentId: string, amount: number, payType: 'MONTHLY' | 'HOURLY' = 'MONTHLY') =>
    prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId, amount, payType, typedOn: parseDay('2026-01-01'), createdAt: parseDay('2026-01-01'), effectiveFrom: parseDay('2026-01-01') } });
  async function hire({ companyId, shopId }: Own, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}): Promise<string> {
    return (await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } })).id;
  }
  /** Asha, with 18,000 and a PF of 1,800 that somebody typed. */
  async function asha(own: Own): Promise<string> {
    const id = await hire(own, 'Asha');
    await payLine(own, id, own.basic, 18_000);
    await payLine(own, id, own.pf, 1_800);
    return id;
  }
  /** A run of the payroll of before, with its payslips. */
  async function runOf(own: Own, month: string) {
    const { id } = await as(own, () => payroll.createRun(own.owner, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }));
    await as(own, () => payroll.generate(own.owner, id));
  }
  const workOut = (own: Own, month: string, numbers: WorkOutTrialDto['numbers'] = [], user = own.hr) => as(own, () => trial.workOut(user, { month, numbers }));
  const only = ({ people }: TrialDto) => { expect(people).toHaveLength(1); return people[0]; };
  const textsOf = ({ said }: TrialDto['people'][number]) => said.map(({ text }) => text);
  const linesOf = ({ now }: TrialDto['people'][number]) => now?.lines.map(({ name, amount }) => `${name} ${amount}`);
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field, message];
  });

  const IN_PF = 'Not decided yet. Worked out in PF and in the pension scheme, as proposed.';
  const IN_ESI = 'Not decided yet. Worked out in ESI, as proposed.';

  it('stands beside the run of before, person by person, with the cause of the difference', async () => {
    const own = await payCompany();
    await asha(own);
    for (const month of [OCTOBER, NOVEMBER]) await runOf(own, month);
    const before = { gross: '18000.00', deductions: '1800.00', net: '16200.00' };

    const november = await workOut(own, NOVEMBER);
    const now = { gross: '18000.00', deductions: '2295.00', net: '15705.00' };
    expect(november).toMatchObject({
      month: NOVEMBER, notes: [], hasRun: true, totals: { now, before },
      // 12% of 18,000 is 2,160, of which 1,499 go to the pension, and 3.25% are 585. The admin charge is the least one.
      employer: { pf: '661.00', pension: '1499.00', insurance: '90.00', esi: '585.00', welfareFund: '0.00', missedPf: '0.00', pfAdmin: '500.00', total: '3335.00' },
    });
    const person = only(november);
    expect(person).toMatchObject({
      employee: { name: 'Asha' }, employedDays: 30, now, before, difference: '-495.00',
      causes: ['PF ₹2,160, not in the run of before', 'PF ₹1,800, only in the run of before', 'ESI ₹135, not in the run of before'],
    });
    expect([textsOf(person), linesOf(person)]).toEqual([[IN_PF, IN_ESI], ['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00']]);

    // The ESI limit of October is not known, so nothing is proposed.
    const october = only(await workOut(own, OCTOBER));
    expect([october.now?.net, october.difference, textsOf(october)]).toEqual(['15840.00', '-360.00', [IN_PF, 'Not decided yet. Worked out without ESI.']]);
    // Without a run nothing stands beside.
    const december = await workOut(own, DECEMBER);
    expect(december).toMatchObject({ hasRun: false, totals: { now, before: null }, people: [{ before: null, difference: null, causes: [], now }] });
  });

  it('in December takes the welfare fund, once five people work here', async () => {
    const own = await payCompany();
    await asha(own);
    for (const name of ['Bala', 'Chitra', 'Devi', 'Esha']) await hire(own, name);
    await runOf(own, DECEMBER);
    const { employer, people: [first] } = await workOut(own, DECEMBER);
    // 18,000 less 2,160, 135 and 20.
    expect(first).toMatchObject({
      employee: { name: 'Asha' }, now: { net: '15685.00' }, before: { net: '16200.00' }, difference: '-515.00',
      causes: ['PF ₹2,160, not in the run of before', 'PF ₹1,800, only in the run of before', 'ESI ₹135, not in the run of before', 'Welfare fund ₹20, not in the run of before'],
    });
    // For Asha alone: the others have no pay yet, and so no result.
    expect(employer).toMatchObject({ welfareFund: '40.00', total: '3375.00' });
  });

  it('in January takes professional tax with the opening totals for that month, and says when nobody can know it', async () => {
    const JANUARY = '2027-01';
    const NOT_KNOWN = 'Nobody has chosen the professional tax for October 2026 to March 2027 yet. Worked out without professional tax.';
    for (const [place, said] of [['TOWN', []], [undefined, ['Not decided yet. Worked out with ₹1,250 of professional tax, as proposed.']]] as const) {
      const own = await payCompany(place);
      const employeeId = await asha(own);
      const without = only(await workOut(own, JANUARY));
      expect([without.now?.net, textsOf(without)]).toEqual(['15705.00', expect.arrayContaining([NOT_KNOWN])]);
      const totals = { firstMonth: parseDay('2027-01-01'), pay: 162_000, payWithoutBonus: 162_000, incomeTax: 0, lastYearPay: 216_000, version: 1, changedById: own.owner.id, changedAt: new Date() };
      await prisma.hrOpeningTotals.create({ data: { ...totals, companyId: own.companyId, employeeId } });
      const known = only(await workOut(own, JANUARY));
      expect([known.now?.net, textsOf(known)]).toEqual(['14455.00', [IN_PF, IN_ESI, ...said]]);
      expect(textsOf(only(await workOut(own, JANUARY, [], own.manager)))).toEqual(['Something about Asha is not decided yet. The Owner and HR see what it is.']);
    }
  });

  it('goes on where a run would stop, and says how', async () => {
    const own = await payCompany();
    const { companyId } = own;
    const special = await prisma.salaryComponent.create({ data: { companyId, code: 'SPECIAL', name: 'Special pay' } });
    const loan = await prisma.salaryComponent.create({ data: { companyId, code: 'LOAN', name: 'Loan', type: 'DEDUCTION' } });
    const id = await hire(own, 'Asha');
    await payLine(own, id, own.basic, 12_000);
    await payLine(own, id, special.id, 3_000);
    await payLine(own, id, loan.id, 500);
    await hire(own, 'Bala');
    const [first, second] = (await workOut(own, NOVEMBER)).people;
    // 12% and 0.75% of 15,000, the second one up to the next rupee.
    expect(linesOf(first)?.sort()).toEqual(['Basic pay 12000.00', 'ESI 113.00', 'PF 1800.00', 'Special pay 3000.00']);
    expect(textsOf(first).sort()).toEqual(['Loan has no kind yet, so it is left out here.', IN_ESI, IN_PF, 'Special pay has no kind yet. Here it counts in full for PF and ESI.'].sort());
    expect(second).toMatchObject({ now: null, difference: null, said: expect.arrayContaining([expect.objectContaining({ code: 'NO_PAY_LINES', text: 'No pay is set for November 2026.' })]) });

    await prisma.hrPayroll.update({ where: { companyId }, data: { pfRegistered: null, pfSince: null, pfCode: null, esiRegistered: null, esiSince: null, esiCode: null } });
    const open = await workOut(own, NOVEMBER);
    expect(open).toMatchObject({ notes: ['Worked out without PF and ESI.'], employer: { pfAdmin: '0.00', total: '0.00' } });
    expect(linesOf(open.people[0])?.sort()).toEqual(['Basic pay 12000.00', 'Special pay 3000.00']);
  });

  it('counts with the numbers of the request, and one that does not fit is not used', async () => {
    const own = await payCompany();
    const [first, devi] = [await asha(own), await hire(own, 'Devi', { payType: 'HOURLY' })];
    await payLine(own, devi, own.basic, 100, 'HOURLY');
    const link = `/hr/payroll/trial?month=${NOVEMBER}`;
    const open = (await workOut(own, NOVEMBER)).people[1];
    expect(open).toMatchObject({ now: null, takes: ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'], said: expect.arrayContaining([{ code: 'HOURS_MISSING', text: 'Paid per hour, and no hours are typed. Type 0 when there were none.', link }]) });

    const typed = await workOut(own, NOVEMBER, [{ employeeId: devi, kind: 'HOURS', number: '176' }, { employeeId: first, kind: 'UNPAID_DAYS', number: '40' }]);
    // 176 hours at 100, less 12% and 0.75% of 17,600.
    expect(typed.people[1].now).toMatchObject({ gross: '17600.00', deductions: '2244.00', net: '15356.00' });
    expect(typed.people[0]).toMatchObject({
      now: { net: '15705.00' },
      said: expect.arrayContaining([{ code: 'INPUT_DOES_NOT_FIT', text: 'Type 0.5 to 30 days, whole or half. Asha works here on 30 days of November 2026. What you typed is not used here.', link }]),
    });
    const again = [400, 'numbers', 'Load the page again.'];
    expect(await refusal(workOut(own, NOVEMBER, [{ employeeId: randomUUID(), kind: 'HOURS', number: '1' }]))).toEqual(again);
    const hours = { employeeId: devi, kind: 'HOURS', number: '1' } as const;
    expect(await refusal(workOut(own, NOVEMBER, [hours, { ...hours, number: '2' }]))).toEqual(again);
  });

  it('has hidden pay only for the Owner, and tells others nothing of it', async () => {
    const own = await payCompany();
    await asha(own);
    const boss = await hire(own, 'Boss');
    await payLine(own, boss, own.basic, 90_000);
    await runOf(own, NOVEMBER);
    await prisma.employee.update({ where: { id: boss }, data: { payHiddenAt: new Date() } });
    for (const user of [own.hr, own.manager]) {
      const answer = await workOut(own, NOVEMBER, [], user);
      expect(answer).toMatchObject({ people: [{ employee: { name: 'Asha' } }], totals: { now: { net: '15705.00' }, before: { net: '16200.00' } }, employer: { total: '3335.00' } });
      expect(JSON.stringify(answer)).not.toMatch(/Boss|90000\.00/);
      // As for somebody who is not there.
      expect(await refusal(workOut(own, NOVEMBER, [{ employeeId: boss, kind: 'UNPAID_DAYS', number: '1' }], user))).toEqual([400, 'numbers', 'Load the page again.']);
    }
    expect(await workOut(own, NOVEMBER, [], own.owner)).toMatchObject({ people: [{}, { employee: { name: 'Boss' }, before: { net: '90000.00' } }], totals: { before: { net: '106200.00' } } });
  });

  it('tells others than the Owner and HR only that something is open', async () => {
    const own = await payCompany();
    await asha(own);
    expect(textsOf(only(await workOut(own, NOVEMBER, [], own.manager)))).toEqual(['Something about Asha is not decided yet. The Owner and HR see what it is.']);
  });

  it('is of a month before the first one of the new payroll', async () => {
    const own = await payCompany();
    await asha(own);
    expect(await refusal(workOut(own, '2026-09'))).toEqual([400, 'month', 'Choose a month from October 2026 to December 2027.']);
    expect(await refusal(workOut(own, '2027-01'))).toBe('done');
    await startedFrom(prisma, own.companyId, '2027-01');
    expect(await refusal(workOut(own, '2027-01'))).toEqual([409, 'NOT_A_TRIAL', 'From January 2027 on the run itself is a draft to look at.']);
    expect(await refusal(workOut(own, DECEMBER))).toBe('done');
  });

  it('writes nothing anywhere', async () => {
    const own = await payCompany();
    const id = await asha(own);
    await runOf(own, NOVEMBER);
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT c.table_name::text AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
      WHERE c.table_schema = 'public' AND c.column_name = 'company_id' AND t.table_type = 'BASE TABLE' ORDER BY 1`;
    expect(tables.map(({ name }) => name)).toEqual(expect.arrayContaining(['hr_history', 'audit_logs', 'payslips', 'hr_pay_inputs']));
    const rows = async () => {
      const counts: Record<string, number> = {};
      for (const { name } of tables) {
        const [{ count }] = await prisma.$queryRawUnsafe<{ count: number }[]>(`SELECT count(*)::int AS count FROM "${name}" WHERE company_id::text = $1`, own.companyId);
        counts[name] = count;
      }
      return counts;
    };
    const before = await rows();
    await workOut(own, NOVEMBER, [{ employeeId: id, kind: 'UNPAID_DAYS', number: '2' }]);
    expect(await rows()).toEqual(before);
  });

  it('200 people take as many queries as 3, and a few seconds', async () => {
    const own = await payCompany();
    const { companyId, shopId, basic } = own;
    const crowd = async (count: number) => {
      const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, shopId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
      await prisma.employee.createMany({ data: staff });
      const day = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
    };
    await crowd(3);
    const few = await queries.of(() => workOut(own, NOVEMBER));
    await crowd(197);
    const start = performance.now();
    const many = await queries.of(async () => expect((await workOut(own, NOVEMBER)).totals.now.net).toBe('3141000.00'));
    expect(many).toBe(few);
    expect((performance.now() - start) / 1000).toBeLessThan(5);
  });
});
