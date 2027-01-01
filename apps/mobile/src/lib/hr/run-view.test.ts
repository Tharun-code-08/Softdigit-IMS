import { describe, expect, it } from 'vitest';
import { fullRun, inReview, listed, oldRun, slip } from './run-fixtures';
import {
  canDecideForAll, closedText, dueInList, dueText, fullRunNotices, hasToCalculate, hiddenTitle, leftOut, may, mayDelete, movedText, noPayslips, noSlipText, oldRunNotices, partsOf, partToShow, runChips, runPeopleText, shownRuns, slipInAddress, slipLinks, slipMonth, slipOf, slipsToShow,
} from './run-view';

const TODAY = '2027-02-06';

describe('the list of the runs', () => {
  const runs = [
    listed({ id: 'a', status: 'REVIEW' }), listed({ id: 'b', status: 'APPROVED', paid: 'PART' }), listed({ id: 'c', status: 'APPROVED', paid: 'ALL' }), listed({ id: 'd', status: 'APPROVED', method: 'SIMPLE' }),
    listed({ id: 'e', status: 'PAID', paid: 'ALL', type: 'LEAVER' }), listed({ id: 'f', ownerOnly: true }),
  ];
  const found = (show: Parameters<typeof shownRuns>[1]) => shownRuns(runs, show).map(({ id }) => id).join('');

  it('finds what waits for approval and what is to be paid, also a run of the payroll of before', () => {
    expect([found(undefined), found('review'), found('pay'), found('own'), found('other')]).toEqual(['abcdef', 'a', 'bd', 'f', 'e']);
  });

  it('has a chip only for what is there, and for the one that is open', () => {
    expect(runChips(runs, undefined).map(({ label }) => label)).toEqual(['All runs', 'Waiting for approval (1)', 'To pay (2)', 'Your own runs (1)', 'Leaver and extra runs (1)']);
    // Nobody else is told that there are runs of the Owner's own.
    expect(runChips(runs.filter(({ ownerOnly }) => !ownerOnly), undefined).map(({ value }) => value)).toEqual(['', 'review', 'pay', 'other']);
    expect(runChips([listed()], undefined)).toEqual([]);
    expect(runChips([listed()], 'pay')).toEqual([{ value: '', label: 'All runs' }, { value: 'pay', label: 'To pay' }]);
  });

  it('says when the pay is due, and names no more than three people', () => {
    const due = { payDue: '2027-02-05', paid: 'NONE', status: 'APPROVED' } as const;
    expect([dueInList(listed(due), TODAY), dueInList(listed(due), '2027-02-05'), dueInList(listed({ ...due, paid: undefined }), TODAY), dueInList(listed({ ...due, status: 'PAID', paid: 'ALL' }), TODAY), dueInList(listed(), TODAY)]).toEqual([
      'Late. Pay by Fri 5 Feb 2027', 'Pay by Fri 5 Feb 2027', 'Salaries due Fri 5 Feb 2027', null, null,
    ]);
    // Approved, and whoever is not paid yet is with the Owner, or nobody gets money from it.
    expect([dueInList(listed({ ...due, paid: 'ALL' }), TODAY), dueInList(listed({ ...due, payDue: null, paid: 'ALL' }), TODAY)]).toEqual(['Nobody in your list is left to pay', 'Nobody in your list is left to pay']);
    const names = ['Asha Rao', 'Bala Kumar', 'Devi Nair', 'Kiran'].map((name) => ({ name }));
    expect([runPeopleText(names), runPeopleText(names.slice(0, 2)), runPeopleText([])]).toEqual(['Asha Rao, Bala Kumar, Devi Nair and 1 more', 'Asha Rao, Bala Kumar', '']);
  });
});

