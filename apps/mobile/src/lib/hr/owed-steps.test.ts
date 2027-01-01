import { describe, expect, it } from 'vitest';
import {
  aboutEntry, advanceOf, advanceProblems, closeRequest, closingOf, firstCutOf, giveQuestion, giveRequest, inReviewText, isInReview as isInReviewOf, isListed, isSameSkips, isStoredIn, limitsText, moveNotes, movesEntered, newAdvance, newPaidBack, OWED_STEPS, OWED_WORDS, owedFacts, owedSteps, paidBackOf, paidBackProblems,
  paidBackRequest, planFormOf, planned, planProblems, planRequest, rowText, runOfMovePath, skippedBefore, takeBackMoveRequest, takenByText, type AdvanceForm,
} from './owed-steps';
import { cutsOf, HOW_CHOICES, isStillOpen, isUntouched, moveText, owedName, planText } from './owed-text';
import { ANOTHER_ONE } from './lost-tries';
import type { AdvanceLimits, OwedEntry, OwedMove } from './owed-types';
import { hrRouteFor } from './hr-links';

const move = (more: Partial<OwedMove> = {}): OwedMove => ({ id: null, what: 'TAKEN', amount: '2000.00', day: null, month: '2027-01', run: { id: 'run-1', month: '2027-01' }, how: null, reference: null, reason: null, by: null, takenBack: null, ...more });
const cash = move({ id: 'pay-1', what: 'PAID_BACK', amount: '500.00', day: '2027-01-20', month: null, run: null, how: 'CASH', by: 'Meena Iyer' });
const advance = (more: Partial<OwedEntry> = {}): OwedEntry => ({
  id: 'a1', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' }, kind: 'ADVANCE', month: null, part: null, givenOn: '2026-12-03', fromBefore: false, amount: '6000.00', taken: '2000.00', paidBack: '500.00', givenUp: '0.00', left: '3500.00',
  monthlyCut: '2000.00', firstCut: '2027-01', nextCut: '2027-02', skipped: [], canSkip: ['2027-02', '2027-03'], reason: 'Wedding', version: 4, mayChange: true, moves: [move(), cash], ...more,
});
const overpaid = advance({ id: 'o1', kind: 'OVERPAID', month: '2026-11', givenOn: null, amount: '600.00', taken: '0.00', paidBack: '0.00', left: '600.00', monthlyCut: null, firstCut: null, nextCut: null, canSkip: [], reason: null, moves: [] });
const closed = advance({ left: '0.00', givenUp: '3500.00', nextCut: null, canSkip: [] });

describe('the words', () => {
  it('name what is owed, and what happened to it', () => {
    expect([owedName(advance()), owedName(overpaid), owedName({ kind: 'OTHER', month: '2027-01', part: 'Damage', givenOn: null })]).toEqual(['Advance of 3 Dec 2026', 'Overpaid in November 2026', 'Damage, left from January 2027']);
    const own = move({ run: { id: 'o', month: '2027-01', ownerOnly: true } });
    expect([move(), move({ month: '2026-12' }), move({ run: null, day: '2027-01-31' }), own, cash, move({ what: 'PAID_BACK', how: 'UPI' }), move({ what: 'PAID_BACK', how: 'NEW' }), move({ what: 'GIVEN_UP' }), move({ what: 'MISTAKE' })].map((one) => moveText(one))).toEqual([
      'Taken with the payroll of January 2027', 'Taken with the payroll of January 2027, from the payslip of December 2026', 'Taken on 31 January 2027', 'Taken with your own run of January 2027', 'Paid back, in cash', 'Paid back, by UPI', 'Paid back', 'Given up', 'Entered by mistake',
    ]);
  });

  it('count the cuts to the paisa', () => {
    expect([cutsOf('36000', '3000'), cutsOf('36000', '2999.99'), cutsOf('2500', '833.34'), cutsOf('2500', '833.33'), cutsOf('', '1')]).toEqual([12, 13, 3, 4, null]);
    expect([planText(6, '2027-01'), planText(1, '2027-01'), planText(2, '2026-12')]).toEqual(['6 cuts, January 2027 to June 2027', '1 cut, January 2027', '2 cuts, December 2026 to January 2027']);
    expect(HOW_CHOICES.map(({ value }) => value)).toEqual(['CASH', 'BANK', 'UPI', 'CHEQUE']);
  });
});

