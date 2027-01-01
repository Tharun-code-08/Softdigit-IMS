import { Prisma } from '@prisma/client';
import { costsOf, costsTable, NO_COMPANY_PART, registerOf, registerTable, type ReportSlip } from './pay-reports';

const decimal = (amount: number) => new Prisma.Decimal(amount);
const line = (name: string, type: 'EARNING' | 'DEDUCTION', amount: number) => ({ name, type, amount: decimal(amount) });
const NORTH = { id: 'north', name: 'North Street' };
const slip = (name: string, more: Partial<ReportSlip> = {}): ReportSlip => ({
  id: `${name}-1`, employeeId: name, name, employeeCode: `EX-${name}`, month: '2027-01', type: 'MONTHLY', shop: NORTH, lines: [line('Basic', 'EARNING', 18_000), line('PF', 'DEDUCTION', 2_160)],
  gross: decimal(18_000), deductions: decimal(2_160), net: decimal(15_840), takenBack: decimal(0), company: { pf: decimal(661), pension: decimal(1_499), insurance: decimal(90), esi: decimal(0), welfareFund: decimal(0) }, ...more,
});

const NOBODY = { inOwnersRun: 0 };
const WHOLE_MONTH = 'A month of a person counts whole for the home shop at the end of that month, also when they worked in two shops.';

