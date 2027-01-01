import { describe, expect, it } from 'vitest';
import type { HalfYearTax } from './employee-pay-types';
import { asksAboutRest, confirmTaxRequest, confirmTaxText, decidedText, laterOptions, takeBackTaxRequest, taxAmounts, taxFormOf, taxLinkText, taxProblems, taxReasonHelp, taxRequest, taxSteps, taxTitle, takenText, type TaxForm, type TaxOpenFor } from './tax-text';

const TODAY = '2027-01-25';
const BANDS: HalfYearTax['amounts'] = [{ upTo: 21_000, amount: 0 }, { upTo: 30_000, amount: 180 }, { upTo: 45_000, amount: 425 }, { upTo: 60_000, amount: 930 }, { upTo: 75_000, amount: 1_250 }, { upTo: null, amount: 1_250 }];
const half = (more: Partial<HalfYearTax> = {}): HalfYearTax => ({
  halfYear: '2026-10-01', dueWith: '2027-01', takenWith: '2027-01', link: null, place: 'Madurai', income: 108_000, amount: 1_250, proposal: null, chosen: false, open: null, why: 'By the rule of Madurai.', taken: '0.00', laterMonths: ['2027-02', '2027-03'],
  notBefore: null, canTakeBack: more.by != null, outdated: null, reason: null, by: null, at: null, amounts: BANDS, ...more,
});
const proposed = half({ amount: null, proposal: 930, open: 'CONFIRM' });
const settled = half({ settled: true, ownTook: '1250.00', amount: 1_400, taken: '1250.00', takenWith: null, dueWith: '2027-02', laterMonths: ['2027-03'], amounts: [...BANDS.slice(0, 5), { upTo: null, amount: 1_400 }] });
const SENDING = { employeeId: 'e1', version: 3, month: '' };
const moved = { notBefore: '2027-02', takenWith: '2027-02', by: 'Meena Iyer', at: '2027-01-20T06:00:00.000Z', reason: 'Little pay' };

describe('what a half-year says', () => {
  it('names its amount, what is proposed, or that somebody has to decide', () => {
    expect([half(), proposed, half({ amount: null }), half({ amount: null, settled: true })].map(taxTitle)).toEqual([
      'October 2026 to March 2027: ₹1,250', 'October 2026 to March 2027: ₹930 is proposed', 'October 2026 to March 2027: please decide', 'October 2026 to March 2027',
    ]);
  });

  it.each<[string, Partial<HalfYearTax>, string]>([
    ['nothing so far', {}, 'Taken: ₹0. It comes with the pay of January 2027.'],
    ['all of it', { taken: '1250.00', takenWith: null }, 'Taken: ₹1,250.'],
    ['a part, and no more', { taken: '1190.00', takenWith: null }, 'Taken: ₹1,190. Nothing more is taken.'],
    ['moved', moved, 'Taken: ₹0. Moved to February 2027.'],
    ['moved after the last pay', { notBefore: '2027-03', takenWith: null, laterMonths: [] }, 'Taken: ₹0. Moved to March 2027, after the last pay.'],
    ['a month that is the one it is due with by now', { notBefore: '2027-04', takenWith: '2027-04', laterMonths: ['2027-05'] }, 'Taken: ₹0. It comes with the pay of April 2027.'],
    ['moved without an amount', { amount: null, notBefore: '2027-03' }, 'Moved to March 2027.'],
    ['nothing to take', { amount: 0 }, ''],
    ['nobody has said', { taken: null }, ''],
  ])('how much was taken: %s', (_, more, text) => {
    expect(takenText(half(more), TODAY)).toBe(text);
  });

  it('tells the Owner that a rest is taken only for an amount they choose', () => {
    expect([settled, { ...settled, amount: null }, { ...settled, amount: 1_250 }, { ...settled, chosen: true, takenWith: '2027-02' }].map((of) => takenText(of, TODAY))).toEqual([
      'Taken: ₹1,250. The rest of ₹150 is taken only when you choose the amount.', 'Taken: ₹1,250. More is taken only when you choose the amount.', 'Taken: ₹1,250.', 'Taken: ₹1,250. It comes with the pay of February 2027.',
    ]);
  });

  it('says who decided, and for another amount', () => {
    expect([decidedText(half(moved)), decidedText(half({ ...moved, outdated: 830 })), decidedText(half())]).toEqual(['Decided by Meena Iyer on 20 Jan 2027', 'Decided before, for another amount, by Meena Iyer on 20 Jan 2027', null]);
    expect(['/hr/payroll/setup?month=2027-01', '/hr/payroll/runs/2027-03', '/hr/payroll/opening'].map(taxLinkText)).toEqual(['Open Pay setup', 'Open the run', 'Open opening totals']);
  });
});

it.each<[string, HalfYearTax, Partial<ReturnType<typeof taxSteps>>]>([
  ['the rule of a town', half(), { canWait: true }],
  ['all of it taken', half({ taken: '1250.00', takenWith: null }), {}],
  ['a proposal', proposed, { confirm: 'Confirm ₹930', choose: 'Choose another amount' }],
  ['somebody who joined later', half({ open: 'JOINED_LATER', amount: null }), { choose: 'Choose the amount' }],
  ['what was taken is not said', half({ open: 'NOT_SAID', taken: null }), { canWait: true }],
  ['a place without amounts', half({ open: 'PLACE', amount: null, place: null, amounts: [], canTakeBack: true }), {}],
  ['a choice', half({ ...moved, chosen: true }), { choose: 'Choose another amount', canWait: true, canTakeBack: true }],
  ['a half-year of the Owner', settled, { choose: 'Choose another amount' }],
  ['a proposal above what the own run took', { ...proposed, taken: '690.00', ownTook: '690.00' }, { choose: 'Choose the amount' }],
  ['a proposal that the own run took', { ...proposed, taken: '930.00', ownTook: '930.00' }, { confirm: 'Confirm ₹930', choose: 'Choose another amount' }],
])('what can be done with %s', (_, of, steps) => {
  expect(taxSteps(of)).toEqual({ confirm: null, choose: null, canWait: false, canTakeBack: false, ...steps });
});