describe('the list', () => {
  it('says what is planned, and of what is closed or no advance nothing of a plan', () => {
    expect([advance(), advance({ nextCut: null }), overpaid, closed].map(rowText)).toEqual(['Amount ₹6,000, ₹2,000 a month, next planned cut February 2027', 'Amount ₹6,000, ₹2,000 a month', 'Amount ₹600', 'Amount ₹6,000']);
  });
});

describe('one of them', () => {
  it('has its account, without what is 0', () => {
    expect(owedFacts(advance({ skipped: ['2027-03', '2027-04'] }))).toEqual([
      ['Still open', '₹3,500'], ['Amount', '₹6,000'], ['Taken by payroll', '₹2,000'], ['Paid back outside payroll', '₹500'], ['Planned a month', '₹2,000'], ['Next planned cut', 'February 2027'], ['Skipped', 'March 2027, April 2027'],
    ]);
    expect(owedFacts(advance({ fromBefore: true, taken: '0.00', paidBack: '0.00', nextCut: null })).slice(1)).toEqual([['Open at the start of the new payroll', '₹6,000'], ['Planned a month', '₹2,000'], ['Next planned cut', 'None']]);
    expect(owedFacts(closed).map(([label]) => label)).toEqual(['Still open', 'Amount', 'Taken by payroll', 'Paid back outside payroll', 'Given up']);
    expect(owedFacts(overpaid)).toEqual([['Still open', '₹600'], ['Amount', '₹600']]);
  });

  it('says which run still takes something of it', () => {
    const left = { lastDay: '2027-01-15' };
    expect(takenByText(advance())).toEqual({ title: null, text: OWED_WORDS.whatFits });
    // Its month can still go into a monthly run, and an older server does not say so.
    expect([takenByText(advance({ ...left, inMonthlyRun: true }))?.text, takenByText(advance(left))?.text]).toEqual([OWED_WORDS.whatFits, OWED_WORDS.whatFits]);
    expect(takenByText(advance({ ...left, inMonthlyRun: false }))).toEqual({ title: 'Asha Rao left on 15 January 2027.', text: OWED_WORDS.leaverRun });
    expect(takenByText(advance({ ...left, inMonthlyRun: false, noRun: true }))).toEqual({ title: OWED_WORDS.noRun, text: `Asha Rao left on 15 January 2027. ${OWED_WORDS.collect}` });
    expect(takenByText(advance({ noRun: true }))).toEqual({ title: OWED_WORDS.noRun, text: OWED_WORDS.collect });
    expect(takenByText(closed)).toBeNull();
  });

  it('offers only what fits it, and nothing to whoever may only look', () => {
    const labels = (entry: OwedEntry, mayChange = true) => owedSteps(entry, mayChange).map((step) => OWED_STEPS[step]);
    expect(labels(advance())).toEqual(['Paid back outside payroll', 'Change the cut', 'Skip a month', 'Give up the rest']);
    // What was taken back does not count.
    const untouched = advance({ canSkip: [], moves: [{ ...cash, takenBack: { by: 'Meena Iyer', at: '2027-01-21T06:00:00.000Z', reason: 'Typed twice' } }] });
    expect(labels(untouched)).toEqual(['Paid back outside payroll', 'Change the cut', 'Give up the rest', 'Entered by mistake']);
    expect(labels(overpaid)).toEqual(['Paid back outside payroll', 'Give up the rest']);
    expect([labels(closed), labels(advance(), false)]).toEqual([[], []]);
    expect([isUntouched(untouched), isUntouched(advance()), isStillOpen(closed), isStillOpen(advance({ left: '0.01' }))]).toEqual([true, false, false, true]);
  });

  it('says what comes first while a run that is not approved yet cuts something of it', () => {
    const inReview = [{ id: 'run-1', status: 'REVIEW' as const }];
    const only = advance({ moves: [move()] });
    expect([isInReviewOf(move(), inReview), isInReviewOf(move(), [{ id: 'run-1', status: 'APPROVED' }]), isInReviewOf(move({ run: null }), inReview), isInReviewOf(cash, inReview)]).toEqual([true, false, false, false]);
    expect(moveText(move(), true)).toBe('In the payroll of January 2027, which is not approved yet');
    expect(inReviewText(only, inReview)).toBe('₹2,000 of this is cut by the payroll of January 2027, which is not approved yet. Was it entered by mistake, or is all of it paid back? Then send that run back to draft first.');
    // Something else has happened to it, or it came from a run: then it was no mistake.
    expect([inReviewText(advance(), inReview), inReviewText({ ...overpaid, moves: [move()] }, inReview)].every((text) => text?.includes('yet. Is all of it paid back?'))).toBe(true);
    expect([inReviewText(only, []), inReviewText(only, [{ id: 'run-1', status: 'PAID' }])]).toEqual([null, null]);
    // A newer server says it with the run, and then the list does not count: it can be older.
    const said = (isApproved: boolean) => move({ run: { id: 'run-1', month: '2027-01', isApproved } });
    expect([isInReviewOf(said(false), []), isInReviewOf(said(true), inReview)]).toEqual([true, false]);
    const two = advance({ moves: [move(), move({ amount: '500.00', run: { id: 'run-2', month: '2027-01', ownerOnly: true } })] });
    expect(inReviewText(two, [...inReview, { id: 'run-2', status: 'REVIEW' }])).toContain('₹2,500 of this is cut by the payroll of January 2027 and your own run of January 2027, which are not approved yet.');
  });

  it('tells of each step when it was and by whom, and of one without a run nothing more than its day', () => {
    expect(moveNotes(cash)).toEqual(['20 Jan 2027, entered by Meena Iyer']);
    expect(moveNotes(move({ day: '2027-02-02' }))).toEqual(['2 Feb 2027']);
    expect(moveNotes(move({ run: null, day: '2027-01-31' }))).toEqual([]);
    expect(moveNotes({ ...cash, how: 'BANK', reference: 'UTR 1', reason: 'Has left', takenBack: { by: 'Suganya', at: '2027-01-24T20:00:00.000Z', reason: 'Typed twice' } })).toEqual([
      '20 Jan 2027, entered by Meena Iyer', 'Number: UTR 1', 'Reason: Has left', 'Taken back by Suganya on 25 Jan 2027: Typed twice',
    ]);
    expect(hrRouteFor(runOfMovePath({ id: 'run-1' }))).toBe('/hr/payroll-run?id=run-1');
  });
});

