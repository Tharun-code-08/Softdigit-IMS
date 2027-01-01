import { describe, expect, it } from 'vitest';
import { NotSentError } from '../errors';
import { refusal } from './run-fixtures';
import { endsTrial, isAboutNumbers, isTypedHere, trialAmount, trialMonth, trialMonths, trialNumbers, trialRequest, trialTotals, trialValues, typedTexts, withNumbers, type TrialPerson } from './trial-form';

const TODAY = '2026-12-26';
const sums = (net: string) => ({ gross: '18000.00', deductions: '2295.00', net });
const person = (id: string, more: Partial<TrialPerson> = {}): TrialPerson => ({ employee: { id, name: id, employeeCode: id }, employedDays: 30, takes: ['UNPAID_DAYS'], said: [], now: null, before: null, difference: null, causes: [], ...more });

describe('the months that can be tried', () => {
  it('are those before the first one of the new payroll', () => {
    expect([trialMonths(TODAY, '2026-12'), trialMonths(TODAY, '2026-10'), trialMonths(TODAY, null).length]).toEqual([['2026-10', '2026-11'], [], 15]);
  });

  it('begin with the one in the address, or else with the last one', () => {
    const months = trialMonths(TODAY, '2027-01');
    expect([trialMonth('2026-10', months, TODAY), trialMonth(undefined, months, TODAY), trialMonth('2027-05', months, TODAY), trialMonth(undefined, ['2026-10'], TODAY), trialMonth('2026-10', [], TODAY)]).toEqual(['2026-10', '2026-11', '2026-11', '2026-10', undefined]);
  });
});

describe('what is typed only here', () => {
  it('is sent for everybody, and changes nothing', () => {
    expect(trialRequest('2026-11', { e1: { UNPAID_DAYS: '2' }, e2: { HOURS: '176', FREE_DAYS: '1' }, e3: {} })).toMatchObject({
      path: '/payroll/trial', preview: true,
      body: { month: '2026-11', numbers: [{ employeeId: 'e1', kind: 'UNPAID_DAYS', number: '2' }, { employeeId: 'e2', kind: 'HOURS', number: '176' }, { employeeId: 'e2', kind: 'FREE_DAYS', number: '1' }] },
    });
  });

  it('is a number as the server reads it, and an empty field is none', () => {
    const values = { ...trialValues(), HOURS: '176.', FREE_DAYS: '', UNPAID_DAYS: '1.555' };
    expect([trialNumbers(['HOURS', 'FREE_DAYS'], values), trialNumbers(['UNPAID_DAYS'], values).problems]).toEqual([{ numbers: { HOURS: '176' }, problems: {} }, { UNPAID_DAYS: 'Type a number such as 2 or 1.5.' }]);
  });

  it('is another thing only when a number is', () => {
    const typed = { e1: { UNPAID_DAYS: '2' } };
    expect([withNumbers(typed, 'e1', { UNPAID_DAYS: '2' }), withNumbers(typed, 'e2', {})].every((now) => now === typed)).toBe(true);
    expect(withNumbers(typed, 'e1', {})).toEqual({ e1: {} });
    expect([typedTexts({ UNPAID_DAYS: '2', HOURS: '1' }), typedTexts()]).toEqual([['2 unpaid days', '1 hour'], []]);
  });

  it('puts right only what a number can', () => {
    expect([isTypedHere('HOURS_MISSING', person('1')), isTypedHere('HOURS_MISSING', person('1', { takes: [] })), isTypedHere('NOT_DECIDED', person('1'))]).toEqual([true, false, false]);
  });
});

describe('what comes out', () => {
  it('goes when the server says that somebody is not there any more, and stays when nobody could ask', () => {
    const unknown = refusal(400, 'BAD_REQUEST', 'Load the page again.', { field: 'numbers' });
    const refusals = [unknown, refusal(400, 'BAD_REQUEST', 'x', { field: 'month' }), refusal(403, 'FORBIDDEN', 'x'), refusal(404, 'NOT_FOUND', 'x'), refusal(500, 'INTERNAL', 'x'), new NotSentError('No signal')];
    expect(refusals.map(endsTrial)).toEqual([true, true, true, true, false, false]);
    expect(refusals.map(isAboutNumbers)).toEqual([true, false, false, false, false, false]);
  });

  it('compares only the people who have both', () => {
    const people = [person('1', { now: { ...sums('15705.00'), lines: [] }, before: sums('16200.00'), difference: '-495.10' }), person('2', { now: { ...sums('9000.00'), lines: [] }, before: sums('8999.80'), difference: '0.20' }), person('3', { before: sums('5000.00') })];
    const totals = { now: sums('24705.00'), before: sums('30199.80') };
    expect(trialTotals({ totals, people }).map(({ label, value, caption }) => [label, value, caption])).toEqual([
      ['Before', '₹30,199.80', 'net pay in the run of before'], ['New', '₹24,705', 'net pay in the new way'], ['Difference', '₹494.90 less', 'for 2 of 3 people'],
    ]);
    expect(trialTotals({ totals: { ...totals, before: null }, people: [person('3')] }).map(({ label }) => label)).toEqual(['New']);
  });

  it('shows a deduction with its sign', () => {
    expect([trialAmount({ type: 'DEDUCTION', amount: '2160.00' }), trialAmount({ type: 'DEDUCTION', amount: '0.00' }), trialAmount({ type: 'EARNING', amount: '18000.00' })]).toEqual(['-₹2,160', '₹0', '₹18,000']);
  });
});
