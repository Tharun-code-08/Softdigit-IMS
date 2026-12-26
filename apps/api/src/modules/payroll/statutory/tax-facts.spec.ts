import { Prisma } from '@prisma/client';
import { monthStart, monthText } from '../pay-months';
import { finishedTaxOf } from './tax-facts';

const D = (amount: number) => new Prisma.Decimal(amount);
const row = (month: string, ofOwner: boolean, holds: boolean, ptIncome: number, tax = 0) => ({ month: monthStart(month), ofOwner, holds, ptIncome: D(ptIncome), taxablePay: D(ptIncome), tax: D(tax), taxBefore: D(0) });
/** "2027-01 18000 1250": the pay that counts, and the tax. */
const told = (rows: ReturnType<typeof row>[], isOwners: boolean) => finishedTaxOf(rows, isOwners).map(({ month, ptIncome, tax }) => `${monthText(month)} ${ptIncome} ${tax}`);

it('a month is finished once some payslip has the pay of it, and not by arrears alone', () => {
  expect(told([row('2027-01', false, true, 18_000, 1_250), row('2027-02', false, false, 2_000)], false)).toEqual(['2027-01 18000 1250']);
});

it('the pay in a run of the Owner\'s is told only while the person is the Owner\'s, and what it took is taken for everybody', () => {
  const own = [row('2027-01', true, true, 40_000, 1_250)];
  expect([told(own, true), told(own, false)]).toEqual([['2027-01 40000 1250'], ['2027-01 null 1250']]);
  // HR's own month stays one, with arrears of another month in a run of the Owner's beside it.
  const both = [row('2027-02', false, true, 18_000), row('2027-02', true, false, 2_000)];
  expect([told(both, true), told(both, false)]).toEqual([['2027-02 20000 0'], ['2027-02 18000 0']]);
});
