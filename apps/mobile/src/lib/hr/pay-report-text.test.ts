import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COST_COLUMNS, costAbout, costId, costLines, holdsHiddenText, leftOutText, MOST_PAY_MONTHS, olderPayrollText, ownersFileText, PAY_REPORT_WORDS, PAY_REPORTS, payPeriodIn, payPeriodProblem, payPeriodText, payReportFile, registerAbout, registerColumns, registerLines, reportMonths,
  shopOf,
} from './pay-report-text';
import type { Register, RegisterRow, ShopCost } from './pay-report-types';
import { sortRows } from './sort-rows';

const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8').replace(/\r/g, '');
const TODAY = '2027-02-12';
const row = (name: string, more: Partial<RegisterRow> = {}): RegisterRow => ({ id: `p-${name}`, employeeId: name, name, employeeCode: `EMP-${name}`, month: '2027-01', type: 'MONTHLY', shop: null, amounts: ['18000.00', null, '2160.00'], gross: '18000.00', deductions: '2160.00', net: '15840.00', ...more });
const columns: Register['columns'] = [{ type: 'EARNING', name: 'Basic pay' }, { type: 'EARNING', name: 'Bonus' }, { type: 'DEDUCTION', name: 'PF' }];
const cost = (name: string | null, more: Partial<ShopCost> = {}): ShopCost => ({ shop: name ? { id: `s-${name}`, name } : null, people: 2, gross: '36000.00', takenBack: '0.00', pf: '1322.10', pension: '2998.20', insurance: '180.00', esi: '0.00', welfareFund: '80.00', total: '40580.30', ...more });

it('the reports about pay have the words of the website', () => {
  const page = website('features/hr/reports/PayReportPage.tsx');
  const { nothing, homeShop, leftOut, holdsHidden, exportFailed, totals, adminCharge, cost: costs } = PAY_REPORT_WORDS;
  const words = [
    nothing.title, nothing.body, homeShop, leftOut, holdsHidden.title, holdsHidden.body, exportFailed, ...[...Object.values(totals), adminCharge, costs].flatMap(({ label, caption }) => [`title="${label}"`, `caption="${caption}"`]),
    payPeriodProblem({ from: '2027-02', to: '2027-01' }) ?? '-', 'Choose at most ${MOST_PAY_MONTHS} months.', ...[1, 2].map((count) => (olderPayrollText(count) ?? '-').slice(2)).flatMap((text) => [text.split(' of ')[0], text.slice(text.indexOf(' of '))]),
    ...costLines(cost('A', { takenBack: '1.00' }), [cost('A', { takenBack: '1.00' })]).map(({ label }) => `header: '${label}'`), ...COST_COLUMNS.map(({ label }) => `header: '${label}'`), `'${shopOf({ shop: null })}'`,
  ];
  expect(words.filter((word) => !page.includes(word))).toEqual([]);
  const text = website('features/hr/reports/pay-report-text.ts');
  for (const { title, subtitle } of Object.values(PAY_REPORTS)) expect(text).toContain(`{ title: '${title}', subtitle: '${subtitle}'`);
  expect(website('hooks/use-pay-reports.ts')).toContain(`MOST_PAY_MONTHS = ${MOST_PAY_MONTHS};`);
});

it('tells the Owner of pay that nobody else sees, and says "if" only with a server that does not know', () => {
  const said = 'Pay that only you see is in this report. It is in the file too. Nobody else gets it in theirs.';
  expect([true, false, undefined].map((holdsHidden) => holdsHiddenText({ holdsHidden }))).toEqual([said, null, null]);
  expect([true, false, undefined].map((holdsHidden) => ownersFileText({ holdsHidden }))).toEqual([said, null, 'If you hid the pay of somebody in these months, it is in this file too. Nobody else gets it in theirs.']);
});

describe('the months', () => {
  it('are last month, until an address says something else', () => {
    expect([payPeriodIn({}, TODAY), payPeriodIn({}, '2027-01-01'), payPeriodIn({ from: '2026-11' }, TODAY), payPeriodIn({ to: '2026-12' }, TODAY), payPeriodIn({ from: '2026-11', to: '2026-12' }, TODAY)]).toEqual([
      { from: '2027-01', to: '2027-01' }, { from: '2026-12', to: '2026-12' }, { from: '2026-11', to: '2026-11' }, { from: '2026-12', to: '2026-12' }, { from: '2026-11', to: '2026-12' },
    ]);
  });

  it('are at most 12, and not the wrong way round', () => {
    expect([payPeriodProblem({ from: '2026-02', to: '2027-01' }), payPeriodProblem({ from: '2026-01', to: '2027-01' }), payPeriodProblem({ from: '2027-02', to: '2027-01' })]).toEqual([null, 'Choose at most 12 months.', 'The last month cannot be before the first one.']);
  });

  it('have words, and a list to choose from that has those of a link too', () => {
    expect([payPeriodText({ from: '2027-01', to: '2027-01' }), payPeriodText({ from: '2026-11', to: '2027-01' })]).toEqual(['January 2027', 'November 2026 to January 2027']);
    const usual = reportMonths(TODAY, { from: '2027-01', to: '2027-01' });
    expect([usual[0], usual[usual.length - 1], usual.length]).toEqual(['2027-03', '2024-02', 38]);
    const older = reportMonths(TODAY, { from: '2023-04', to: '2023-06' });
    expect([older[0], older[older.length - 1]]).toEqual(['2027-03', '2023-04']);
  });
});

