import { Prisma } from '@prisma/client';
import type { Employment, RosterHoliday } from '../../hr-setup/roster-day';
import { limitOf, payOf, takeDeductions } from '../month/deductions';
import { deduction, earning } from '../month/month.testing';
import { formatDay, parseDay } from '../pay-lines';
import { monthStart, monthText } from '../pay-months';
import { netOf } from './compare';
import { leaveLine, type LeaveMonth, leaveMonths, leavePay, type LeavePay, leaveQuestion, type LeaveTyped, leaveWages, type LeaveWorth, leaverDue } from './leaver';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);

describe('the day on which a last pay is due', () => {
  const holiday = (date: string, ...shopIds: string[]): RosterHoliday => ({ date: parseDay(date), name: 'Festival', allShops: !shopIds.length, shopIds });
  const due = (lastDay: string, holidays: RosterHoliday[] = [], shopId: string | null = 'main') => formatDay(leaverDue(parseDay(lastDay), 2, holidays, shopId));

  it('is the second working day after the last one, a Sunday included', () => {
    expect([due('2026-12-11'), due('2026-12-31')]).toEqual(['2026-12-13', '2027-01-02']);
  });

  it('leaves out the holidays of the home shop', () => {
    expect(due('2027-01-13', [holiday('2027-01-14')])).toBe('2027-01-16');
    expect(due('2027-01-13', [holiday('2027-01-14'), holiday('2027-01-15', 'main')])).toBe('2027-01-17');
    expect(due('2027-01-13', [holiday('2027-01-14', 'second')])).toBe('2027-01-15');
    expect(due('2027-01-13', [holiday('2027-01-14', 'main'), holiday('2027-01-15')], null)).toBe('2027-01-16');
  });
});