describe('another plan', () => {
  it('goes with the months that are skipped, and with the version', () => {
    const entry = advance({ skipped: ['2027-03'] });
    const form = { ...planFormOf(entry), monthlyCut: '1000', reason: ' Little pay ' };
    expect(planProblems(entry, form, false)).toEqual({});
    expect(planRequest(entry, form, false)).toEqual({ method: 'PATCH', path: '/payroll/advances/a1', body: { monthlyCut: '1000', skipped: ['2027-03'], reason: 'Little pay', version: 4 } });
  });

  it('keeps the cut when months are skipped, and a month that is paid already goes back as it is', () => {
    const entry = advance({ skipped: ['2027-01', '2027-02'] });
    const form = { ...planFormOf(entry), skipped: ['2027-03', '2027-01'], reason: 'Festival' };
    expect([skippedBefore(entry), isSameSkips(entry, form), isSameSkips(entry, planFormOf(entry))]).toEqual([['2027-01'], false, true]);
    // A month more and one less are as many as before.
    expect(planRequest(entry, form, true).body).toEqual({ monthlyCut: '2000.00', skipped: ['2027-01', '2027-03'], reason: 'Festival', version: 4 });
  });

  it('is none with the same amount or without a reason', () => {
    const form = planFormOf(advance());
    expect(planProblems(advance(), { ...form, monthlyCut: '2000' }, false)).toEqual({ monthlyCut: OWED_WORDS.sameCut, reason: OWED_WORDS.writeWhy });
    expect(planProblems(advance(), { ...form, monthlyCut: '', reason: 'x' }, false)).toEqual({ monthlyCut: expect.stringContaining('above 0') });
    expect(planProblems(advance(), { ...form, reason: 'x' }, true)).toEqual({});
  });
});

