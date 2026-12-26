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

  it('says in words whether changes of pay wait', () => {
    expect(said('SETTING_SET', ['setting', null, 'PAYROLL_APPROVAL'], ['value', 'OWNER', 'OWNER_ALL'])).toEqual([
      'Setting changed', 'Setting: Changes of pay and accounts', 'Value: They count at once, and the Owner is told → They wait until the Owner says yes',
    ]);
  });
});
