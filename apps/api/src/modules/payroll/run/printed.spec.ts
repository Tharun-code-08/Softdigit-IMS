import type { AccountLine } from '../../employees/bank-accounts';
import { by, leaveFrom, leaveType, line as leaveLine, opening, person as leavePerson, rules } from '../../hr-leave/leave.testing';
import { earning, january, numberOf, PARTS, personWith } from '../month/month.testing';
import { payMonth } from '../month-pay';
import { pricedLines } from '../pay-amounts';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { type PrintedPerson, printedOf } from './printed';
import { basic, HOURLY, slipOf } from './slips.testing';

const COMPANY = { name: 'Rao Stores', parts: PARTS };
const PAY_DAY = parseDay('2027-02-05');
const LAST_DAY = parseDay('2027-01-20');

const account = (more: Partial<AccountLine>): AccountLine => ({
  id: 'account', way: 'BANK', validFrom: null, holder: 'Asha', ifsc: null, upiId: null, sealed: { hint: '2222', kekId: 'k1', wrappedKey: 'wrapped', ciphertext: 'sealed' },
  applied: true, enteredAt: parseDay('2026-12-25'), ...more,
});
const upi = (more: Partial<AccountLine> = {}) => account({ id: 'upi', way: 'UPI', holder: null, sealed: null, upiId: 'asha@bank', ...more });

/** Asha, who works here until 20 January, but for what is given. */
const asha = (more: Partial<PrintedPerson> = {}): PrintedPerson => ({
  name: 'Asha Rao', employeeCode: 'E-1', fatherOrHusband: 'FATHER', fatherOrHusbandName: 'Mohan Rao', joiningDate: parseDay('2024-03-04'), exitDate: LAST_DAY,
  jobLines: [{ validFrom: null, designation: 'Cashier', department: 'Sales' }], homeShops: [{ validFrom: null, shopId: 'main', shop: 'Main shop' }], pay: pricedLines([basic()]), accounts: [account({})],
  uanEnding: '6789', esiEnding: '4321', leave: null, ...more,
});
const UNTIL_20 = slipOf(personWith([basic()], [numberOf('UNPAID_DAYS', 2)], { exitDate: LAST_DAY }), january);
const printed = (more: Partial<PrintedPerson> = {}, lines = UNTIL_20) => printedOf(asha(more), COMPANY, lines, january, PAY_DAY);

describe('what is printed on a payslip', () => {
  it('is texts, numbers and nothing else', () => {
    const all = printed();
    expect(all).toEqual({
      company: 'Rao Stores', name: 'Asha Rao', employeeCode: 'E-1', fatherOrHusband: { name: 'Mohan Rao', is: 'FATHER' }, designation: 'Cashier', department: 'Sales', shop: 'Main shop', shopId: 'main',
      joined: '2024-03-04', lastDay: '2027-01-20', days: { month: 31, employed: 20, unpaid: '2', hours: null }, rates: [{ name: 'Basic pay', amount: '18000.00', per: 'MONTH' }],
      account: { way: 'BANK', ending: '2222' }, uanEnding: '6789', esiEnding: '4321', leave: null,
    });
    expect(JSON.parse(JSON.stringify(all))).toEqual(all);
  });

  it('is the job, the shop and the pay of the last day in the month', () => {
    const [before, last, after] = ['2027-01-10', '2027-01-20', '2027-01-21'].map(parseDay);
    const jobLines = [
      { validFrom: null, designation: 'Helper', department: null }, { validFrom: before, designation: 'Cashier', department: 'Sales' },
      { validFrom: last, designation: 'Head cashier', department: 'Front' }, { validFrom: after, designation: 'Manager', department: 'Office' },
    ];
    const homeShops = [{ validFrom: null, shopId: '1', shop: 'First' }, { validFrom: last, shopId: '2', shop: 'Second' }, { validFrom: after, shopId: '3', shop: 'Third' }];
    const pay = pricedLines([entry('basic', 18_000, '2026-01-01'), entry('basic', 20_000, '2027-01-20'), entry('rent', 40, '2026-01-01', { unit: 'PERCENT' }), entry('union', 100, '2026-01-01')]);
    expect(printed({ jobLines, homeShops, pay })).toMatchObject({
      designation: 'Head cashier', department: 'Front', shop: 'Second', shopId: '2', rates: [{ name: 'Basic pay', amount: '20000.00', per: 'MONTH' }, { name: 'House rent', amount: '8000.00', per: 'MONTH' }],
    });
  });

  it('is a last day in a later month too, and nothing for what nobody has entered', () => {
    const none = { fatherOrHusbandName: null, joiningDate: null, jobLines: [{ validFrom: null, designation: null, department: null }], homeShops: [], accounts: [], uanEnding: null, esiEnding: null };
    expect(printed({ ...none, exitDate: parseDay('2027-03-31') })).toMatchObject({
      fatherOrHusband: null, designation: null, department: null, shop: null, shopId: null, joined: null, lastDay: '2027-03-31', account: null, uanEnding: null, esiEnding: null,
    });
    expect(printed({ exitDate: null, fatherOrHusband: null })).toMatchObject({ lastDay: null, fatherOrHusband: { name: 'Mohan Rao', is: null } });
  });

  it('is the hours that the pay was worked out with', () => {
    const daysOf = (...of: Parameters<typeof personWith>) => printed({}, slipOf(personWith(...of), january)).days;
    expect(daysOf([entry('basic', 90, '2026-01-01', HOURLY)], [numberOf('HOURS', 176.5)], HOURLY)).toEqual({ month: 31, employed: 31, unpaid: '0', hours: '176.5' });
    expect(daysOf([basic()], [numberOf('HOURS', 200), numberOf('EXTRA_HOURS', 4)])).toEqual({ month: 31, employed: 31, unpaid: '0', hours: '200' });
    expect(printed({ pay: pricedLines([entry('basic', 90, '2026-01-01', HOURLY)]) }).rates).toEqual([{ name: 'Basic pay', amount: '90.00', per: 'HOUR' }]);
  });

  it('is the end of the account that counts on the day of the pay, and no part of a UPI ID', () => {
    const next = account({ id: 'next', validFrom: PAY_DAY, sealed: { hint: '4444', kekId: 'k1', wrappedKey: 'wrapped', ciphertext: 'other' } });
    expect(printed({ accounts: [account({}), next, upi()] }).account).toEqual({ way: 'BANK', ending: '4444' });
    expect(printed({ accounts: [account({}), { ...next, validFrom: parseDay('2027-02-06') }] }).account).toEqual({ way: 'BANK', ending: '2222' });
    expect(printed({ accounts: [upi()] }).account).toEqual({ way: 'UPI', ending: null });
  });
});

