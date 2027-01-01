import { describe, expect, it } from 'vitest';
import { check, noAnswer, point, refusal } from './run-fixtures';
import {
  addLineRequest, approvalProblem, approveRequest, asksWhetherKnown, checkIn, laterRunIn, laterRunLabel, lineProblems, movesOn, notCalculatedIn, outOfDateAnswer, payOldProblem, payOldProblems, payOldRequest, reasonProblem, releaseRequest, removeLineRequest, returnRequest, reviewOldRequest, reviewRequest, SENDING, stepProblem,
} from './run-requests';

describe('a step sends what was shown', () => {
  it('for review: the people without a payslip, or every point with its payslips', () => {
    expect(reviewOldRequest('r1', [{ employeeId: 'e1' }, { employeeId: 'e2' }])).toMatchObject({ path: '/payroll/runs/r1/review', body: { confirmedEmployeeIds: ['e1', 'e2'] } });
    const points = [point('NET_CHANGED', '1', 'Asha Rao'), point('X', null, null)];
    expect(reviewRequest('r1', check({ lookAt: points })).body).toEqual({ calculation: 'c1', confirmed: [{ code: 'NET_CHANGED', employeeId: '1', hash: 'NET_CHANGED-1' }, { code: 'X', employeeId: null, hash: 'X-null' }] });
  });

  it('for an approval: the total as the server wrote it, and the review', () => {
    const shown = { runId: 'r1', netTotal: '39661.00', reviewedAt: '2027-02-01T05:00:00.000Z' };
    expect(approveRequest(shown)).toMatchObject({ path: '/payroll/runs/r1/approve', body: { expectedNetTotal: '39661.00', reviewedAt: shown.reviewedAt } });
    expect(approveRequest(shown).body).not.toHaveProperty('knowsBooks');
    expect(approveRequest({ ...shown, knowsBooks: true }).body).toHaveProperty('knowsBooks', true);
    expect(approveRequest({ runId: 'r1', netTotal: '6400.5', reviewedAt: null }).body).toEqual({ expectedNetTotal: '6400.5' });
  });

  it('for an approval of a run that is out of date: that the person knows it, and only to a server that asks', () => {
    const shown = { runId: 'r1', netTotal: '39661.00' };
    expect([approveRequest({ ...shown, knowsOutOfDate: true }).body, approveRequest({ ...shown, knowsOutOfDate: false }).body]).toEqual([{ expectedNetTotal: '39661.00', knowsOutOfDate: true }, { expectedNetTotal: '39661.00' }]);
    const answer = (asksOutOfDate: boolean | undefined, knowsIt: boolean, isRefused = false) => outOfDateAnswer({ asksOutOfDate }, { knowsIt, isRefused });
    expect([answer(true, true), answer(true, false), answer(undefined, true)]).toEqual([true, false, false]);
    // It has asked by its refusal, before the run was read again.
    expect([answer(undefined, true, true), answer(undefined, false, true)]).toEqual([true, false]);
    expect([refusal(409, 'CHANGED_SINCE_REVIEW', 'x'), refusal(409, 'RUN_TOTAL_CHANGED', 'x'), noAnswer].map(asksWhetherKnown)).toEqual([true, false, false]);
  });

  it('back to draft: the status and the files only where the run has them', () => {
    expect(returnRequest('r1', { reason: 'Bonus', status: null, notPaidBy: null }).body).toEqual({ reason: 'Bonus' });
    expect(returnRequest('r1', { reason: 'Bonus', status: 'APPROVED', notPaidBy: [] }).body).toEqual({ reason: 'Bonus', status: 'APPROVED', notPaidBy: [] });
    expect([reasonProblem(' ab '), reasonProblem('abc')]).toEqual([{ reason: 'Write the reason in a few words' }, {}]);
  });

  it('and waits longer than usual, as the server works out the whole run', () => {
    for (const { timeoutMs } of [reviewOldRequest('r1', []), reviewRequest('r1', check()), approveRequest({ runId: 'r1', netTotal: '1' }), returnRequest('r1', { reason: 'x', status: null, notPaidBy: null })]) expect(timeoutMs).toBeGreaterThan(60_000);
  });

  it('for a typed line: the amount as a number, once it is one above 0', () => {
    expect(addLineRequest('p1', { type: 'DEDUCTION', name: ' Advance ', amount: '500.5' })).toMatchObject({ path: '/payroll/payslips/p1/lines', body: { type: 'DEDUCTION', name: 'Advance', amount: 500.5 } });
    expect(removeLineRequest('l1')).toMatchObject({ method: 'DELETE', path: '/payroll/payslips/lines/l1' });
    expect([lineProblems({ type: 'EARNING', name: ' ', amount: '0' }), lineProblems({ type: 'EARNING', name: 'Bonus', amount: '.5' })]).toEqual([{ name: 'Type a name for the line', amount: 'Type an amount above 0' }, {}]);
  });
});

