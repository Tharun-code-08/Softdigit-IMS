import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import type { PtPart } from './tax-dues';
import { fundTable, incomeTaxTable, type ListedPerson, placeTable } from './tax-lists';

const decimal = (amount: number) => new Prisma.Decimal(amount);
const person = (employeeId: string): ListedPerson => ({
  employeeId, name: employeeId.toUpperCase(), employeeCode: `EX-${employeeId}`, gender: 'Female', email: null, phone: '+910000000001', pan: 'ABCDE1234F', department: 'Sales', designation: 'Cashier',
});
const MADURAI = { id: 'm', name: 'Madurai' };
const part = (employeeId: string, tax: number, more: Partial<PtPart> = {}): PtPart =>
  ({ employeeId, isOwners: false, halfYear: parseDay('2026-10-01'), place: MADURAI, income: 108_000, tax: decimal(tax), isTaken: true, lateDay: null, ...more });
const HALF = 'October 2026 to March 2027';

it('the list of a place has each person once, with what was taken and what was not', () => {
  const parts = [part('bala', 400), part('asha', 1_250), part('bala', 290, { isTaken: false, income: null }), part('devi', 300, { place: { id: 'v', name: 'Melur' } })];
  expect(placeTable(parts, { ...MADURAI, kind: 'TOWN' }, HALF, person, 0, null)).toEqual({
    columns: ['Name', 'Employee number', 'Designation', 'Place', 'Half-year', 'Income of half a year', 'Tax'],
    rows: [['ASHA', 'EX-asha', 'Cashier', 'Madurai', HALF, 108_000, 1_250], ['BALA', 'EX-bala', 'Cashier', 'Madurai', HALF, 108_000, 690]],
  });
});

it('the list of the half-year in which the new payroll began says what is not in it', () => {
  const { rows } = placeTable([part('asha', 1_250)], { ...MADURAI, kind: 'TOWN' }, HALF, person, 1, parseDay('2027-01-01'));
  expect(rows.slice(1).map(([first]) => first)).toEqual([expect.stringMatching(/^1 person is in the Owner's run/), 'Tax that was taken before January 2027 is not in this amount.']);
});

it('Chennai gets its nine columns', () => {
  const { columns, rows } = placeTable([part('asha', 1_250)], { ...MADURAI, kind: 'CHENNAI' }, HALF, person, 0, null);
  expect(columns).toEqual(['Name', 'Employee ID', 'Gender', 'Email', 'Mobile', 'PAN', 'Department', 'Designation', 'Half-yearly gross']);
  expect(rows).toEqual([['ASHA', 'EX-asha', 'Female', '', '+910000000001', 'ABCDE1234F', 'Sales', 'Cashier', 108_000]]);
});

it('the list for the welfare fund has the four counts, and who is left out and why', () => {
  const counts = { total: 7, leftOut: 2, notRecovered: 1, recovered: 4, leftOutPeople: [{ employeeId: 'geeta', reason: 'APPRENTICE' as const }, { employeeId: 'farid', reason: 'MANAGER' as const }] };
  expect(fundTable(counts, [{ employeeId: 'devi', why: 'Not paid through payroll' }], person, 0).rows).toEqual([
    ['Employees on the last day', 7, '', ''], ['Left out of the fund', 2, '', ''], ['Share not taken from the pay', 1, '', ''], ['Share taken from the pay', 4, '', ''],
    ['Left out: FARID', '', 'EX-farid', 'Mainly in management'], ['Left out: GEETA', '', 'EX-geeta', 'Apprentice'],
    ['Not in the amount: DEVI', '', 'EX-devi', 'Not paid through payroll'],
  ]);
});

it('the list of income tax has a row for each person and salary month, and says who is not in it', () => {
  const { rows } = incomeTaxTable([{ employeeId: 'asha', month: 'December 2026', pay: decimal(120_000), tax: decimal(9_000) }], person, 1);
  expect(rows).toEqual([
    ['ASHA', 'EX-asha', 'ABCDE1234F', 'December 2026', 120_000, 9_000],
    ["1 person is in the Owner's run and not in this list. Only the Owner sees this pay.", '', '', '', '', ''],
  ]);
});
