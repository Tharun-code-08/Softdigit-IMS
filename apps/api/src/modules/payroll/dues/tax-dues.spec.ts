import { type HrLocalBodyKind, Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { payMonth } from '../month-pay';
import { formatDay, parseDay } from '../pay-lines';
import { fundDueOn, fundLines, incomeTaxDueOn, ptLines, type PtPart, ptPart, untakenPart } from './tax-dues';

const decimal = (amount: number) => new Prisma.Decimal(amount);
const OCTOBER = parseDay('2026-10-01');
const MADURAI = { id: 'm', name: 'Madurai' };
const MELUR = { id: 'v', name: 'Melur' };
const KINDS: Record<string, HrLocalBodyKind> = { m: 'TOWN', v: 'VILLAGE' };
const kindOf = (id: string) => KINDS[id] ?? null;
const part = (employeeId: string, tax: number, more: Partial<PtPart> = {}): PtPart => ({ employeeId, isOwners: false, halfYear: OCTOBER, place: MADURAI, income: 108_000, tax: decimal(tax), isTaken: true, lateDay: null, ...more });
const shown = (parts: PtPart[]) => ptLines(parts, OCTOBER, PAY_LAW, kindOf).map(({ name, amount, dueOn }) => [name, amount.toNumber(), dueOn && formatDay(dueOn)]);

describe('professional tax of a half-year', () => {
  it('has a line for each place with its own last day', () => {
    const parts = [part('asha', 1_250), part('bala', 690), part('chitra', 300, { place: MELUR })];
    expect(shown(parts)).toEqual([['Madurai', 1_940, '2027-03-31'], ['Melur', 300, '2027-02-15']]);
  });

  it('names apart what no pay took, which the company owes all the same', () => {
    expect(shown([part('asha', 1_250), part('bala', 690, { isTaken: false })])).toEqual([['Madurai', 1_250, '2027-03-31'], ['Madurai, not taken from the pay', 690, '2027-03-31']]);
  });

  it('has a line of its own for each last day of a late cut', () => {
    const lateDay = parseDay('2027-03-20');
    expect(shown([part('asha', 1_250), part('bala', 690, { lateDay }), part('chitra', 135, { lateDay, isTaken: false })])).toEqual([
      ['Madurai', 1_250, '2027-03-31'], ['Madurai, taken with a later pay', 690, '2027-03-20'], ['Madurai, not taken from the pay', 135, '2027-03-20'],
    ]);
  });

  it('has no last day for a place that is not there any more, and nothing without an amount', () => {
    expect(shown([part('asha', 1_250, { place: { id: 'gone', name: 'Salem' } })])).toEqual([['Salem', 1_250, null]]);
    expect(shown([])).toEqual([]);
  });

  it('belongs to the half-year that the line names, not to that of its month', () => {
    const detail = { of: 'PROFESSIONAL_TAX', halfYear: '2026-04-01', place: MADURAI, income: 57_000, amount: 690, taken: '0.00', chosen: false, law: {} } as const;
    expect(ptPart(decimal(690), detail, { employeeId: 'asha', isOwners: false })).toEqual(part('asha', 690, { halfYear: parseDay('2026-04-01'), income: 57_000 }));
  });
});

describe('professional tax that no pay took', () => {
  const tax = { halfYear: OCTOBER, place: { ...MADURAI, kind: 'TOWN' as const, rates: [] }, income: 108_000, amount: 1_250, taken: decimal(0), open: null, settled: false };
  const untaken = (more: Partial<typeof tax> | { open: 'CONFIRM' }, room = 2_500) => untakenPart({ ...tax, ...more }, decimal(room), { employeeId: 'asha', isOwners: false });

  it('is what is left of the amount, and at most what the year still allows', () => {
    expect(untaken({})).toEqual(part('asha', 1_250, { isTaken: false }));
    expect(untaken({ taken: decimal(690) })?.tax.toNumber()).toBe(560);
    // 2,500 a year less 2,000 that were taken.
    expect(untaken({}, 500)?.tax.toNumber()).toBe(500);
    expect([untaken({ taken: decimal(1_250) }), untaken({}, 0)]).toEqual([null, null]);
  });

  it('is not known while somebody has to decide, and is for the Owner when the half-year is', () => {
    expect(untaken({ open: 'CONFIRM' })).toBeNull();
    expect(untaken({ settled: true })?.isOwners).toBe(true);
  });
});

it('the welfare fund is both shares, by the end of January', () => {
  const people = [{ employeeId: 'asha', isOwners: false, employee: decimal(20), employer: decimal(40) }, { employeeId: 'bala', isOwners: false, employee: decimal(0), employer: decimal(40) }];
  expect(fundLines(people).map(({ amount }) => amount.toNumber())).toEqual([20, 80]);
  expect(formatDay(fundDueOn(payMonth(2026, 12), PAY_LAW)!)).toBe('2027-01-31');
});

it('income tax is due a week into the month after the payment, and for March at the end of April', () => {
  const due = (year: number, month: number) => formatDay(incomeTaxDueOn(payMonth(year, month), PAY_LAW)!);
  expect([due(2027, 1), due(2027, 3), due(2026, 12)]).toEqual(['2027-02-07', '2027-04-30', '2027-01-07']);
  // Before the rule nobody knows it.
  expect(incomeTaxDueOn(payMonth(2026, 3), PAY_LAW)).toBeNull();
});
