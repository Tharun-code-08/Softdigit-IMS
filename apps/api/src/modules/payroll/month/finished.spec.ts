import { Prisma } from '@prisma/client';
import { monthStart } from '../pay-months';
import { bookedOf, type DebtRow, debtsOf, type FinishedPayslip, finishedPay, leftOverOf, planThen, stillOwed } from './finished';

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

describe('a debt', () => {
  const debt = (more: Partial<DebtRow>): DebtRow => ({
    id: 'a', kind: 'ADVANCE', month: null, componentId: null, amount: D(6_000), givenOn: monthStart('2026-12'), monthlyCut: D(2_000), firstCut: monthStart('2026-12'), skipped: [], parts: null, ownerOnly: false, payments: [], ...more,
  });
  const PARTS = [{ componentId: 'basic', kind: 'BASIC' as const, name: 'Basic pay', amount: '600.00' }];
  const overpaid = (more: Partial<DebtRow> = {}) => debt({ id: 'b', kind: 'OVERPAID', month: monthStart('2026-11'), amount: D(600), givenOn: null, monthlyCut: null, firstCut: null, parts: PARTS, ...more });

  it('is less by what payslips took and by what came back outside payroll, and gone once the rest was given up', () => {
    const { advances, overpaid: open } = debtsOf([debt({ payments: [{ how: 'CASH', amount: D(1_500) }] }), overpaid({ payments: [{ how: 'GIVEN_UP', amount: D(600) }] })], [{ lines: [taken('a', 2_000)] }]);
    expect(advances.map(({ id, open: left }) => `${id} ${left}`)).toEqual(['a 2500']);
    expect(open).toEqual([]);
  });

  it('of pay that was too much is booked for good, and only what was given up is not asked for', () => {
    const payments = [{ how: 'GIVEN_UP' as const, amount: D(400) }, { how: 'CASH' as const, amount: D(200) }];
    expect(bookedOf([debt({}), overpaid({ payments })])).toEqual([{ month: monthStart('2026-11'), ownerOnly: false, parts: PARTS, givenUp: D(400) }]);
  });

  it('has the plan that a run in review has taken, whatever the plan is since', () => {
    const slip = (month: string, asked?: string) => ({ month: monthStart(month), lines: asked ? [{ owedId: 'a', detail: { of: 'ADVANCE', givenOn: '2026-12-02', open: '6000.00', asked, left: '4000.00' } }] : [{ owedId: 'b', detail: null }] });
    // November had less pay, and December was skipped.
    const { monthlyCut, skipped } = planThen(debt({ monthlyCut: D(1_000), skipped: [monthStart('2027-01')] }), [slip('2026-11', '600.00'), slip('2026-12'), slip('2027-01', '2000.00')]);
    expect([monthlyCut?.toNumber(), skipped]).toEqual([2_000, [monthStart('2026-12')]]);
  });

  it('is made by what a run finds, once and whole, and by each deduction that did not fit', () => {
    const found = (open: string, isNew = true) => ({ componentId: null, detail: { of: 'OVERPAID', month: '2026-11', open, left: '0.00', found: isNew, parts: PARTS } });
    const cut = { componentId: 'damage', detail: { of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 } };
    const [december, january] = ['2026-12', '2027-01'].map(monthStart);
    expect(leftOverOf([{ month: december, lines: [cut, found('600.00')] }, { month: january, lines: [found('250.00')] }])).toEqual([
      { kind: 'OTHER', month: december, componentId: 'damage', amount: D(1_295) }, { kind: 'OVERPAID', month: monthStart('2026-11'), parts: PARTS, amount: D(600) },
    ]);
    expect(leftOverOf([{ month: december, lines: [found('600.00', false)] }])).toEqual([]);
  });
});
