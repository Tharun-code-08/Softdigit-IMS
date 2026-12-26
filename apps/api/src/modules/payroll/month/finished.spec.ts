import { Prisma } from '@prisma/client';
import { monthStart } from '../pay-months';
import { type FinishedPayslip, finishedPay, stillOwed } from './finished';

const D = (amount: number) => new Prisma.Decimal(amount);
const row = (month: string, wages: number, [pfEmployee, pension, pfEmployer, insurance]: (number | null)[]): FinishedPayslip['statutory'][number] => {
  const amount = (value: number | null) => (value === null ? null : D(value));
  return { month: monthStart(month), wages: D(wages), pfEmployee: amount(pfEmployee), pension: amount(pension), pfEmployer: amount(pfEmployer), insurance: amount(insurance) };
};
const NOT_IN_PF = [null, null, null, null];
const missed = (month: string, paidBy: 'COMPANY' | 'EMPLOYEE'): FinishedPayslip['lines'][number] => ({
  owedId: null, amount: D(paidBy === 'EMPLOYEE' ? 2_160 : 0),
  detail: { of: 'PF_MISSED', month, wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00', paidBy, consent: null },
});
const taken = (owedId: string | null, amount: number): FinishedPayslip['lines'][number] => ({ owedId, amount: D(amount), detail: { of: 'OWED', month: '2026-10', open: '0.00', left: '0.00' } });
/** "2026-10: 18000; 2160 1499 661 90" */
const months = (payslips: FinishedPayslip[]) => finishedPay(payslips).map(({ month, wages, pf }) => `${month.toISOString().slice(0, 7)}: ${wages}; ${pf.employee} ${pf.pension} ${pf.employer} ${pf.insurance}`);

it('a month is finished when a finished payslip has a row for it, and rows for one month are added up', () => {
  expect(finishedPay([])).toEqual([]);
  const december = { statutory: [row('2026-12', 18_000, [2_160, 1_499, 661, 90]), row('2026-10', 2_000, [240, 167, 73, 10])], lines: [] };
  const october = { statutory: [row('2026-10', 18_000, [2_160, 1_499, 661, 90])], lines: [] };
  expect(months([december, october])).toEqual(['2026-10: 20000; 2400 1666 734 100', '2026-12: 18000; 2160 1499 661 90']);
});

it('PF that a later month took for it counts as taken, whoever paid it', () => {
  const october = { statutory: [row('2026-10', 18_000, NOT_IN_PF)], lines: [] };
  for (const paidBy of ['COMPANY', 'EMPLOYEE'] as const) {
    const november = { statutory: [row('2026-11', 18_000, NOT_IN_PF)], lines: [missed('2026-10', paidBy)] };
    expect(months([october, november])).toEqual(['2026-10: 18000; 2160 1499 661 90', '2026-11: 18000; 0 0 0 0']);
  }
});

it('PF that was taken for a month counts also from a payslip whose own month is left out', () => {
  const october = { statutory: [row('2026-10', 18_000, NOT_IN_PF)], lines: [] };
  expect(months([october, { statutory: [], lines: [missed('2026-10', 'COMPANY')] }])).toEqual(['2026-10: 18000; 2160 1499 661 90']);
});

it('what is owed is open until finished months have taken all of it', () => {
  const owed = [{ id: 'a', month: monthStart('2026-10'), componentId: 'damage', amount: D(1_295) }, { id: 'b', month: monthStart('2026-11'), componentId: 'loan', amount: D(500) }];
  const open = (...lines: FinishedPayslip['lines']) => stillOwed(owed, [{ statutory: [], lines }]).map((one) => `${one.id} ${one.open}`);
  expect(open()).toEqual(['a 1295', 'b 500']);
  expect(open(taken('a', 1_000), taken(null, 500))).toEqual(['a 295', 'b 500']);
  expect(open(taken('a', 1_000), taken('a', 295))).toEqual(['b 500']);
});
