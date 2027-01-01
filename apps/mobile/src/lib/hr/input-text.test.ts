import { describe, expect, it } from 'vitest';
import { closedFacts, closedText, correctionText, extrasText, helpText, mayTypeNow, maternityText, moneyName, moneyText, needsLeaverRun, notPaidText, reasonHelp, typedText, untimedText, type InputRun } from './input-text';
import type { ClosedDays, InputPerson } from './input-types';
import { inputPerson, PER_MONTH, typedInput } from './run-fixtures';

const CLOSED: ClosedDays = { openDays: 0, untimedDays: 0, unpaidDays: 1.5, missedMinutes: 45, normalMinutes: 10_560, permissionMinutes: 60, extraMinutes: 90, holidaysWorked: 1, isAbsent: false };

describe('what something typed is called', () => {
  it('by its part, its number, or what it is', () => {
    const bonus = typedInput('a', 'EARNING', { component: { id: 'c1', name: 'Festival bonus' }, amount: '5000.00' });
    expect(typedText([typedInput('b', 'UNPAID_DAYS', { number: '2' }), bonus, typedInput('c', 'HOLD'), typedInput('d', 'PF_MISSED', { missedMonth: '2026-11' })])).toBe('2 unpaid days · Festival bonus ₹5,000 · Salary held · PF of November 2026');
    expect([moneyName(typedInput('e', 'FREE_DAYS', { number: '1' })), moneyName({ kind: 'ARREARS_BY_HAND' }), moneyName({ kind: 'COURT_ORDER' }), moneyName({ kind: 'PF_MISSED', missedMonth: null })]).toEqual(['1 free day', 'Arrears', 'Court order', 'PF of an earlier month']);
  });

  it('with who pays missed PF', () => {
    expect([moneyText({ kind: 'PF_MISSED', paidBy: 'EMPLOYEE', consentReference: 'C-7' }), moneyText({ kind: 'PF_MISSED', paidBy: 'COMPANY' }), moneyText({ kind: 'DEDUCTION' }), moneyText({ kind: 'HOLD' })]).toEqual([
      'Paid by the employee, with the consent C-7', 'Paid by the company', 'Deduction', 'The payslip is made as usual. The money waits until somebody releases it.',
    ]);
  });
});

describe('what can be typed now', () => {
  it('goes by how far the month of the person is, and not by the run alone', () => {
    const may = (state: 'OPEN' | 'NOT_PAID' | 'IN_REVIEW' | 'APPROVED' | undefined, isClosed: boolean, mayType = true) => mayTypeNow({ mayType, state }, isClosed);
    expect([may('OPEN', false), may('NOT_PAID', true), may('IN_REVIEW', false), may('APPROVED', true), may(undefined, true), may(undefined, false), may('OPEN', false, false)]).toEqual(['ALL', 'ALL', 'NOTHING', 'NUMBERS', 'NOTHING', 'ALL', 'NOTHING']);
  });

  it('needs a leaver run only when no monthly run takes the month any more', () => {
    expect([needsLeaverRun({ lastDay: '2027-01-15', inMonthlyRun: false }), needsLeaverRun({ lastDay: '2027-01-15', inMonthlyRun: true }), needsLeaverRun({ lastDay: null })]).toEqual([true, false, false]);
  });
});

describe('the days of attendance', () => {
  it('in one line and each with its name', () => {
    expect(closedText(CLOSED)).toBe('176 h worked, 1.5 unpaid days, 45 minutes not paid, 1 h 30 min extra time, 1 holiday worked');
    expect([closedText({ ...CLOSED, openDays: 1 }), closedText({ ...CLOSED, openDays: 3 })]).toEqual(['1 day is not closed yet', '3 days are not closed yet']);
    expect(closedFacts(CLOSED).map(({ value }) => value)).toEqual([1.5, '45 minutes', '176 h', '1 h', '1 h 30 min', 1]);
    expect([untimedText(1), untimedText(8)]).toEqual(['1 working day was before attendance began', '8 working days were before attendance began']);
  });

  it('with maternity leave say who pays', () => {
    expect([maternityText(null), maternityText('ESI')]).toEqual(['Nobody has said yet who pays these days.', 'ESI pays.']);
  });
});

