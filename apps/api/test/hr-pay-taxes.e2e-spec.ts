import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, type Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724060000_hr_tax_kinds', '20270724061000_hr_taxes', '20270724062000_hr_part_tax_marks', '20270724063000_hr_payslip_line_tax_marks', '20270724064000_hr_payslip_taxes'];

/** Professional tax and the welfare fund on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('professional tax and the welfare fund (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

  describe('what the database keeps', () => {
    type Choice = Partial<Prisma.HrPtChoiceUncheckedCreateInput>;
    type Line = Partial<Prisma.PayslipLineUncheckedCreateInput>;
    type Part = Partial<Prisma.SalaryComponentUncheckedCreateInput>;

    /** With one person and a payslip of January 2027, and what makes a row of each table. */
    async function company() {
      const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
      const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `TX${tag}${++seq}`, companyName: `Taxes ${tag} ${seq}` } });
      companies.push(companyId);
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
      const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL' } });
      const { id: payslipId } = await prisma.payslip.create({ data: { runId, companyId, employeeId, forYear: 2027, forMonth: 1 } });
      const chosen = { companyId, employeeId, halfYear: parseDay('2026-10-01'), enteredById: randomUUID(), enteredAt: new Date() };
      return {
        companyId, employeeId, payslipId,
        choice: async (more: Choice) => {
          await prisma.hrPtChoice.deleteMany({ where: { employeeId } });
          return prisma.hrPtChoice.create({ data: { ...chosen, ...more } });
        },
        line: (more: Line) => prisma.payslipLine.create({ data: { payslipId, name: 'Line', type: 'EARNING', amount: 100, ...more } }),
        part: (more: Part) => prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Part', ...more } }),
        statutory: async (more: Partial<Prisma.PayslipStatutoryUncheckedCreateInput>) => {
          await prisma.payslipStatutory.deleteMany({ where: { payslipId } });
          return prisma.payslipStatutory.create({ data: { payslipId, companyId, month: parseDay('2027-01-01'), wages: 18_000, law: {}, ...more } });
        },
      };
    }

    it('a choice is for a half-year, and says an amount, a later month or both', async () => {
      const { choice } = await company();
      const february = parseDay('2027-02-01');
      const bad: [string, string, Choice][] = [
        ['from January on', 'half_year', { amount: 0, halfYear: parseDay('2027-01-01') }], ['from the 2nd on', 'half_year', { amount: 0, halfYear: parseDay('2026-10-02') }],
        ['less than nothing', 'amount', { amount: -1 }], ['proposed less than nothing', 'amount', { amount: 0, proposed: -1 }], ['proposed without an amount', 'proposed', { proposed: 930, notBefore: february }],
        ['a month from the 2nd on', 'not_before', { notBefore: parseDay('2027-02-02') }], ['a month that is not later', 'not_before', { notBefore: parseDay('2026-10-01') }], ['nothing', 'some', {}],
      ];
      for (const [what, rule, more] of bad) expect([what, await refusedBy(choice(more))]).toEqual([what, `hr_pt_choices_${rule}_check`]);
      const good: Choice[] = [{ amount: 0 }, { amount: 930, proposed: 930 }, { notBefore: february }, { amount: 425, notBefore: february, halfYear: parseDay('2026-04-01') }];
      for (const more of good) expect([more, await refusedBy(choice(more))]).toEqual([more, 'written']);
    });

    it('one choice counts for a person and half-year, and all of them go with the company', async () => {
      const { companyId, employeeId, choice } = await company();
      await choice({ amount: 0 });
      const again = { companyId, employeeId, halfYear: parseDay('2026-10-01'), amount: 135, enteredById: randomUUID(), enteredAt: new Date() };
      await expect(prisma.hrPtChoice.create({ data: again })).rejects.toMatchObject({ code: 'P2002' });
      await prisma.payrollRun.deleteMany({ where: { companyId } });
      await deleteTestCompanies(prisma, [companyId]);
      expect(await prisma.hrPtChoice.count({ where: { companyId } })).toBe(0);
    });

    it('only an earning with a kind has marks, on a part and on a line', async () => {
      const { part, line } = await company();
      const [ofPart, ofLine] = ['salary_components_tax_marks_check', 'payslip_lines_tax_marks_check'];
      for (const mark of [{ countsForPt: false }, { taxable: true }]) {
        expect(await refusedBy(part({ ...mark }))).toBe(ofPart);
        expect(await refusedBy(part({ ...mark, type: 'DEDUCTION', kind: 'DAMAGE' }))).toBe(ofPart);
        expect(await refusedBy(part({ ...mark, kind: 'BASIC', wageGroup: 'FULL' }))).toBe('written');
        expect(await refusedBy(line({ ...mark }))).toBe(ofLine);
        expect(await refusedBy(line({ ...mark, type: 'DEDUCTION', kind: 'PROFESSIONAL_TAX', source: 'RULE' }))).toBe(ofLine);
        expect(await refusedBy(line({ ...mark, kind: 'BASIC', source: 'PAY' }))).toBe('written');
      }
      expect(await refusedBy(line({ type: 'DEDUCTION', kind: 'WELFARE_FUND', source: 'RULE' }))).toBe('written');
    });

    it('a payslip takes nothing below 0, and nothing where nobody says so', async () => {
      const { statutory } = await company();
      for (const column of ['professionalTax', 'professionalTaxBefore', 'welfareEmployee', 'welfareEmployer']) {
        expect([column, await refusedBy(statutory({ [column]: -0.01 }))]).toEqual([column, 'payslip_statutory_taxes_check']);
      }
      const { professionalTax, professionalTaxBefore, welfareEmployee, welfareEmployer } = await statutory({});
      expect([professionalTax, professionalTaxBefore, welfareEmployee, welfareEmployer].map(Number)).toEqual([0, 0, 0, 0]);
    });

    it('running the migrations again changes nothing', async () => {
      const { companyId, choice, line, part, statutory } = await company();
      await choice({ amount: 930, proposed: 930 });
      await line({ kind: 'BASIC', source: 'PAY', countsForPt: true, taxable: true });
      await part({ kind: 'BONUS', wageGroup: 'ALLOWANCE', countsForPt: true });
      await statutory({ professionalTax: 930 });
      const rows = async () => ({
        choices: await prisma.hrPtChoice.findMany({ where: { companyId } }), lines: await prisma.payslipLine.findMany({ where: { payslip: { companyId } } }),
        parts: await prisma.salaryComponent.findMany({ where: { companyId } }), statutory: await prisma.payslipStatutory.findMany({ where: { companyId } }),
      });
      const before = await rows();
      for (const name of MIGRATIONS) {
        const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
        await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      }
      expect(await rows()).toEqual(before);
    });
  });
});