describe('the salary register', () => {
  it('has a column for each line that somebody has, earnings first, and nothing where somebody has none', () => {
    const bala = slip('Bala', { lines: [line('PF', 'DEDUCTION', 100), line('Bonus', 'EARNING', 500), line('Bonus', 'EARNING', 250)], gross: decimal(750), deductions: decimal(100), net: decimal(650), company: NO_COMPANY_PART });
    const { columns, rows, totals } = registerOf([slip('Asha'), bala]);
    expect(columns.map(({ name }) => name)).toEqual(['Basic', 'Bonus', 'PF']);
    expect(rows.map(({ amounts }) => amounts)).toEqual([['18000.00', null, '2160.00'], [null, '750.00', '100.00']]);
    expect(totals).toEqual({ amounts: ['18000.00', '750.00', '2260.00'], gross: '18750.00', deductions: '2260.00', net: '16490.00', company: '2250.00' });
  });

  it('is a table with numbers and a last line that adds them up', () => {
    const table = registerTable(registerOf([slip('Asha')]), NOBODY);
    expect(table.columns).toEqual(['Employee number', 'Name', 'Month', 'Kind', 'Shop', 'Basic', 'PF', 'Gross pay', 'All deductions', 'Net pay', 'Paid by the company']);
    expect(table.rows).toEqual([['EX-Asha', 'Asha', '2027-01', 'Monthly', 'North Street', 18_000, 2_160, 18_000, 2_160, 15_840, 2_250], ['', 'Total', '', '', '', 18_000, 2_160, 18_000, 2_160, 15_840, 2_250]]);
  });

  it('says below the table who is left out, and what nobody knows of the older payroll', () => {
    const { columns, rows } = registerTable(registerOf([slip('Asha'), slip('Bala', { company: null }), slip('Devi', { company: null })]), { inOwnersRun: 1 });
    expect(rows.slice(-3).map(([first, second]) => [first, second])).toEqual([
      ['', 'Total'], ["1 person is in the Owner's run and not in this report. Only the Owner sees this pay.", ''],
      ['2 payslips are of the payroll of before, which does not know what the company paid on top. So that is not in here.', ''],
    ]);
    expect(rows.every((row) => row.length === columns.length)).toBe(true);
    const costs = costsTable(costsOf([slip('Asha'), slip('Bala', { company: null })], null), { inOwnersRun: 2 }).rows.map(([first]) => first);
    expect(costs.slice(-2)).toEqual(["2 people are in the Owner's run and not in this report. Only the Owner sees this pay.", '1 payslip is of the payroll of before, which does not know what the company paid on top. So that is not in here.']);
  });

  it('says below the table of both reports that pay is in it that only the Owner sees', () => {
    const note = 'This file holds pay that only the Owner sees. Do not pass it on.';
    const firstCells = (holdsHidden?: boolean) => [registerTable(registerOf([slip('Asha')]), { ...NOBODY, holdsHidden }), costsTable(costsOf([slip('Asha')], decimal(500)), { ...NOBODY, holdsHidden })].map(({ rows }) => rows.map(([first]) => first));
    for (const cells of firstCells(true)) expect(cells).toContain(note);
    for (const cells of [...firstCells(false), ...firstCells()]) expect(cells).not.toContain(note);
  });

  it('keeps an earning and a deduction with one name apart', () => {
    const both = slip('Asha', { lines: [line('Housing', 'EARNING', 500), line('Housing', 'DEDUCTION', 200)] });
    expect(registerTable(registerOf([both]), NOBODY).columns.slice(5, 7)).toEqual(['Housing', 'Housing (deduction)']);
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
    expect(costsTable(costsOf([older], null), NOBODY).rows[0]).toEqual(['No shop', 1, 18_000, 0, '', '', '', '', '', 18_000]);
    const register = registerOf([slip('Asha'), older]);
    expect([register.rows.map(({ company }) => company), register.totals.company, register.withoutCompanyPart]).toEqual([['2250.00', null], '2250.00', 1]);
    expect(registerOf([older]).totals.company).toBeNull();
  });

  it('has the share of the company for the welfare fund, which the register counts too', () => {
    const december = slip('Asha', { month: '2026-12', company: { ...slip('Asha').company!, welfareFund: decimal(40) } });
    const costs = costsOf([december, slip('Bala')], null);
    // Twice 18,000 and 2,250, and the 40.
    expect(costs).toMatchObject({ rows: [{ welfareFund: '40.00', total: '40540.00' }], total: '40540.00' });
    const { columns, rows } = costsTable(costs, NOBODY);
    expect([columns.slice(-2), rows[0].slice(-2), rows.every((row) => row.length === columns.length)]).toEqual([['Welfare fund', 'Cost'], [40, 40_540], true]);
    expect(registerOf([december, slip('Bala')])).toMatchObject({ rows: [{ company: '2290.00' }, { company: '2250.00' }], totals: { company: '4540.00' } });
  });

  it('counts arrears, and not an advance that is taken off; pay that was too much comes back', () => {
    // January pays 18,000 and 2,000 for November, and takes 4,000 of an advance and 600 that were too much in December. On top are 2,250, and 250 for November.
    const january = slip('Asha', {
      lines: [line('Basic', 'EARNING', 18_000), line('Arrears for November 2026', 'EARNING', 2_000), line('Advance', 'DEDUCTION', 4_000), line('Overpaid in December 2026', 'DEDUCTION', 600)],
      gross: decimal(20_000), deductions: decimal(4_600), net: decimal(15_400), takenBack: decimal(600), company: { pf: decimal(734), pension: decimal(1_666), insurance: decimal(100), esi: decimal(0), welfareFund: decimal(0) },
    });
    const costs = costsOf([january], null);
    expect(costs).toMatchObject({ rows: [{ people: 1, gross: '20000.00', takenBack: '600.00', total: '21900.00' }], total: '21900.00' });
    const { columns, rows } = costsTable(costs, NOBODY);
    expect([columns.slice(2, 4), rows[0].slice(2, 4), rows[0].length]).toEqual([['Gross pay', 'Overpaid pay taken back'], [20_000, 600], columns.length]);
    expect(registerOf([january]).totals).toMatchObject({ gross: '20000.00', deductions: '4600.00', net: '15400.00', company: '2500.00' });
  });

  it('leaves the admin charge out where nobody may know it', () => {
    const costs = costsOf(slips, null);
    expect([costs.adminCharge, costs.total]).toEqual([null, '78750.00']);
    expect(costsTable(costs, NOBODY).rows.map(([first]) => first)).toEqual(['Anna Nagar', 'North Street', 'No shop', 'Total', WHOLE_MONTH, 'The PF admin charge, which is for the whole company, is not in here.']);
    expect(costsTable(costsOf(slips, decimal(500)), NOBODY).rows.map(([first]) => first)).toEqual(['Anna Nagar', 'North Street', 'No shop', 'PF admin charge, whole company', 'Total', WHOLE_MONTH]);
  });
});