describe('money that came back', () => {
  const form = { ...newPaidBack('2027-01-25'), amount: '3500' };
  const wrong = (more: object, isLost = false, left = '3500.00') => paidBackProblems({ ...form, ...more }, { left, isLost });

  it('is no more than what is left, and a transfer has its number', () => {
    expect([wrong({}), wrong({ amount: '3500.01' }), wrong({ amount: '0' })]).toEqual([{}, { amount: 'At most ₹3,500 is left.' }, { amount: expect.stringContaining('above 0') }]);
    expect([wrong({ how: 'BANK', reference: ' ' }), wrong({ how: 'UPI', reference: '12' }), wrong({ paidOn: '' })]).toEqual([{ reference: OWED_WORDS.writeNumber }, {}, { paidOn: OWED_WORDS.chooseDay }]);
  });

  it('can go once more after a lost answer, when it is stored and less is left by then', () => {
    expect([wrong({}, true, '0.00'), wrong({}, false, '0.00')]).toEqual([{}, { amount: 'At most ₹0 is left.' }]);
  });

  it('goes with its key, and cash without a number', () => {
    const content = paidBackOf({ ...form, reference: 'left from before' }, {});
    expect(paidBackRequest('a1', content, 'k1')).toEqual({ path: '/payroll/advances/a1/paid-back', body: { amount: '3500', paidOn: '2027-01-25', how: 'CASH', reference: null, key: 'k1' } });
    expect(paidBackOf({ ...form, how: 'BANK', reference: ' UTR 1 ' }, { booksAccountId: 'bank' })).toEqual({ amount: '3500', paidOn: '2027-01-25', how: 'BANK', reference: 'UTR 1', booksAccountId: 'bank' });
  });

  it('is stored when it stands there by now and did not before, also once it was taken back', () => {
    const content = paidBackOf({ ...form, amount: '500', paidOn: '2027-01-20' }, {});
    const isStored = (moves: OwedMove[], known: string[] = [], of = content) => isStoredIn({ moves }, known, of);
    expect([isStored([move(), cash]), isStored([{ ...cash, takenBack: { by: 'Suganya', at: '2027-01-24T20:00:00.000Z', reason: 'Typed twice' } }])]).toEqual([true, true]);
    // Nothing came, one like it was there before, or what came is another one.
    expect([isStored([move()]), isStored([cash], ['pay-1']), isStored([{ ...cash, amount: '500.01' }]), isStored([{ ...cash, day: '2027-01-21' }]), isStored([{ ...cash, how: 'UPI' }]), isStored([{ ...cash, reference: 'UTR 1' }])]).toEqual([false, false, false, false, false, false]);
    expect(isStored([cash, { ...cash, id: 'pay-2' }], ['pay-1'])).toBe(true);
    expect(movesEntered(advance())).toEqual(['pay-1']);
    const given = move({ id: 'pay-3', what: 'GIVEN_UP', reason: 'Has left' });
    const closing = (reason: string) => closingOf('GIVEN_UP', reason, '3500.00');
    expect([isStoredIn({ moves: [given] }, [], closing('Has left')), isStoredIn({ moves: [given] }, ['pay-3'], closing('Has left')), isStoredIn({ moves: [given] }, [], closing('Moved'))]).toEqual([true, false, false]);
    // The server keeps one space between the words, also where a line ended.
    const transfer = paidBackOf({ amount: '500', paidOn: '2027-01-20', how: 'BANK', reference: 'UTR  1' }, {});
    expect([isStored([{ ...cash, how: 'BANK', reference: 'UTR 1' }], [], transfer), isStored([{ ...cash, how: 'BANK', reference: 'UTR 2' }], [], transfer), isStoredIn({ moves: [given] }, [], closing('Has\nleft'))]).toEqual([true, false, true]);
  });

  it('is taken back with a reason', () => {
    expect(takeBackMoveRequest('a1', cash, ' Typed twice ')).toEqual({ path: '/payroll/advances/a1/paid-back/pay-1/take-back', body: { reason: 'Typed twice' } });
  });
});

it('closing sends the amount that was read, and a mistake none', () => {
  expect(closeRequest('a1', closingOf('GIVEN_UP', ' Has left ', '2870.45'), 'k1')).toEqual({ path: '/payroll/advances/a1/close', body: { as: 'GIVEN_UP', reason: 'Has left', left: '2870.45', key: 'k1' } });
  expect(closingOf('MISTAKE', 'Typed twice', '3500.00')).toEqual({ as: 'MISTAKE', reason: 'Typed twice' });
  expect(aboutEntry(advance())).toBe('Asha Rao, Advance of 3 Dec 2026');
});

