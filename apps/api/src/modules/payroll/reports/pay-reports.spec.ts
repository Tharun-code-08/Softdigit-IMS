import { Prisma } from '@prisma/client';
import { costsOf, costsTable, NO_COMPANY_PART, registerOf, registerTable, type ReportSlip } from './pay-reports';

const decimal = (amount: number) => new Prisma.Decimal(amount);
const line = (name: string, type: 'EARNING' | 'DEDUCTION', amount: number) => ({ name, type, amount: decimal(amount) });
const NORTH = { id: 'north', name: 'North Street' };
const slip = (name: string, more: Partial<ReportSlip> = {}): ReportSlip => ({
  id: `${name}-1`, employeeId: name, name, employeeCode: `EX-${name}`, month: '2027-01', type: 'MONTHLY', shop: NORTH, lines: [line('Basic', 'EARNING', 18_000), line('PF', 'DEDUCTION', 2_160)],
  gross: decimal(18_000), deductions: decimal(2_160), net: decimal(15_840), company: { pf: decimal(661), pension: decimal(1_499), insurance: decimal(90), esi: decimal(0), welfareFund: decimal(0) }, ...more,
});

describe('the salary register', () => {
  it('has a column for each line that somebody has, earnings first, and nothing where somebody has none', () => {
    const bala = slip('Bala', { lines: [line('PF', 'DEDUCTION', 100), line('Bonus', 'EARNING', 500), line('Bonus', 'EARNING', 250)], gross: decimal(750), deductions: decimal(100), net: decimal(650), company: NO_COMPANY_PART });
    const { columns, rows, totals } = registerOf([slip('Asha'), bala]);
    expect(columns.map(({ name }) => name)).toEqual(['Basic', 'Bonus', 'PF']);
    expect(rows.map(({ amounts }) => amounts)).toEqual([['18000.00', null, '2160.00'], [null, '750.00', '100.00']]);
    expect(totals).toEqual({ amounts: ['18000.00', '750.00', '2260.00'], gross: '18750.00', deductions: '2260.00', net: '16490.00', company: '2250.00' });
  });

  it('is a table with numbers and a last line that adds them up', () => {
    const table = registerTable(registerOf([slip('Asha')]));
    expect(table.columns).toEqual(['Employee number', 'Name', 'Month', 'Kind', 'Shop', 'Basic', 'PF', 'Gross pay', 'All deductions', 'Net pay', 'Paid by the company']);
    expect(table.rows).toEqual([['EX-Asha', 'Asha', '2027-01', 'Monthly', 'North Street', 18_000, 2_160, 18_000, 2_160, 15_840, 2_250], ['', 'Total', '', '', '', 18_000, 2_160, 18_000, 2_160, 15_840, 2_250]]);
  });

  it('keeps an earning and a deduction with one name apart', () => {
    const both = slip('Asha', { lines: [line('Housing', 'EARNING', 500), line('Housing', 'DEDUCTION', 200)] });
    expect(registerTable(registerOf([both])).columns.slice(5, 7)).toEqual(['Housing', 'Housing (deduction)']);
  });
});

describe('the cost by shop', () => {
  const slips = [slip('Asha'), slip('Asha', { id: 'Asha-2', month: '2027-02' }), slip('Bala', { shop: null, company: NO_COMPANY_PART }), slip('Devi', { shop: { id: 'a', name: 'Anna Nagar' } })];

  it('adds up the pay and what the company pays on top, each person once', () => {
    const { rows, total } = costsOf(slips, decimal(500));
    expect(rows.map(({ shop, people, total }) => [shop?.name ?? null, people, total])).toEqual([['Anna Nagar', 1, '20250.00'], ['North Street', 1, '40500.00'], [null, 1, '18000.00']]);
    expect(total).toBe('79250.00');
  });

  it('has nothing in place of what the company paid in a month of the older payroll, and counts these payslips', () => {
    const older = slip('Bala', { shop: null, company: null });
    const { rows, total, withoutCompanyPart } = costsOf([slip('Asha'), older], null);
    expect(rows.map(({ pf, esi, total }) => [pf, esi, total])).toEqual([['661.00', '0.00', '20250.00'], [null, null, '18000.00']]);
    expect([total, withoutCompanyPart]).toEqual(['38250.00', 1]);
    expect(costsTable(costsOf([older], null)).rows[0]).toEqual(['No shop', 1, 18_000, '', '', '', '', '', 18_000]);
    const register = registerOf([slip('Asha'), older]);
    expect([register.rows.map(({ company }) => company), register.totals.company, register.withoutCompanyPart]).toEqual([['2250.00', null], '2250.00', 1]);
    expect(registerOf([older]).totals.company).toBeNull();
  });

  it('has the share of the company for the welfare fund, which the register counts too', () => {
    const december = slip('Asha', { month: '2026-12', company: { ...slip('Asha').company!, welfareFund: decimal(40) } });
    const costs = costsOf([december, slip('Bala')], null);
    // Twice 18,000 and 2,250, and the 40.
    expect(costs).toMatchObject({ rows: [{ welfareFund: '40.00', total: '40540.00' }], total: '40540.00' });
    const { columns, rows } = costsTable(costs);
    expect([columns.slice(-2), rows[0].slice(-2), rows.map((row) => row.length)]).toEqual([['Welfare fund', 'Cost'], [40, 40_540], [columns.length, columns.length]]);
    expect(registerOf([december, slip('Bala')])).toMatchObject({ rows: [{ company: '2290.00' }, { company: '2250.00' }], totals: { company: '4540.00' } });
  });

  it('leaves the admin charge out where nobody may know it', () => {
    const costs = costsOf(slips, null);
    expect([costs.adminCharge, costs.total]).toEqual([null, '78750.00']);
    expect(costsTable(costs).rows.map(([first]) => first)).toEqual(['Anna Nagar', 'North Street', 'No shop', 'Total']);
    expect(costsTable(costsOf(slips, decimal(500))).rows.map(([first]) => first)).toEqual(['Anna Nagar', 'North Street', 'No shop', 'PF admin charge, whole company', 'Total']);
  });
});
