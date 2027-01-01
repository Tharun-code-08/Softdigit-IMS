import { describe, expect, it } from 'vitest';
import { actionText, changeText } from './history-text';

describe('a line of the history in words', () => {
  it('says that joiners and leavers were exported, for which days and how many people', () => {
    expect(actionText('STAFF_EXPORTED')).toBe('Joiners and leavers exported');
    const changes = [{ field: 'period', from: null, to: '2026-12-01 to 2026-12-24' }, { field: 'employeeCount', from: null, to: '3' }];
    expect(changes.map((change) => changeText(change, 'STAFF_EXPORTED'))).toEqual(['Period: 1 Dec 2026 to 24 Dec 2026', 'Employee count: 3']);
  });

  it('leaves the month of a payroll run as it is', () => {
    expect(changeText({ field: 'period', from: null, to: '2026-12' }, 'RUN_EXPORTED')).toBe('Period: 2026-12');
  });

  const said = (action: string, ...changes: [field: string, from: string | null, to: string | null][]) => [actionText(action), ...changes.map(([field, from, to]) => changeText({ field, from, to }, action))];

  it('says who said yes to a change that waited, and what was asked for and refused', () => {
    expect(said('PAY_CHANGE_ASKED', ['amount', null, '20000.00'])).toEqual(['Pay change waits for the Owner', 'Amount: 20000.00']);
    expect(said('PAY_SET', ['confirmedBy', null, 'Suganya'])).toEqual(['Pay line set', 'The Owner who said yes: Suganya']);
    expect(actionText('BANK_CHANGE_TAKEN_BACK')).toBe('Bank account that was waiting taken back');
    expect(['PAY_CHANGE_REFUSED', 'BANK_CHANGE_ASKED', 'BANK_CHANGE_REFUSED'].map(actionText)).toEqual(['Pay change refused by the Owner', 'Bank account waits for the Owner', 'Bank account refused by the Owner']);
  });

  it('names the opening totals, and why somebody is free from professional tax', () => {
    expect(said('PAY_OPENING_SET', ['firstMonth', null, '2027-01'], ['pay', null, '162000.00'], ['payWithoutBonus', null, '150000.00'], ['incomeTax', null, '0.00'], ['ptFirstHalf', '690.00', null], ['ptSecondHalf', null, '0.00'], ['lastYearPay', null, '114000.00'])).toEqual([
      'Opening totals entered', 'First month: January 2027', 'Salary from April to the month before: 162000.00', 'Of it without bonus and gratuity: 150000.00', 'Income tax taken from it: 0.00',
      'Professional tax, April to September: 690.00 → empty', 'Professional tax, October to March: 0.00', 'Salary of the tax year before: 114000.00',
    ]);
    expect(said('PERSON_FACTS_SET', ['ptFreeReason', null, 'By the rule'])[1]).toBe('Why free from professional tax: By the rule');
  });

  it('writes the days and amounts of what is paid to an authority as the pages do', () => {
    expect(said('PAY_DUE_MOVED', ['due', null, 'PF'], ['dueMonth', null, '2026-12'], ['dueOn', '2027-01-15', '2027-01-25'])).toEqual(['Last day of a due changed', 'Due: PF', 'Salary month: December 2026', 'Last day: 15 Jan 2027 → 25 Jan 2027']);
    expect(said('PAY_DUE_PAID', ['amount', null, '5000.00'], ['interest', null, '12.50'], ['paymentDate', null, '2027-01-05'])).toEqual(['Payment of a due entered', 'Amount: ₹5,000', 'Interest: ₹12.50', 'Payment date: 5 Jan 2027']);
    expect(said('PAY_DUE_PAYMENT_TAKEN_BACK', ['amount', null, '5000.00'], ['challan', null, 'CH-1'])).toEqual(['Payment of a due taken back', 'Amount: ₹5,000', 'Challan number: CH-1']);
    expect(said('PAY_DUE_FILE_MADE', ['dueFile', null, 'ARREARS'])).toEqual(['File for PF made', 'File: Of arrears']);
    expect(said('PAY_DUE_FILE_APPROVED', ['approvedOn', null, '2027-01-12'])).toEqual(['Approval of a return for PF', 'Approved on: 12 Jan 2027']);
    expect(said('PAY_DUE_FILE_APPROVED', ['approvedOn', '2027-01-12', null])[1]).toBe('Not approved any more. It was approved on 12 Jan 2027');
  });

  it('names the half-year, the year or the month of the payment that a tax is for', () => {
    expect(said('PAY_DUE_PAID', ['due', null, 'PROFESSIONAL_TAX'], ['dueHalfYear', null, '2026-10'], ['amount', null, '1940.00'])).toEqual(['Payment of a due entered', 'Due: Professional tax', 'Half-year: October 2026 to March 2027', 'Amount: ₹1,940']);
    expect(said('PAY_DUE_LIST_MADE', ['due', null, 'WELFARE_FUND'], ['dueYear', null, '2026-12'])).toEqual(['List for a due made', 'Due: Welfare fund', 'Year: 2026']);
    expect(said('PAY_DUE_MOVED', ['due', null, 'INCOME_TAX'], ['duePaidIn', null, '2027-01']).slice(1)).toEqual(['Due: Income tax', 'Paid in: January 2027']);
  });

  it('writes the times of a day by the clocks of the company, as the server sends them', () => {
    expect(said('DAYS_CORRECTED', ['date', null, '2026-12-24'], ['checkIn', '2026-12-24 08:58', '2026-12-24 08:30'], ['minutes', null, '90'])).toEqual([
      'Attendance corrected', 'Date: 24 Dec 2026', 'Check-in: 24 Dec 2026, 08:58 → 24 Dec 2026, 08:30', 'Confirmed: 1 h 30 min',
    ]);
  });

  it('shows a value that is written in another way as it is, and spells out what it has no words for', () => {
    expect(said('DAYS_CORRECTED', ['checkIn', null, 'soon'], ['lastDay', null, '2026-13-45'])).toEqual(['Attendance corrected', 'Check-in: soon', 'Last day: 2026-13-45']);
    expect(said('HOME_OFFICE_SET', ['homeOffice', 'no', null])).toEqual(['Home office set', 'Home office: no → empty']);
  });

  it('says in words whether changes of pay wait', () => {
    expect(said('SETTING_SET', ['setting', null, 'PAYROLL_APPROVAL'], ['value', 'OWNER', 'OWNER_ALL'])).toEqual([
      'Setting changed', 'Setting: Who approves payroll', 'Value: The Owner → The Owner, and changes wait for the Owner',
    ]);
  });
});