describe('a refusal', () => {
  it('names who is not calculated, or brings the newest check', () => {
    const notCalculated = [{ employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', reason: 'HOURLY' }];
    expect([notCalculatedIn(refusal(409, 'STAFF_NOT_CALCULATED', 'x', { notCalculated })), notCalculatedIn(refusal(409, 'STAFF_NOT_CALCULATED', 'x')), notCalculatedIn(refusal(409, 'RUN_OUT_OF_DATE', 'x', { notCalculated }))]).toEqual([notCalculated, null, null]);
    const newest = check({ calculation: 'c2' });
    expect([checkIn(refusal(409, 'FINDINGS_CHANGED', 'x', { check: newest })), checkIn(refusal(409, 'FINDINGS_CHANGED', 'x', { check: {} })), checkIn(refusal(409, 'RUN_CHANGED', 'x', { check: newest })), checkIn(noAnswer)]).toEqual([newest, null, null, null]);
  });

  it('names the later run that stands on this one', () => {
    const later = (run: object, isOwn = false) => laterRunIn(refusal(409, 'LATER_RUN_USES_IT', 'x', { run }), isOwn);
    expect([later({ id: 'r2', month: '2027-02' }), later({ month: '2027-02' }, true), later({ month: 'soon' })]).toEqual([{ id: 'r2', month: '2027-02', ownerOnly: false, type: undefined }, { id: undefined, month: '2027-02', ownerOnly: true, type: undefined }, null]);
    expect(laterRunIn(refusal(409, 'RUN_STATUS_CHANGED', 'x', { run: { month: '2027-02' } }), false)).toBeNull();
    expect([laterRunLabel({ month: '2027-02', ownerOnly: false }), laterRunLabel({ month: '2027-02', ownerOnly: true }), laterRunLabel({ month: '2027-02', ownerOnly: false, type: 'EXTRA' })]).toEqual(['Open February 2027', 'Open your own run of February 2027', 'Open the later run']);
  });

  it('closes the window when the run has moved on, or only the Owner goes on with it', () => {
    expect([refusal(409, 'RUN_STATUS_CHANGED', 'x'), refusal(409, 'PAYMENTS_STARTED', 'x'), refusal(409, 'WITH_THE_BANK', 'x'), refusal(403, 'OWNER_ONLY', 'x'), refusal(409, 'IN_A_FILE', 'x'), noAnswer].map(movesOn)).toEqual([true, true, true, true, false, false]);
  });

  it('is never said of a step that may have gone through', () => {
    expect(stepProblem(refusal(409, 'RUN_OUT_OF_DATE', 'Calculate again.'), SENDING)).toBe('The run was not sent for review. Calculate again.');
    expect(stepProblem(new Error('This step was not done, because no code was typed.'), SENDING)).toBe('The run was not sent for review. This step was not done, because no code was typed.');
    for (const error of [noAnswer, refusal(504, '', ''), refusal(500, 'INTERNAL', 'The server failed.')]) {
      expect(stepProblem(error, SENDING)).not.toContain(SENDING.not);
      expect(stepProblem(error, SENDING)).toContain(SENDING.look);
    }
  });

  it('of an approval says both totals when it is another one', () => {
    const changed = (netTotal: string) => approvalProblem(refusal(409, 'RUN_TOTAL_CHANGED', 'Check it.', { netTotal }), { netTotal: '39661.00' });
    expect(changed('40000.00')).toBe('The run was not approved. Check it. You were shown ₹39,661 net, and it is ₹40,000 now.');
    // Sent for review again with the same total.
    expect(changed('39661')).toBe('The run was not approved. Check it.');
    expect(approvalProblem(refusal(403, 'OWNER_ONLY', 'Only the Owner approves payroll here.'), { netTotal: '39661.00' })).toBe('The run was not approved. Only the Owner approves payroll here.');
  });
});

describe('a run of the payroll of before that is paid as a whole', () => {
  it('sends the total that was compared with the bank, and the day of the company', () => {
    expect(payOldRequest('r1', { reference: ' NEFT-1 ', date: '2027-02-05', netTotal: '6400.50' })).toMatchObject({ path: '/payroll/runs/r1/pay', body: { paymentReference: 'NEFT-1', paymentDate: '2027-02-05', expectedNetTotal: '6400.50' } });
    expect([payOldProblems({ reference: ' ', date: '2027-02-07' }, '2027-02-06'), payOldProblems({ reference: 'N1', date: '' }, '2027-02-06'), payOldProblems({ reference: 'N1', date: '2027-02-06' }, '2027-02-06')]).toEqual([
      { reference: 'Type the bank reference', date: 'The payment date cannot be in the future' }, { date: 'Choose the payment date' }, {},
    ]);
  });

  it('closes its window when the run is another one by now, or when it may be recorded already', () => {
    const shown = { netTotal: '6400.50' };
    expect(payOldProblem(refusal(409, 'RUN_TOTAL_CHANGED', 'x'), shown)).toBe('The run was not marked as paid. Its net total was ₹6,400.50 when you opened the window, and it has changed since. Compare the new total with what left the bank first.');
    expect(payOldProblem(refusal(409, 'RUN_STATUS_CHANGED', 'This run is paid.'), shown)).toBe('The run was not marked as paid. This run is paid.');
    expect(payOldProblem(noAnswer, shown)).toBe('No answer came. Look below whether the run is paid now, before you record it again.');
    // Without a code, or with a field that is wrong, what was typed stays.
    expect([payOldProblem(refusal(403, 'HR_CODE_REQUIRED', 'x'), shown), payOldProblem(refusal(400, 'VALIDATION_ERROR', 'x'), shown)]).toEqual([null, null]);
  });
});

it('payslips are given out to exactly the people who were shown', () => {
  expect(releaseRequest('r1', ['e1', 'e2'])).toMatchObject({ path: '/payroll/runs/r1/release', body: { employeeIds: ['e1', 'e2'] } });
});