describe('giving an advance', () => {
  const limits = (more: Partial<AdvanceLimits> = {}): AdvanceLimits => ({ fullMonth: '18000.00', open: '0.00', most: '36000.00', mostCut: '6000.00', cuts: 12, firstCuts: ['2027-01', '2027-02'], ...more });
  const form = (more: Partial<AdvanceForm> = {}): AdvanceForm => ({ ...newAdvance('2027-01-25'), person: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' }, amount: '30000', monthlyCut: '5000', reason: ' Wedding ', ...more });

  it('says the limits and the plan', () => {
    expect([limitsText(limits()), limitsText(limits({ open: '1500.50' }))]).toEqual(['At most ₹36,000, and ₹6,000 a month.', 'At most ₹36,000, and ₹6,000 a month. ₹1,500.50 of other advances is still open.']);
    expect([planned(form(), limits(), '2027-01'), planned(form({ monthlyCut: '2000' }), limits(), '2027-01')]).toEqual(['Planned: 6 cuts, January 2027 to June 2027.', 'That needs 15 cuts. At most 12 are possible.']);
    expect([planned(form({ amount: '' }), limits(), '2027-01'), planned(form(), undefined, ''), planned(form(), limits({ firstCuts: [] }), '')]).toEqual([null, null, null]);
  });

  it('keeps the chosen month while the day still has it, and takes the first one otherwise', () => {
    expect([firstCutOf(limits(), ''), firstCutOf(limits(), '2027-02'), firstCutOf(limits({ firstCuts: ['2026-12', '2027-01'] }), '2027-02'), firstCutOf(limits({ firstCuts: [] }), '2027-02'), firstCutOf(undefined, '2027-02')]).toEqual(['2027-01', '2027-02', '2026-12', '', '']);
  });

  it('sends what was typed, with its key and the account of the books', () => {
    expect(giveRequest(advanceOf(form(), '2027-02', {}), 'k1')).toEqual({ path: '/payroll/advances', body: { employeeId: 'e1', amount: '30000', givenOn: '2027-01-25', monthlyCut: '5000', firstCut: '2027-02', reason: 'Wedding', key: 'k1' } });
    expect(advanceOf(form({ amount: '5000.' }), '2027-02', { booksAccountId: 'bank' })).toMatchObject({ amount: '5000', booksAccountId: 'bank' });
  });

  it('says what is missing, and leaves the limit to the server', () => {
    expect(advanceProblems(form({ amount: '999999' }), '2027-01')).toEqual({});
    expect(Object.keys(advanceProblems(newAdvance(''), ''))).toEqual(['person', 'amount', 'givenOn', 'monthlyCut', 'reason']);
    expect(advanceProblems(form(), '')).toEqual({ firstCut: OWED_WORDS.chooseMonth });
  });

  it('asks who gets how much, and that no money moves', () => {
    expect(giveQuestion(form(), 'Planned: 6 cuts.', { hasLost: false, isThere: false })).toEqual({ title: 'Write down ₹30,000 for Asha Rao?', follows: ['Given on 25 January 2027.', 'Planned: 6 cuts.', OWED_WORDS.payYourself], warning: null, label: 'Save' });
    expect(giveQuestion(form(), null, { hasLost: true, isThere: false })).toMatchObject({ follows: ['Given on 25 January 2027.', OWED_WORDS.payYourself], warning: expect.stringContaining(OWED_WORDS.lastTry), label: ANOTHER_ONE.confirmLabel });
    expect(giveQuestion(form(), null, { hasLost: false, isThere: true })).toMatchObject({ warning: expect.stringContaining('the same day and the same amount'), label: ANOTHER_ONE.confirmLabel });
  });

  it('knows the same one again, such as after an answer was lost on a page that was left', () => {
    const given = advance({ amount: '30000.00', givenOn: '2027-01-25', moves: [] });
    const content = advanceOf(form(), '2027-02', {});
    expect([isListed([given], content), isListed([], content), isListed([{ ...given, amount: '30000.01' }], content), isListed([{ ...given, givenOn: '2027-01-24' }], content), isListed([{ ...given, employee: { ...given.employee, id: 'e2' } }], content)]).toEqual([true, false, false, false, false]);
    // Entered by mistake it does not count, unless that was taken back.
    const mistake = move({ what: 'MISTAKE', run: null });
    expect([isListed([{ ...given, moves: [mistake] }], content), isListed([{ ...given, moves: [{ ...mistake, takenBack: { by: 'Meena Iyer', at: '2027-01-26T06:00:00.000Z', reason: 'It was given' } }] }], content)]).toEqual([false, true]);
  });
});