describe('the salary register', () => {
  it('says whose payslip it is, and of which month only where there are several', () => {
    expect([registerAbout(row('1'), false), registerAbout(row('1', { type: 'LEAVER' }), true)]).toEqual(['EMP-1', 'EMP-1, Final pay, January 2027']);
  });

  it('has the lines that are on the payslip, with the amounts of the server', () => {
    expect(registerLines(row('1'), columns)).toEqual({ earnings: [{ key: 'EARNING:Basic pay', label: 'Basic pay', amount: '₹18,000' }], deductions: [{ key: 'DEDUCTION:PF', label: 'PF', amount: '₹2,160' }] });
    // A line of 0 is on the payslip.
    expect(registerLines(row('1', { amounts: ['18000.00', '0.00', null] }), columns).earnings.map(({ amount }) => amount)).toEqual(['₹18,000', '₹0']);
  });

  it('tells a deduction from an earning with the same name', () => {
    const same: Register['columns'] = [{ type: 'EARNING', name: 'Food' }, { type: 'DEDUCTION', name: 'Food' }];
    const { earnings, deductions } = registerLines(row('1', { amounts: ['500.00', '200.00'] }), same);
    expect([...earnings, ...deductions].map(({ key, label }) => [key, label])).toEqual([['EARNING:Food', 'Food'], ['DEDUCTION:Food', 'Food (deduction)']]);
  });

  it('is sorted as the website does, and as it was sent at first', () => {
    const rows = [row('Bala', { gross: '9000.00', net: '8900.00' }), row('Asha', { gross: '10000.00', net: '8800.00' })];
    const sorted = (by: string, isTurned = false) => sortRows(rows, registerColumns(true), { by, isTurned }).map(({ name }) => name);
    // As words 9000 would come before 10000.
    expect([sorted(''), sorted('name'), sorted('gross'), sorted('net'), sorted('net', true)]).toEqual([['Bala', 'Asha'], ['Asha', 'Bala'], ['Asha', 'Bala'], ['Bala', 'Asha'], ['Asha', 'Bala']]);
    expect([registerColumns(false), registerColumns(true)].map((list) => list.map(({ key }) => key))).toEqual([['name', 'gross', 'net'], ['month', 'name', 'gross', 'net']]);
  });
});

describe('the cost by shop', () => {
  it('adds up PF, pension and insurance to the paisa', () => {
    expect(costLines(cost('A'), [cost('A')]).map(({ label, amount }) => `${label}: ${amount}`)).toEqual(['Gross pay: ₹36,000', 'PF, pension and insurance: ₹4,500.30', 'ESI: ₹0', 'Welfare fund: ₹80']);
  });

  it('has a dash, and no 0, where nobody knows what the company paid', () => {
    const older = cost(null, { pf: null, pension: null, insurance: null, esi: null, welfareFund: null });
    expect(costLines(older, [older]).slice(1).map(({ amount }) => amount)).toEqual(['—', '—', '—']);
    expect([olderPayrollText(0), olderPayrollText(1)?.startsWith('1 payslip is of the payroll of before'), olderPayrollText(2)?.startsWith('2 payslips are of')]).toEqual([null, true, true]);
  });

  it('shows what was taken back for every shop once one has it', () => {
    const rows = [cost('A'), cost('B', { takenBack: '600.00' }), cost('C', { takenBack: undefined })];
    expect(rows.map((one) => costLines(one, rows).find(({ key }) => key === 'takenBack')?.amount)).toEqual(['₹0', '₹600', '—']);
    expect(costLines(rows[0], [rows[0]]).some(({ key }) => key === 'takenBack')).toBe(false);
  });

  it('names a shop, and the people without one', () => {
    expect([cost('A'), cost(null)].map((one) => [shopOf(one), costId(one), costAbout(one)])).toEqual([['A', 's-A', '2 people'], ['No shop', 'none', '2 people']]);
  });
});

it('whoever is left out is said, and nothing when nobody is', () => {
  expect([leftOutText(0), leftOutText(1)]).toEqual([null, "1 person is in the Owner's run. Only the Owner sees this pay, so it is not in this report."]);
});

it('the file has the months, the shop and the people of the page', () => {
  expect(payReportFile('salary-register', { from: '2027-01', to: '2027-01', shopId: 's1' }, ' asha ', 'xlsx')).toEqual({
    method: 'POST', path: '/payroll/reports/salary-register/file', body: { from: '2027-01', to: '2027-01', shopId: 's1', search: 'asha', format: 'xlsx' }, name: 'salary-register-2027-01.xlsx',
  });
  // The cost by shop has no search, whatever the address still says.
  expect(payReportFile('cost-by-shop', { from: '2026-11', to: '2027-01' }, 'asha', 'csv')).toEqual({
    method: 'POST', path: '/payroll/reports/cost-by-shop/file', body: { from: '2026-11', to: '2027-01', format: 'csv' }, name: 'cost-by-shop-2026-11-to-2027-01.csv',
  });
});