describe('the parts of a run', () => {
  it('are those of the website for how far it is', () => {
    expect([partsOf(fullRun(), false), partsOf(inReview(), false), partsOf(fullRun({ status: 'APPROVED' }), false), partsOf(fullRun({ status: 'PAID' }), true), partsOf(fullRun(), true)]).toEqual([
      ['Inputs', 'Check', 'Payslips'], ['Inputs', 'Check', 'Payslips'], ['Inputs', 'Payslips', 'Payments'], ['Payslips', 'Payments'], ['Payslips'],
    ]);
  });

  it('begin with what is typed, and with the check for whoever may say yes', () => {
    expect([partToShow(fullRun(), undefined, false), partToShow(fullRun({ payslips: [] }), undefined, false), partToShow(inReview(), undefined, false), partToShow(inReview({ actions: ['return'] }), undefined, false)]).toEqual(['Inputs', 'Inputs', 'Check', 'Inputs']);
    expect([partToShow(fullRun(), 'Payslips', false), partToShow(fullRun({ status: 'APPROVED' }), 'Check', false), partToShow(fullRun(), 'Check', true), partToShow(fullRun({ status: 'APPROVED' }), 'Inputs', false)]).toEqual(['Payslips', 'Payments', 'Payslips', 'Inputs']);
    // People have to be paid also while the new payroll is switched off.
    expect([partToShow(fullRun({ status: 'APPROVED' }), undefined, true), partToShow(fullRun({ status: 'PAID' }), undefined, false), partToShow(inReview(), 'Payments', false)]).toEqual(['Payments', 'Payments', 'Check']);
  });
});

describe('the steps of a run', () => {
  it('are those that the server offers, and none once the plan has ended', () => {
    expect([may(inReview(), 'approve', true), may(inReview(), 'approve', false), may(inReview({ actions: ['return'] }), 'approve', true), may({}, 'return', true)]).toEqual([true, false, false, false]);
  });

  it('begin with calculating a draft without payslips, or with old ones', () => {
    const drafts = [fullRun(), fullRun({ payslips: [] }), fullRun({ outOfDate: true }), oldRun(), fullRun({ payslips: [], actions: [] })];
    expect(drafts.map((run) => hasToCalculate(run, true))).toEqual([false, true, true, true, false]);
    expect(hasToCalculate(fullRun({ payslips: [] }), false)).toBe(false);
    // In review the payslips are out of date too, and nobody calculates them there.
    expect(hasToCalculate(inReview({ outOfDate: true }), true)).toBe(false);
  });

  it('delete only the draft of a leaver or an extra run, and nobody the own last pay', () => {
    const me = { mayChange: true, isOwn: (id: string) => id === 'me' };
    const people = [{ id: 'me', name: 'Meena' }, { id: '1', name: 'Asha' }];
    expect([fullRun(), fullRun({ type: 'LEAVER', people: [people[1]] }), fullRun({ type: 'LEAVER', people: [people[0]] }), fullRun({ type: 'EXTRA', people }), inReview({ type: 'EXTRA', people })].map((run) => mayDelete(run, me))).toEqual([false, true, false, true, false]);
    expect(mayDelete(fullRun({ type: 'EXTRA', people }), { ...me, mayChange: false })).toBe(false);
  });

  it('say that the run moved on', () => {
    expect([movedText('REVIEW'), closedText('DRAFT')]).toEqual(['Someone else has already moved this run. It is now: In review.', 'The run moved on while the window was open. It is now: Draft.']);
  });
});

describe('what stands over a run of the payroll of before', () => {
  const titles = (run: Parameters<typeof oldRunNotices>[0]) => oldRunNotices(run).map(({ title }) => title);

  it('says why it was sent back, and that staff or pay changed', () => {
    const run = oldRun({ outOfDate: true, returnReason: 'Bonus is missing', returnedAt: '2027-02-02T05:00:00.000Z' });
    expect(titles(run)).toEqual(['Staff or pay changed after these payslips were built.', 'Sent back to draft on 2 Feb 2027']);
    expect(titles(oldRun({ status: 'REVIEW', outOfDate: true, actions: [] }))).toEqual(['Staff or pay changed after this run was sent for review.', 'Waiting for approval']);
  });

  it('says who can approve it', () => {
    const message = (actions: ('approve' | 'return')[]) => oldRunNotices(oldRun({ status: 'REVIEW', actions }))[0].message;
    expect([message(['approve', 'return']), message(['return']), message([])]).toEqual([
      'The numbers are fixed. To change something, send the run back to draft.', 'The numbers are fixed. To change something, send the run back to draft. Only the Owner can approve it.', 'You can see this run. The Owner approves it.',
    ]);
  });

  it('says what comes after the approval, whose button stands on the page itself', () => {
    expect(oldRunNotices(oldRun({ status: 'APPROVED', actions: ['return', 'pay'] }))).toEqual([{ tone: 'success', title: 'Approved', message: 'The payslips are fixed. Pay the staff from your bank, then record the payment here.' }]);
  });

  it('says how it was paid, whatever time stands behind the day', () => {
    const paid = oldRun({ status: 'PAID', actions: [], paymentReference: 'NEFT-1', paymentDate: '2027-02-05T00:00:00.000Z' });
    expect(oldRunNotices(paid)).toEqual([{ tone: 'success', title: 'Paid on 5 Feb 2027', message: 'Bank reference: NEFT-1' }]);
    expect(titles(oldRun({ status: 'PAID', actions: [] }))).toEqual([]);
  });
});

