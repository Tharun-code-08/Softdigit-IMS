import { describe, expect, it } from 'vitest';
import type { PayLine, StructureLine } from './employee-pay-types';
import {
  dayBefore, endedSince, endingText, endPayDone, endPayProblems, endPayRequest, foldedText, lineFacts, lineOf, mayEnd, NO_PAY_TYPED, noKindText, oldPayText, payAsked, savedOf, sentPay, setPayDone, setPayProblems, setPayRequest, START_ENDING, suggestedFrom,
  wholeMonthText, WRONG_PERCENT, type PayAbout, type SetPayForm,
} from './pay-line-form';
import type { PayPart } from './pay-types';

const part = (id: string, name: string, more: Partial<PayPart> = {}): PayPart => ({ id, name, code: id.toUpperCase(), type: 'EARNING', isStatutory: false, isActive: true, ...more });
const PARTS = [
  part('basic', 'Basic pay'), part('rent', 'House rent', { calc: 'PERCENT', percentOfId: 'basic' }), part('union', 'Union fee', { type: 'DEDUCTION' }), part('pf', 'Provident fund', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' }),
];
const line = (more: Partial<StructureLine> = {}): StructureLine => ({
  id: 'l1', componentId: 'basic', unit: 'AMOUNT', amount: '18000.00', effectiveFrom: '2026-01-05T00:00:00.000Z', effectiveTo: null, payType: 'MONTHLY', state: 'CURRENT',
  component: { id: 'basic', code: 'BASIC', name: 'Basic pay', type: 'EARNING' }, ...more,
});
const ABOUT: PayAbout = { hasNew: true, parts: PARTS, lines: [line()], payType: 'MONTHLY', firstMonth: '2027-01', joiningDay: '2026-01-05', runMonth: null, today: '2026-12-25' };
const OLD: PayAbout = { ...ABOUT, hasNew: false, firstMonth: null };
const typed = (more: Partial<SetPayForm>): SetPayForm => ({ ...NO_PAY_TYPED, ...more });

describe('the first day of an amount', () => {
  const from = (lines: StructureLine[] | undefined, more: Partial<{ joiningDay: string | null; runMonth: string | null }> = {}, componentId = 'basic') => suggestedFrom(componentId, lines, { joiningDay: null, runMonth: null, today: '2026-12-25', ...more });

  it('is today where the part is paid already, and the first day of an amount that is only planned', () => {
    expect([from([line()]), from([line({ state: 'ENDED' })]), from([line({ state: 'UPCOMING', effectiveFrom: '2027-02-01T00:00:00.000Z' })])]).toEqual(['2026-12-25', '2026-12-25', '2027-02-01']);
  });

  it('is the start of the month or the joining day for a first amount, and of the month whose run led here', () => {
    expect([from([]), from([], { joiningDay: '2026-12-10' }), from([], { joiningDay: '2026-01-05' }), from([], { runMonth: '2026-08' })]).toEqual(['2026-12-01', '2026-12-10', '2026-12-01', '2026-08-01']);
  });

  it('is not suggested before the part and the lines are known', () => {
    expect([from(undefined), from([], {}, '')]).toEqual(['', '']);
    expect([dayBefore('2027-01-01T00:00:00.000Z'), dayBefore('2028-03-01')]).toEqual(['2026-12-31', '2028-02-29']);
  });
});

describe('what is typed', () => {
  it('is an amount before the new payroll, and a percentage from its first month on', () => {
    const before = payAsked(typed({ componentId: 'rent' }), ABOUT);
    expect(before).toMatchObject({ from: '2026-12-01', isPercent: false, label: 'Amount per month', hint: 'From January 2027 on it is a percentage of Basic pay.' });
    const after = payAsked(typed({ componentId: 'rent', from: '2027-01-01', amount: '7200' }), ABOUT);
    // 7,200 rupees never become 7,200 percent.
    expect(after).toMatchObject({ isPercent: true, label: 'Percentage of Basic pay', hint: undefined, amount: '' });
    expect(payAsked(typed({ componentId: 'rent', from: '2027-01-01', amount: '40', isPercent: true }), ABOUT).amount).toBe('40');
    expect(payAsked(typed({ componentId: 'rent', from: '2027-06-01' }), { ...ABOUT, firstMonth: null }).hint).toBe('The percentage of Basic pay counts only in the new payroll. Until it starts, type an amount.');
    expect(payAsked(typed({ componentId: 'rent', from: '2027-06-01' }), OLD)).toMatchObject({ isPercent: false, label: 'Amount per month', hint: undefined });
  });

  it('is per hour for somebody paid by the hour, but for a deduction of the new payroll', () => {
    const label = (componentId: string, about: PayAbout) => payAsked(typed({ componentId }), { ...about, payType: 'HOURLY' }).label;
    expect([label('basic', ABOUT), label('union', ABOUT), label('basic', OLD), label('union', OLD)]).toEqual(['Amount per hour', 'Amount per month', 'Amount per hour', 'Amount per hour']);
  });

  it('is asked for as a whole, in the words of each payroll', () => {
    const wrong = (form: Partial<SetPayForm>, about: PayAbout) => setPayProblems(payAsked(typed(form), about), form.reason ?? '', about.hasNew);
    expect(wrong({}, ABOUT)).toEqual({ componentId: 'Choose a part.', from: 'Choose the first day it is paid.', amount: 'Type the amount.', reason: 'Write why the pay changes.' });
    expect(wrong({}, OLD)).toEqual({ componentId: 'Pick a component', from: 'Choose the first day it is paid', amount: 'Type the amount' });
    expect(wrong({ componentId: 'union', amount: '0', reason: 'x' }, ABOUT)).toEqual({ amount: 'A deduction must be more than 0.' });
    expect(wrong({ componentId: 'basic', amount: '0', reason: ' ' }, ABOUT)).toEqual({ reason: 'Write why the pay changes.' });
    const percent = (amount: string) => wrong({ componentId: 'rent', from: '2027-01-01', amount, isPercent: true, reason: 'x' }, ABOUT);
    expect([percent('0'), percent('1000.01'), percent(''), percent('0.01'), percent('1000')]).toEqual([{ amount: WRONG_PERCENT }, { amount: WRONG_PERCENT }, { amount: WRONG_PERCENT }, {}, {}]);
  });
});

describe('setting pay', () => {
  const asked = (form: Partial<SetPayForm>, about = ABOUT) => payAsked(typed(form), about);

  it('sends a number, and the unit and the reason only to the new payroll', () => {
    const basic = { componentId: 'basic', amount: '21000.50' };
    const sent = sentPay(asked(basic), ' Raise ', true);
    expect(setPayRequest('e1', sent)).toEqual({ path: '/payroll/employees/e1/structure', body: { componentId: 'basic', amount: 21000.5, effectiveFrom: '2026-12-25', unit: 'AMOUNT', reason: 'Raise' } });
    expect(Object.keys(sentPay(asked(basic, OLD), 'x', false))).toEqual(['componentId', 'amount', 'effectiveFrom']);
    expect(sentPay(asked({ componentId: 'rent', from: '2027-01-01', amount: '40', isPercent: true }), 'x', true)).toMatchObject({ unit: 'PERCENT', amount: 40 });
  });

  it('says from when it counts, and why it has a last day already', () => {
    const done = (componentId: string, from: string, effectiveTo: string | null, about = ABOUT, payType: 'MONTHLY' | 'HOURLY' = 'MONTHLY') => setPayDone({ effectiveTo, payType }, asked({ componentId, from }, about), about);
    expect(done('basic', '2026-12-25', null)).toBe('Basic pay set from 25 Dec 2026');
    expect(done('basic', '2026-12-25', '2027-01-31T00:00:00.000Z')).toBe('Basic pay set from 25 Dec 2026 to 31 Jan 2027, when the next amount follows');
    expect(done('pf', '2026-12-01', '2026-12-31T00:00:00.000Z')).toBe('Provident fund set from 1 Dec 2026 to 31 Dec 2026, the last day before the new payroll');
    expect([done('basic', '2026-12-25', '2027-01-31', OLD), done('pf', '2026-12-01', '2026-12-31', OLD), done('basic', '2026-12-25', null, OLD, 'HOURLY')]).toEqual([
      'Basic pay set from 25 Dec 2026 to 31 Jan 2027, when the next amount follows', 'Provident fund set from 1 Dec 2026 to 31 Dec 2026', 'Basic pay set per hour from 25 Dec 2026',
    ]);
  });

  it('is not sent again when it was saved and only its answer got lost', () => {
    const sent = sentPay(asked({ componentId: 'basic', amount: '21000.5' }), 'x', true);
    const saved = line({ id: 'l2', amount: '21000.50', effectiveFrom: '2026-12-25T00:00:00.000Z' });
    expect(lineOf([saved, line()], [line()], sent)?.id).toBe('l2');
    // One that was there before, another amount, another day, and a percentage of the same number.
    expect([[saved], [line({ ...saved, amount: '21000.00' })], [line({ ...saved, effectiveFrom: '2026-12-24' })], [line({ ...saved, unit: 'PERCENT' })]].map((now, at) => lineOf(now, at === 0 ? [saved] : [], sent))).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('is not sent for another day when the try before was saved after all', () => {
    const before = sentPay(asked({ componentId: 'basic', amount: '20000', from: '2027-01-01' }), 'Raise', true);
    const now = { ...before, effectiveFrom: '2027-02-01' };
    const saved = line({ id: 'l2', amount: '20000.00', effectiveFrom: '2027-01-01T00:00:00.000Z' });
    expect([savedOf([line(), saved], [line()], [before], now), savedOf([line()], [line()], [before], now), savedOf([line(), saved], [line()], [before], before)]).toEqual(['ANOTHER', null, saved]);
    // The same day with another amount takes its place, so the first one is not there any more.
    const more = { ...before, amount: 21000 };
    const taken = { ...saved, id: 'l3', amount: '21000.00' };
    expect(savedOf([line(), taken], [line()], [before, more], more)).toBe(taken);
  });
});

describe('ending pay', () => {
  const ends = (more: object) => ({ ...START_ENDING, reason: 'Moved', ...more });

  it('has a last day within the line, and a reason with the new payroll', () => {
    const open = line({ effectiveTo: '2027-03-31T00:00:00.000Z' });
    expect(endPayProblems({ ...START_ENDING }, open, true)).toEqual({ lastDay: 'Choose the last day it is paid', reason: 'Write why the pay changes.' });
    expect(endPayProblems({ ...START_ENDING }, open, false)).toEqual({ lastDay: 'Choose the last day it is paid' });
    expect([endPayProblems(ends({ lastDay: '2026-01-04' }), open, true), endPayProblems(ends({ lastDay: '2027-04-01' }), open, true), endPayProblems(ends({ lastDay: '2026-01-05' }), open, true), endPayProblems(ends({ why: 'mistake' }), open, true)]).toEqual([
      { lastDay: 'It starts on 5 Jan 2026. If it should never be paid, choose "Typed by mistake".' }, { lastDay: 'It already ends on 31 Mar 2027' }, {}, {},
    ]);
  });

  it('sends the day before its start for a mistake, and the reason in the body', () => {
    expect(endPayRequest(line(), ends({ lastDay: '2027-03-31', reason: ' Moved ' }), true)).toEqual({ path: '/payroll/structure/l1/end', body: { lastDay: '2027-03-31', reason: 'Moved' } });
    expect(endPayRequest(line(), ends({ why: 'mistake', lastDay: '2027-03-31' }), true)).toMatchObject({ body: { lastDay: '2026-01-04' } });
    expect(endPayRequest(line(), ends({ lastDay: '2027-03-31' }), false)).toEqual({ method: 'DELETE', path: '/payroll/structure/l1', params: { lastDay: '2027-03-31' } });
    expect([endPayDone(ends({ lastDay: '2027-03-31' })), endPayDone(ends({ why: 'mistake' }))]).toEqual(['Pay line ends on 31 Mar 2027', 'Pay line removed; it is never paid']);
  });

  it('is not sent again when the line ends already or is gone', () => {
    const stop = ends({ lastDay: '2027-03-31' });
    const ended = line({ effectiveTo: '2027-03-31T00:00:00.000Z' });
    expect([endedSince([ended], line(), stop), endedSince([line()], line(), stop), endedSince([], line(), stop)]).toEqual(['ENDS', null, 'GONE']);
    // It had that last day before, so this says nothing about what was sent.
    expect([endedSince([ended], ended, stop), endedSince([line()], line(), ends({ why: 'mistake' }))]).toEqual([null, null]);
  });

  it('is offered for what has not ended, and for a percentage only with the new payroll', () => {
    expect([mayEnd(line(), false), mayEnd(line({ state: 'ENDED' }), true), mayEnd(line({ unit: 'PERCENT' }), false), mayEnd(line({ unit: 'PERCENT' }), true)]).toEqual([true, false, false, true]);
  });
});

it('a line says what it pays, from when, why and by whom', () => {
  const rent: PayLine = { ...line({ id: 'l2', effectiveTo: '2027-03-31T00:00:00.000Z' }), unit: 'PERCENT', amount: '40', percentOf: 'Basic pay', inRupees: '7200.00', reason: 'Raise', by: 'Meena Iyer' };
  expect(lineFacts(rent)).toEqual([['Code', 'BASIC'], ['Type', 'Earning'], ['From', '5 Jan 2026'], ['Last day', '31 Mar 2027'], ['Reason', 'Raise'], ['Entered by', 'Meena Iyer']]);
  expect(lineFacts(line())).toEqual([['Code', 'BASIC'], ['Type', 'Earning'], ['From', '5 Jan 2026'], ['Last day', 'No end']]);
  expect([endingText('Asha Rao', line()), endingText('Asha Rao', rent)]).toEqual(['Asha Rao: ₹18,000 from 5 Jan 2026', 'Asha Rao: 40% of Basic pay from 5 Jan 2026 to 31 Mar 2027']);
  expect([oldPayText(line()), oldPayText(line({ payType: 'HOURLY', amount: '90.50' })), oldPayText(line({ unit: 'PERCENT', amount: '40' }))]).toEqual(['₹18,000', '₹90.50 per hour', '40% of another part']);
});

it('a deduction says that it is one before its line is opened', () => {
  const union = line({ component: { id: 'union', code: 'UNION', name: 'Union fee', type: 'DEDUCTION' } });
  expect([foldedText(union, '₹50 a month'), foldedText(line(), '₹18,000 a month')]).toEqual(['Deduction, ₹50 a month', '₹18,000 a month']);
});

it('a whole month says what of it counts, as the server worked it out', () => {
  expect(wholeMonthText({ pay: '22000.00', wages: '14000.00', hours: null })).toBe('A full month: ₹22,000. ₹14,000 of it count for PF and ESI.');
  expect(wholeMonthText({ pay: '18720.50', wages: null, hours: 208 })).toBe('A full month of 208 hours: ₹18,720.50.');
  expect([noKindText(['HRA']), noKindText(['HRA', 'Travel'])]).toEqual(['HRA has no kind yet, so nobody can say what counts.', 'HRA and Travel have no kind yet, so nobody can say what counts.']);
});