describe('the leave on a payslip', () => {
  const byHand = rules({ credit: 'NONE', days: 0 });
  const [casual, maternity] = [leaveType({}, byHand), leaveType({ id: 'maternity', kind: 'MATERNITY', name: 'Maternity leave' }, byHand)];
  const lines = [
    opening('2027-01-01', 10), leaveLine('2027-01-12', 'TAKEN', -2), leaveLine('2027-01-13', 'RETURNED', 0.5), leaveLine('2027-01-14', 'TAKEN', -1, by(maternity)), leaveLine('2027-01-25', 'TAKEN', -1),
  ];
  const leave = { person: leavePerson({ lines }), types: [casual, maternity], start: leaveFrom('2027-01-01') };

  it('is what was taken in the month until the last day, and what is left then', () => {
    expect(printed({ leave }).leave).toEqual([{ name: 'Casual leave', taken: 1.5, left: 8.5 }, { name: 'Maternity leave', taken: 1, left: null }]);
  });

  it('has nothing of the month before in it', () => {
    const february = payMonth(2027, 2);
    const slip = slipOf(personWith([basic()]), february);
    const { leave: now } = printedOf(asha({ exitDate: null, leave }), COMPANY, slip, february, parseDay('2027-03-05'));
    expect(now).toEqual([{ name: 'Casual leave', taken: 0, left: 7.5 }, { name: 'Maternity leave', taken: 0, left: null }]);
  });

  it('has no earned leave left that the same payslip pays', () => {
    const earned = leaveType({ id: 'earned', kind: 'EARNED', name: 'Earned leave' }, byHand);
    const theirs = { ...leave, person: leavePerson({ lines: [{ ...opening('2027-01-01', 5), typeId: 'earned' }] }), types: [earned] };
    const paidOut = { ...earning(3_506.49), kind: 'LEAVE_PAID_OUT' as const, name: 'Unused leave', detail: { of: 'LEAVE' as const, days: '5', pay: '54000.00', worked: '77', from: '2026-10', to: '2026-12' } };
    expect(printed({ leave: theirs }).leave).toEqual([{ name: 'Earned leave', taken: 0, left: 5 }]);
    expect(printed({ leave: theirs }, [...UNTIL_20, paidOut]).leave).toEqual([{ name: 'Earned leave', taken: 0, left: 0 }]);
  });

  it('is not there while leave has not begun', () => {
    expect(printed({ leave: { ...leave, start: leaveFrom('2027-02-01') } }).leave).toBeNull();
  });
});

it('a payslip with nothing but arrears counts no days and names no agreed pay', () => {
  const arrears = { ...earning(2_000), kind: 'ARREARS' as const, name: 'Arrears for December 2026' };
  expect(printedOf(asha({}), COMPANY, [arrears], january, PAY_DAY)).toMatchObject({ name: 'Asha Rao', days: null, rates: [] });
});
