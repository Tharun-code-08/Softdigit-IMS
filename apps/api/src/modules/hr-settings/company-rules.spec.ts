import { RULE_KEYS, ruleOn, type RuleLine } from './company-rules';

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const line = (key: string, value: unknown, from: string): RuleLine => ({ key, value, validFrom: day(from) });

describe('the settings of HR on a day', () => {
  it('have their start values without a line', () => {
    expect(RULE_KEYS.map((key) => [key, ruleOn([], key, day('2026-12-24'))])).toEqual([['NEW_PHONE', 'FLAG'], ['HR_CONTACT', null], ['FORGOTTEN_CHECK_OUT', 'CLOSE'], ['CORRECTION_DAYS', 7], ['FACE_CHECK', 'OFF'], ['LEAVE_YEAR_START', 1], ['LEAVE_FROM', null], ['NOT_ENOUGH_LEAVE', 'UNPAID'], ['DECIDES_LEAVE', 'MANAGER'], ['DECIDES_CORRECTION', 'MANAGER'], ['DECIDES_PERMISSION', 'MANAGER'], ['PERMISSION_LIMITS', { longestMinutes: 120, perMonth: 2 }], ['UNANSWERED', { remind: 1, toHr: 2, tellOwner: 4 }], ['CLOSE_FROM', null], ['DAYS_FROM', null], ['ONE_DAY_PAY', 'MONTH_DAYS'], ['CUT_LATE', false], ['PAY_DAY', 5], ['PAYROLL_APPROVAL', 'OWNER']]);
  });

  it('a line holds from its first day until the day before the next one, in whatever order they come', () => {
    const lines = [line('NEW_PHONE', 'ACCEPT', '2027-03-01'), line('NEW_PHONE', 'ACCEPT', '2026-12-24'), line('NEW_PHONE', 'FLAG', '2027-01-15')];
    const on = (text: string) => ruleOn(lines, 'NEW_PHONE', day(text));
    expect(['2026-12-23', '2026-12-24', '2027-01-14', '2027-01-15', '2027-02-28', '2027-03-01', '2030-01-01'].map(on)).toEqual(['FLAG', 'ACCEPT', 'ACCEPT', 'FLAG', 'FLAG', 'ACCEPT', 'ACCEPT']);
  });

  it('look only at the lines of their own key', () => {
    const lines = [line('HR_CONTACT', 'u1', '2026-12-01'), line('SOMETHING_NEWER', 'ACCEPT', '2026-12-02')];
    expect(ruleOn(lines, 'NEW_PHONE', day('2026-12-24'))).toBe('FLAG');
    expect(ruleOn(lines, 'HR_CONTACT', day('2026-12-24'))).toBe('u1');
  });

  it('an empty value that was saved is not the line before it', () => {
    expect(ruleOn([line('HR_CONTACT', 'u1', '2026-12-01'), line('HR_CONTACT', null, '2026-12-20')], 'HR_CONTACT', day('2026-12-24'))).toBeNull();
  });
});