describe('what stands over a run of the new payroll', () => {
  const on = { isOff: false, mayChange: true };
  const titles = (run: Parameters<typeof fullRunNotices>[0], now = on) => fullRunNotices(run, now).map(({ title }) => title);

  it('says what comes first in a draft', () => {
    expect(titles(fullRun())).toEqual([]);
    expect(titles(fullRun({ outOfDate: true, returnReason: 'Look again' }))).toEqual(['Sent back to draft', 'Something changed since this was calculated.']);
    expect(titles(fullRun({ actions: [] }))).toEqual(['Nobody has chosen yet where the days of a month come from.']);
    expect(titles(fullRun({ actions: [] }), { ...on, mayChange: false })).toEqual([]);
  });

  it('says in review why this person may not approve it, in the words of the server', () => {
    expect(fullRunNotices(inReview({ actions: ['return'], cannotApprove: 'Only the Owner approves payroll here.' }), on)).toEqual([{ tone: 'info', title: 'Waiting for approval', message: 'Only the Owner approves payroll here.' }]);
    expect(titles(inReview({ outOfDate: true }))).toEqual(['Something changed since this run was sent for review.']);
  });

  it('says that a run of the Owner is seen by nobody else, and what goes on while the new payroll is off', () => {
    expect(titles(fullRun({ ownerOnly: true, status: 'APPROVED' }))).toEqual(['Only you see this run. For everybody else it does not exist.', 'Approved']);
    const off = { ...on, isOff: true };
    expect([titles(fullRun({ outOfDate: true }), off), titles(fullRun({ status: 'APPROVED' }), off)[0]]).toEqual([
      ['The new payroll is switched off for your company at the moment, so this run waits.'], 'The new payroll is switched off for your company at the moment. The people of this run can still be paid.',
    ]);
  });

  it('says when the last one was paid', () => {
    expect(fullRunNotices(fullRun({ status: 'PAID', paymentDate: '2027-02-05T00:00:00.000Z', paymentReference: 'N1' }), on)).toEqual([{ tone: 'success', title: 'Paid, the last one on 5 Feb 2027', message: 'Reference: N1' }]);
    // Both are left out where they can be those of somebody whose pay is hidden.
    expect(fullRunNotices(fullRun({ status: 'PAID', paymentDate: null, paymentReference: null }), on)).toEqual([{ tone: 'success', title: 'Paid' }]);
  });

  it('says for which day a last pay is, and by when', () => {
    const leaver = fullRun({ type: 'LEAVER', lastDay: '2027-01-28', status: 'APPROVED' });
    expect([dueText(leaver, TODAY), dueText(leaver, '2027-02-05'), dueText(fullRun(), TODAY), dueText(fullRun({ type: 'EXTRA', payDue: null }), TODAY)]).toEqual([
      'Last working day 28 January 2027. Late. Pay by Friday 5 February 2027.', 'Last working day 28 January 2027. Pay by Friday 5 February 2027.', 'Pay by Friday 5 February 2027', null,
    ]);
    expect([dueText({ ...leaver, paid: 'ALL' }, TODAY), dueText(fullRun({ status: 'APPROVED', paid: 'ALL' }), TODAY)]).toEqual(['Last working day 28 January 2027.', null]);
  });
});

