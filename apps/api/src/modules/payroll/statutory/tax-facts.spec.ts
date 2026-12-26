import { Prisma } from '@prisma/client';
import { monthStart, monthText } from '../pay-months';
import { finishedTaxOf } from './tax-facts';

const D = (amount: number) => new Prisma.Decimal(amount);
type Row = Parameters<typeof finishedTaxOf>[0][number];
const row = (month: string, ofOwner: boolean, ptIncome: number, tax = 0, more: Partial<Row> = {}): Row =>
  ({ month: monthStart(month), ofOwner, isDraft: false, holds: true, isLater: false, ptIncome: D(ptIncome), taxablePay: D(ptIncome), tax: D(tax), taxBefore: D(0), ...more });
/** "2027-01 18000 1250": the pay that counts, and the tax, with whose it is. */
const told = (rows: Row[], isOwners: boolean) => finishedTaxOf(rows, isOwners).map(({ month, ptIncome, tax, ofOwner, isDraft }) => [monthText(month), ptIncome, tax, ofOwner && 'Owner', isDraft && 'draft'].filter((word) => word !== false).join(' '));
const ONLY_ARREARS = { holds: false };

it('a month is finished once some payslip has the pay of it, and not by arrears alone', () => {
  expect(told([row('2027-01', false, 18_000, 1_250), row('2027-02', false, 2_000, 0, ONLY_ARREARS)], false)).toEqual(['2027-01 18000 1250']);
  // Nor by those in a draft of the Owner's.
  expect(told([row('2027-02', true, 2_000, 0, { ...ONLY_ARREARS, isDraft: true })], false)).toEqual([]);
});

it('a month in a run of the Owner\'s has a mark for HR, and arrears beside the pay that HR has are told to the Owner alone', () => {
  const own = [row('2027-01', true, 40_000, 1_250)];
  expect([told(own, true), told(own, false)]).toEqual([['2027-01 40000 1250'], ['2027-01 40000 1250 Owner']]);
  const both = [row('2027-02', false, 18_000), row('2027-02', true, 2_000, 0, ONLY_ARREARS)];
  expect([told(both, true), told(both, false)]).toEqual([['2027-02 20000 0'], ['2027-02 18000 0']]);
});

it('what a run of the Owner\'s took counts for HR as a draft and when it was sent later as well, and among runs of one kind neither does', () => {
  const [draft, later] = [row('2027-01', true, 40_000, 1_250, { isDraft: true }), row('2027-01', true, 40_000, 1_250, { isLater: true })];
  expect([told([draft], false), told([later], false)]).toEqual([['2027-01 40000 1250 Owner draft'], ['2027-01 40000 1250 Owner']]);
  expect([told([draft], true), told([later], true), told([row('2027-01', false, 18_000, 1_250, { isLater: true })], false)]).toEqual([[], [], []]);
});