describe('the help of a field', () => {
  const person = inputPerson('1', 'Asha Rao');

  it('says on which days the extras count', () => {
    const days = (...withoutExtras: { from: string; to: string }[]) => extrasText({ withoutExtras }, '2027-01');
    expect([days(), days({ from: '2027-01-16', to: '2027-01-31' }), days({ from: '2027-01-01', to: '2027-01-15' }), days({ from: '2027-01-10', to: '2027-01-12' })]).toEqual(['', 'Only for the days before 16 January 2027.', 'Only for the days from 16 January 2027 on.', 'Not for 10 to 12 Jan.']);
  });

  it('is another one for somebody who is paid per hour', () => {
    expect(helpText('HOURS', person, '2027-01')).toMatch(/^Only needed with extra hours\./);
    expect(helpText('HOURS', { ...person, takes: ['HOURS', 'EXTRA_HOURS', 'FREE_DAYS'] }, '2027-01')).toBe('Hours worked and paid permission, without extra hours. Type 0 when there were none.');
    expect(helpText('HOLIDAYS_WORKED', { ...person, takes: ['HOURS', 'HOLIDAYS_WORKED'] }, '2027-01')).toContain('Counts as 8 hours.');
    expect(helpText('HOLIDAYS_WORKED', person, '2027-01')).not.toContain('Counts as 8 hours.');
  });

  it('asks only about the days before attendance began once the days come from there', () => {
    const closed = { ...person, takes: PER_MONTH.slice(0, 2), closed: { ...CLOSED, untimedDays: 8 } };
    expect([helpText('HOURS', closed, '2027-01'), helpText('UNPAID_DAYS', closed, '2027-01')]).toEqual([
      'Hours worked on the 8 working days before attendance began. Type 0 when there were none.', 'Whole or half days of the 8 working days before attendance began. Leave it empty when there were none.',
    ]);
    expect(helpText('FREE_DAYS', person, '2027-01')).toBe('This does not count for this person any more. Empty the field to take it out.');
  });
});

describe('a month that is paid, or that its run left out', () => {
  const draft = (type: InputRun['type']): InputRun => ({ type, isOwn: false, isClosed: false });
  const left = { lastDay: '2027-01-15', inMonthlyRun: false };

  it('says which run settles the difference', () => {
    const last = (person: Partial<InputPerson>, run: InputRun) => correctionText(person, run).replace('A number that you put right here does not change that payslip. ', '');
    expect([last({}, draft('MONTHLY')), last({}, { ...draft('MONTHLY'), isOwn: true }), last(left, draft('MONTHLY')), last(left, draft('LEAVER')), last({}, draft('EXTRA')), last(left, { ...draft('LEAVER'), isClosed: true })]).toEqual([
      'A later monthly run of this person takes the difference, as arrears or as overpaid pay.', 'A later run of your own pays what was too little. It takes back what was too much only while the pay is hidden.', 'The next leaver run settles the difference.',
      'This run settles the difference.', 'This run pays what was too little. What was too much stays open for a later run.', 'The next leaver run settles the difference.',
    ]);
    // What no run takes back has words of its own, and nothing may contradict them.
    expect(correctionText({ closed: CLOSED, collectOutside: '600.00' }, draft('MONTHLY'))).toBe('A paid day that you change under Month close does not change that payslip.');
  });

  it('says which run pays it', () => {
    expect([notPaidText({}, draft('MONTHLY')), notPaidText(left, draft('MONTHLY')), notPaidText(left, draft('LEAVER')), notPaidText({}, { ...draft('EXTRA'), isClosed: true })]).toEqual([
      'It is still open. A later run pays it.', 'It is still open. The next leaver run pays it.', 'It is still open, and this run pays it.', 'It is still open. A later run pays it.',
    ]);
  });
});

it('the reason asks for what the kind needs', () => {
  expect([reasonHelp('ARREARS_BY_HAND', '2027-01', false), reasonHelp('DEDUCTION', '2027-01', true), reasonHelp('EARNING', '2027-01', false)]).toEqual(['For months before January 2027. Say in the reason which ones.', 'Write what was damaged, and what the person said about it.', 'Everybody who sees pay can read it.']);
  expect(reasonHelp('COURT_ORDER', '2027-01', false)).toContain('the number of the order');
});