describe('who is left out', () => {
  const asha = { employeeId: '1', name: 'Asha Rao', employeeCode: 'EMP-1' };

  it('leads to where it is put right', () => {
    const before = leftOut(oldRun({ notCalculated: [{ ...asha, reason: 'NO_PAY_LINES' }, { ...asha, reason: 'LAST_DAY_IN_PAST' }], payGaps: [{ ...asha, unpaidDays: 1 }] }));
    expect(before.notCalculated.map(({ text, to }) => [text, to])).toEqual([['EMP-1: no pay is set', '/hr/payroll/structures?employee=1&month=2027-01'], ['EMP-1: still active, but the last working day is in the past', '/hr/employees/1']]);
    expect(before.payGaps).toEqual([{ id: '1', title: 'Asha Rao', text: 'EMP-1: 1 day without pay', to: '/hr/payroll/structures?employee=1&month=2027-01' }]);
    const now = leftOut(fullRun({ notCalculated: [{ ...asha, reason: 'NOT_DECIDED', text: 'PF is not decided.', link: '/hr/employees/1?tab=salary' }], payGaps: [{ ...asha, unpaidDays: 3 }] }));
    expect([now.notCalculated[0], now.payGaps[0].to]).toEqual([{ id: '1', title: 'Asha Rao', text: 'EMP-1: PF is not decided.', to: '/hr/employees/1?tab=salary' }, '/hr/employees/1?tab=salary']);
  });

  it('says nothing about days without pay while the payslips are out of date', () => {
    expect(leftOut(fullRun({ outOfDate: true, payGaps: [{ ...asha, unpaidDays: 3 }] })).payGaps).toEqual([]);
  });

  it('offers to decide for everybody from two people on', () => {
    const open = (reason: string) => ({ ...asha, reason, text: '', link: '' });
    expect([[open('NOT_DECIDED')], [open('NOT_DECIDED'), open('PT_NOT_DECIDED')], [open('NO_PAY'), open('NO_PAY')]].map((notCalculated) => canDecideForAll({ notCalculated }))).toEqual([false, true, false]);
    expect([hiddenTitle(1, true), hiddenTitle(2, false)]).toEqual(['1 person whose pay you hid is not in this run', '2 people of this month, whose pay you hid, are not in this run']);
  });
});

describe('the payslips of a run', () => {
  const late = slip('2', 'Bala Kumar', { id: 'p2-dec', month: '2026-12' });
  const slips = [slip('2', 'Bala Kumar'), late, slip('1', 'Asha Rao', { notes: [{ code: 'NO_PAN', text: 'No PAN.', link: '' }] }), slip('3', 'Devi Nair', { month: '2026-12' })];

  it('open by the person, and by their own id where somebody has several', () => {
    expect(slips.map((one) => slipInAddress(slips, one))).toEqual(['p2', 'p2-dec', '1', '3']);
    expect([slipOf(slips, '2', '2027-01')?.id, slipOf(slips, '2', '2026-12')?.id, slipOf(slips, 'p2-dec', '2027-01')?.id, slipOf(slips, '3', '2027-01')?.id, slipOf(slips, '9', '2027-01'), slipOf(slips, undefined, '2027-01')]).toEqual(['p2', 'p2-dec', 'p2-dec', 'p3', undefined, undefined]);
    expect(slips.map((one) => slipMonth(slips, one, '2027-01'))).toEqual(['January 2027', 'December 2026', null, 'December 2026']);
  });

  it('are all there behind the payment of somebody who has several', () => {
    const run = fullRun({ payslips: slips });
    expect([slipLinks(run, '1'), slipLinks(run, '2')]).toEqual([
      [{ label: 'Open the payslip', to: '/hr/payroll/runs/2027-01?part=Payslips&open=1' }],
      [{ label: 'Open the payslip of January 2027', to: '/hr/payroll/runs/2027-01?part=Payslips&open=p2' }, { label: 'Open the payslip of December 2026', to: '/hr/payroll/runs/2027-01?part=Payslips&open=p2-dec' }],
    ]);
  });

  it('stand by name and month, and can be searched', () => {
    const ids = (asked: Parameters<typeof slipsToShow>[1]) => slipsToShow(slips, asked).map(({ id }) => id);
    expect([ids({ search: '', noted: false }), ids({ search: ' BALA', noted: false }), ids({ search: 'emp-3', noted: false }), ids({ search: '', noted: true })]).toEqual([['p1', 'p2-dec', 'p2', 'p3'], ['p2-dec', 'p2'], ['p3'], ['p1']]);
  });

  it('that are not there are named only to whoever may know why', () => {
    const [none, neutral] = ['This person has no payslip in this run.', 'There is no payslip to show here.'];
    expect([noSlipText(fullRun(), false), noSlipText(fullRun({ netTotal: null }), false), noSlipText(oldRun(), false), noSlipText(oldRun(), true)]).toEqual([none, neutral, neutral, none]);
  });

  it('say what comes first where there is none yet, to whoever can do it', () => {
    expect([noPayslips(fullRun(), true), noPayslips(oldRun(), true), noPayslips(fullRun(), false)].map(({ message }) => message)).toEqual(['Type what the month brought, then calculate.', 'Build them from pay structures.', 'There is nothing to show for this month.']);
  });
});