describe('the months that a day of leave goes by', () => {
  const months = (lastDay: string, joined: string | null) => {
    const person: Employment = { joiningDate: joined ? parseDay(joined) : null, exitDate: parseDay(lastDay), status: 'EXITED', isActive: true };
    return leaveMonths(parseDay(lastDay), person, 3).map(monthText);
  };

  it('are the three before the last one, as far as the person worked here', () => {
    expect(months('2026-12-11', '2024-03-04')).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(months('2026-12-11', null)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(months('2026-12-11', '2026-10-20')).toEqual(['2026-10', '2026-11']);
    expect(months('2027-02-10', '2024-03-04')).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('are the last month for somebody who joined in it', () => {
    expect(months('2026-12-20', '2026-12-01')).toEqual(['2026-12']);
  });
});

it('the pay that counts is without extra time, refunded bills and deductions', () => {
  const lines = [earning(18_000), earning(2_000, 'ALLOWANCE'), earning(500, 'NEVER'), { ...earning(300, 'ALLOWANCE'), kind: 'EXTRA_TIME' as const }, deduction('PF', 2_160)];
  expect(leaveWages(lines).toNumber()).toBe(20_000);
});

describe('unused leave', () => {
  const before = (...months: string[]): LeaveMonth[] => months.map((month) => ({ month: monthStart(month), pay: null }));
  const known = (month: string, pay: number): LeaveMonth => ({ month: monthStart(month), pay: D(pay) });
  const typed = (leaveDays: number | null, daysWorked: number | null = 77, payBefore: number | null = 54_000, earlierDays: number | null = null, earlierPay: number | null = null): LeaveTyped => {
    const number = (value: number | null) => (value === null ? null : D(value));
    return { leaveDays: number(leaveDays), daysWorked: number(daysWorked), payBefore: number(payBefore), earlierDays: number(earlierDays), earlierPay: number(earlierPay) };
  };
  const amount = (pay: LeavePay | null) => (pay && 'amount' in pay ? pay.amount.toFixed(2) : pay);
  const THREE = before('2026-09', '2026-10', '2026-11');

  it('is the pay of those months by the days worked in them', () => {
    expect([5, 0.5, 4.17].map((days) => amount(leavePay(typed(days), THREE)))).toEqual(['3506.49', '350.65', '2924.42']);
  });

  it('takes from the new payroll what it knows, and asks for the rest', () => {
    expect(amount(leavePay(typed(5, 77, 18_000), [...before('2026-09'), known('2026-10', 18_000), known('2026-11', 18_000)]))).toBe('3506.49');
    // Nothing is missing, so what is typed for before does not count.
    expect(leavePay(typed(5, 77, 99_999), [known('2026-10', 27_000), known('2026-11', 27_000)])).toMatchObject({ pay: D(54_000), amount: D('3506.49') });
    expect(leavePay(typed(5, 77, null), [known('2026-11', 18_000)])).toMatchObject({ amount: D('1168.83') });
  });

  it('is nothing without a day left, and then nothing else is asked', () => {
    expect(leavePay(typed(0, null, null), THREE)).toBeNull();
  });

  it('asks one thing after the other', () => {
    const question = (of: LeaveTyped, months = THREE) => { const pay = leavePay(of, months); return pay && 'missing' in pay ? leaveQuestion({ name: 'Asha Rao' }, pay, months) : null; };
    expect(question(typed(null, null, null))).toBe('Type how many days of earned leave are left. 0 when none are.');
    expect(question(typed(5, null, null))).toBe('Type on how many days Asha Rao worked from September to November 2026.');
    expect(question(typed(5, null), [known('2026-12', 6_000)])).toBe('Type on how many days Asha Rao worked in December 2026.');
    expect(question(typed(5, 77, null))).toBe('Type the pay from September to November 2026, without extra time.');
    expect(question(typed(5, 77, null), [...before('2026-09'), known('2026-10', 18_000)])).toBe('Type the pay of September 2026, without extra time.');
    // Somebody without pay in those months.
    expect(question(typed(5, 77, 0))).toBeNull();
  });

  it('goes by the last month with work for somebody who worked on no day of them', () => {
    // 18,000 x 5 / 24, whatever was paid in the months on leave.
    expect(leavePay(typed(5, 0, 54_000, 24, 18_000), THREE)).toMatchObject({ pay: D(18_000), worked: D(24), amount: D(3_750), isEarlier: true });
    // They do not count for anybody who worked.
    expect(amount(leavePay(typed(5, 77, 54_000, 24, 18_000), THREE))).toBe('3506.49');
    expect(leaveQuestion({ name: 'Asha Rao' }, { missing: 'EARLIER_DAYS' }, THREE)).toBe('Asha Rao worked on no day from September to November 2026. Type on how many days in the last month before that with work.');
    expect([leavePay(typed(5, 0, null), THREE), leavePay(typed(5, 0, null, 24), THREE)]).toEqual([{ missing: 'EARLIER_DAYS' }, { missing: 'EARLIER_PAY' }]);
    const line = leaveLine('input', leavePay(typed(5, 0, null, 24, 18_000), THREE) as LeaveWorth, THREE);
    expect(line.detail).toEqual({ of: 'LEAVE', days: '5', pay: '18000.00', worked: '24', from: null, to: null });
  });

  it('is an earning that counts for no wages and does not raise the limit of the deductions', () => {
    const line = leaveLine('input', leavePay(typed(5), THREE) as LeaveWorth, THREE);
    expect(line).toMatchObject({
      kind: 'LEAVE_PAID_OUT', source: 'INPUT', inputId: 'input', name: 'Unused leave', type: 'EARNING', wageGroup: 'NEVER', countsForPt: true, taxable: true,
      detail: { of: 'LEAVE', days: '5', pay: '54000.00', worked: '77', from: '2026-09', to: '2026-11' },
    });
    // 11 of 31 days of 18,000: PF 766, ESI 48 and professional tax 1,250 in full, then an advance of which a third of the pay is asked.
    const pay = [earning('6387.10'), line];
    const limit = limitOf(payOf(pay), 50);
    expect(limit.toFixed(2)).toBe('3193.55');
    const taken = takeDeductions(limit, 50, [766, 48, 1_250].map((full) => deduction('PF', full)), [deduction('OTHER', '2129.03')]);
    expect([taken.at(-1)!.amount.toFixed(2), D(4_000).minus(taken.at(-1)!.amount).toFixed(2), netOf([...pay, ...taken]).toFixed(2)]).toEqual(['1129.55', '2870.45', '6700.04']);
  });
});
