import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import type { Printed } from '../run/printed';
import { type FrozenPayslip, keptPayslip, toPrint } from './kept-payslip';
import { payslipHtml } from './payslip-html';

const decimal = (amount: number | string) => new Prisma.Decimal(amount);
const JANUARY = parseDay('2027-01-01');
const printed: Printed = {
  company: 'Example Stores', name: 'Asha Example', employeeCode: 'EX-1', relative: { who: 'HUSBAND', name: 'Ravi Example' }, designation: 'Cashier', department: 'Billing', shop: 'North Street',
  joined: '2025-06-02', lastDay: null, days: { month: 31, employed: 31, unpaid: '1.5', hours: null }, rates: [{ name: 'Basic', amount: '18000.00', per: 'MONTH' }],
  account: { way: 'BANK', ending: '4321' }, uanEnding: '0001', esiEnding: '0009', leave: [{ name: 'Casual', taken: 1, left: 4.5 }],
};
type Line = FrozenPayslip['lines'][number];
const line = (name: string, type: Line['type'], kind: Line['kind'], amount: number | string, detail: object | null = null): Line => ({ name, type, kind, source: 'RULE', amount: decimal(amount), detail: detail as Line['detail'] });
const frozen = (more: Partial<FrozenPayslip> = {}): FrozenPayslip => ({
  month: JANUARY, printed, gross: decimal(18_000), deductions: decimal(2_160), net: decimal(15_840),
  lines: [line('Basic', 'EARNING', 'BASIC', 18_000, { of: 'MONTH' }), line('PF', 'DEDUCTION', 'PF', 2_160, { of: 'PF' })],
  statutory: [{ month: JANUARY, pfEmployer: decimal(661), pension: decimal(1_499), insurance: decimal(90), esiEmployer: null }], ...more,
});
const issue = { type: 'MONTHLY', version: 2, day: '2027-02-05', companyLines: ['1, Sample Street'] } satisfies Parameters<typeof keptPayslip>[1];
const kept = (more: Partial<FrozenPayslip> = {}) => keptPayslip(frozen(more), issue);

describe('what is kept of a payslip that is given out', () => {
  it('has the facts of the review, the lines and the totals', () => {
    expect(kept()).toMatchObject({
      company: { name: 'Example Stores', lines: ['1, Sample Street'], logo: null }, month: '2027-01', type: 'MONTHLY', issue: { version: 2, date: '2027-02-05' },
      employee: { name: 'Asha Example', code: 'EX-1', fatherOrHusband: { name: 'Ravi Example', is: 'HUSBAND' }, joinedOn: '2025-06-02', accountLastFour: '4321' },
      days: { worked: null, paid: 29.5, unpaid: 1.5 }, earnings: [{ name: 'Basic', amount: '18000.00' }], deductions: [{ name: 'Provident fund', amount: '2160.00' }],
      gross: '18000.00', totalDeductions: '2160.00', net: '15840.00', leave: [{ name: 'Casual', taken: 1, left: 4.5 }],
    });
  });

  it('has the part of the company apart, and names the month when it is for another one', () => {
    const december = { month: parseDay('2026-12-01'), pfEmployer: decimal(37), pension: decimal(83), insurance: decimal(5), esiEmployer: decimal(0) };
    expect(kept({ statutory: [...frozen().statutory, december] }).paidByCompany).toEqual([
      { name: 'Provident fund', amount: '661.00' }, { name: 'Pension', amount: '1499.00' }, { name: 'Insurance', amount: '90.00' },
      { name: 'Provident fund', amount: '37.00', month: '2026-12' }, { name: 'Pension', amount: '83.00', month: '2026-12' }, { name: 'Insurance', amount: '5.00', month: '2026-12' },
    ]);
  });

  it('shows PF of an earlier month that the company pays, and takes nothing for it', () => {
    const missed = line('PF of November 2026', 'DEDUCTION', 'PF_MISSED', 0, { of: 'PF_MISSED', month: '2026-11', employee: '2160.00', employer: '661.00', pension: '1499.00', insurance: '90.00', paidBy: 'COMPANY' });
    const { deductions, paidByCompany } = kept({ lines: [...frozen().lines, missed], statutory: [] });
    expect(deductions).toHaveLength(1);
    expect(paidByCompany).toEqual([{ name: 'Provident fund', amount: '2821.00', month: '2026-11' }, { name: 'Pension', amount: '1499.00', month: '2026-11' }, { name: 'Insurance', amount: '90.00', month: '2026-11' }]);
  });

  it('leaves out a deduction of which nothing was taken, and names the month of an older one', () => {
    const lines = [line('Damage', 'DEDUCTION', 'DAMAGE', 0, { of: 'CUT' }), line('Damage', 'DEDUCTION', 'DAMAGE', 500, { of: 'OWED', month: '2026-12' })];
    expect(kept({ lines }).deductions).toEqual([{ name: 'Damage', amount: '500.00', month: '2026-12' }]);
  });

  it('has hours and rate of extra time and of pay by the hour, so that they give the amount', () => {
    // 18,000 for 208 hours is 86.5385 an hour, and twice that for 2 hours is 346.15.
    const extra = line('Extra time', 'EARNING', 'EXTRA_TIME', '346.15', { of: 'EXTRA', pay: '18000.00', rate: '0.00', hours: '208', extraHours: '2' });
    const hourly = line('Hourly pay', 'EARNING', 'BASIC', 20_880, { of: 'HOURS', rate: '90.00', hours: '200', freeDays: '4', freeDayHours: 8 });
    const { earnings, days } = kept({ lines: [extra, hourly] });
    expect(earnings).toEqual([
      { name: 'Extra time', amount: '346.15', hours: [{ hours: '2', rate: '86.5385', double: true }] },
      { name: 'Hourly pay', amount: '20880.00', hours: [{ hours: '200', rate: '90.00', double: false }, { hours: '32', rate: '90.00', double: false }] },
    ]);
    expect(days).toEqual({ worked: null, paid: null, unpaid: null });
  });
});

describe('the numbers on paper', () => {
  const employee = (uan: string | null, esiNumber: string | null) => toPrint(kept(), { uan, esiNumber, logo: null }).employee;

  it('are whole while they end as they did at the review, else only that end', () => {
    expect(employee('100000000001', '1000000009')).toMatchObject({ uan: '100000000001', esiNumber: '1000000009' });
    expect(employee('100000000777', null)).toMatchObject({ uan: 'Ending in 0001', esiNumber: 'Ending in 0009' });
  });

  it('are kept nowhere else', () => expect(kept().employee).toMatchObject({ uan: '0001', esiNumber: '0009' }));

  it('the page prints what is kept', () => {
    const html = payslipHtml(toPrint(kept(), { uan: '100000000001', esiNumber: null, logo: null }), { signatures: false });
    for (const text of ['100000000001', 'Ending in 0009', 'Asha Example', '15,840.00']) expect(html).toContain(text);
  });
});