describe('a yes to what is proposed', () => {
  it('keeps the later month with its reason, and names the month of the page before the start', () => {
    expect(confirmTaxRequest(proposed, SENDING)).toEqual({ path: '/payroll/employees/e1/pt', body: { halfYear: '2026-10-01', amount: 930, notBefore: null, reason: null, version: 3 } });
    expect(confirmTaxRequest({ ...proposed, ...moved }, { ...SENDING, month: '2027-02' }).body).toEqual({ halfYear: '2026-10-01', amount: 930, notBefore: '2027-02', reason: 'Little pay', version: 3, month: '2027-02' });
    expect([confirmTaxText(proposed), confirmTaxText({ ...proposed, ...moved }), confirmTaxText({ ...proposed, takenWith: null })]).toEqual(['It comes with the pay of January 2027.', 'Moved to February 2027.', null]);
  });

  it('is taken back with neither an amount nor a month', () => {
    expect(takeBackTaxRequest(half(moved), SENDING).body).toEqual({ halfYear: '2026-10-01', amount: null, notBefore: null, reason: null, version: 3 });
  });
});

describe('the window', () => {
  const filled = (of: HalfYearTax, openFor: TaxOpenFor, more: Partial<TaxForm> = {}): TaxForm => ({ ...taxFormOf(of, openFor), ...more });
  const body = (of: HalfYearTax, form: TaxForm) => taxRequest(of, form, SENDING).body;

  it('has each amount once with its band, and nothing to pay where the place does not have it', () => {
    expect(taxAmounts(proposed).map(({ label }) => label)).toEqual([
      'Up to ₹21,000 in half a year: ₹0', 'Up to ₹30,000 in half a year: ₹180', 'Up to ₹45,000 in half a year: ₹425', 'Up to ₹60,000 in half a year: ₹930', 'More than ₹60,000 in half a year: ₹1,250',
    ]);
    expect(taxAmounts(half({ amounts: [{ upTo: null, amount: 200 }] })).map(({ label }) => label)).toEqual(['Nothing: ₹0', 'Any income: ₹200']);
    const other = { ...settled, amounts: [...BANDS.slice(0, 4), { upTo: null, amount: 1_400 }] };
    expect(taxAmounts(other)[0]).toEqual({ value: '1250', label: 'What was taken: ₹1,250' });
  });

  it('needs a reason for everything but what is proposed', () => {
    expect(taxProblems(proposed, filled(proposed, 'amount'), 'amount')).toEqual({});
    expect(taxProblems(proposed, filled(proposed, 'amount', { amount: '425' }), 'amount')).toEqual({ reason: 'Write why.' });
    expect(taxProblems(proposed, filled(proposed, 'amount', { later: '2027-02' }), 'amount')).toEqual({ reason: 'Write why.' });
    const unknown = half({ amount: null, open: 'NO_INCOME' });
    expect(taxProblems(unknown, filled(unknown, 'amount', { reason: 'x' }), 'amount')).toEqual({ amount: 'Choose an amount.' });
    expect([taxReasonHelp(proposed, 'amount'), taxReasonHelp(half(), 'month'), taxReasonHelp(settled, 'amount')]).toEqual(['Not needed for what is proposed. Only the Owner and HR can read it.', 'Only the Owner and HR can read it.', 'Only the Owner can read it.']);
  });

  it('moves the tax without an amount that the rule gives, and with one that somebody chose', () => {
    expect(body(half(), filled(half(), 'month', { reason: ' Little pay ' }))).toEqual({ halfYear: '2026-10-01', amount: null, notBefore: '2027-02', reason: 'Little pay', version: 3 });
    const chosen = half({ amount: 930, chosen: true });
    expect(body(chosen, filled(chosen, 'month', { reason: 'x', later: '2027-03' }))).toMatchObject({ amount: 930, notBefore: '2027-03' });
    expect(filled(half(moved), 'amount').later).toBe('2027-02');
    expect(laterOptions(half()).map(({ label }) => label)).toEqual(['When it is due: January 2027', 'February 2027', 'March 2027']);
  });

  it('asks the Owner to read what a rest tells others, and says that they did', () => {
    const form = filled(settled, 'amount', { reason: 'The rest' });
    expect([asksAboutRest(settled, form), taxProblems(settled, form, 'amount')]).toEqual([true, { hasRead: 'Set the tick first.' }]);
    expect(body(settled, { ...form, hasRead: true })).toEqual({ halfYear: '2026-10-01', amount: 1_400, notBefore: null, reason: 'The rest', confirmsRest: true, version: 3 });
    // What was taken ends it, without a rest.
    const end = filled(settled, 'amount', { reason: 'No more', amount: '1250' });
    expect([taxProblems(settled, end, 'amount'), body(settled, end)]).toEqual([{}, { halfYear: '2026-10-01', amount: 1_250, notBefore: null, reason: 'No more', version: 3 }]);
    expect(asksAboutRest(half({ taken: '100.00' }), filled(half(), 'amount'))).toBe(false);
    // A rest that this page does not know of, which the server asked about.
    expect(body(proposed, filled(proposed, 'amount', { hasRead: true }))).toMatchObject({ amount: 930, confirmsRest: true });
  });
});
