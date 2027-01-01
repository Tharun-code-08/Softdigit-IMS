import { describe, expect, it } from 'vitest';
import { TO_BANK } from './bank-pay';
import {
  CHANGING, changeProblems, changeRequest, howOf, MAKING, notReadyIn, oneFileOf, paymentFileRequest, paymentProblem, recordedText, RECORDING, recordProblems, recordRequest, type PaidWay,
} from './payment-requests';
import { account, noAnswer, payment, refusal } from './run-fixtures';

const TODAY = '2027-02-05';
const [asha, bala] = [payment('1', 'Asha Rao'), payment('2', 'Bala Kumar', { amount: '7598.00' })];
const inFile = (one: typeof asha, no: number) => ({ ...one, fileId: `f${no}` });

describe('recording how people were paid', () => {
  const typed = { date: '2027-02-04', reference: ' N1 ' };
  const body = (way: PaidWay, payments = [asha, bala], files: { id: string }[] = [], inBooks = {}) => recordRequest('r1', { ...typed, way, payments, files, inBooks }).body;

  it('sends who, how, when, and the total that was shown', () => {
    expect(recordRequest('r1', { ...typed, way: 'BANK', payments: [asha, bala], files: [], inBooks: {} })).toMatchObject({ path: '/payroll/runs/r1/payments', isOne: true });
    expect(body('BANK')).toEqual({ ids: ['1', '2'], how: 'BANK', date: '2027-02-04', reference: 'N1', fileId: null, notPaidBy: [], expectedTotal: '16598.00' });
  });

  it('by a file names that file, and by hand those that people leave by it', () => {
    const both = [inFile(asha, 1), inFile(bala, 1)];
    expect(body('FILE', both)).toMatchObject({ how: 'BANK', fileId: 'f1', notPaidBy: [] });
    expect(body('UPI', both, [{ id: 'f1' }])).toMatchObject({ how: 'UPI', fileId: null, notPaidBy: ['f1'] });
    expect([oneFileOf(both), oneFileOf([inFile(asha, 1), inFile(bala, 2)]), oneFileOf([inFile(asha, 1), bala]), oneFileOf([asha, bala]), oneFileOf([])]).toEqual(['f1', null, null, null, null]);
  });

  it('in cash has no reference, also when one was typed before', () => {
    expect(body('CASH')).toMatchObject({ how: 'CASH', reference: null });
    expect([howOf(''), howOf('FILE'), howOf('CHEQUE')]).toEqual([null, 'BANK', 'CHEQUE']);
  });

  it('says to the books only what was asked', () => {
    expect(body('BANK', [asha], [], { booksAccountId: 'hdfc', unpaidInBooks: true })).toMatchObject({ booksAccountId: 'hdfc', unpaidInBooks: true });
    expect(body('BANK')).not.toHaveProperty('booksAccountId');
  });

  it('needs a way, a day that is not after today, and a reference', () => {
    const problems = (way: PaidWay | '', date: string, reference: string) => recordProblems({ way, date, reference }, TODAY);
    expect([problems('', TODAY, ''), problems('BANK', '2027-02-06', ' '), problems('UPI', '', 'N1'), problems('CASH', TODAY, '')]).toEqual([
      { way: 'Choose how it was paid.' }, { date: 'The day cannot be after today.', reference: 'Type the reference.' }, { date: 'Choose a day.' }, {},
    ]);
  });

  it('says how many payslips were given out with it', () => {
    expect([recordedText(1, 0), recordedText(2, 1), recordedText(3, 3), recordedText(2, undefined)]).toEqual(['Recorded for 1 person', 'Recorded for 2 people, 1 payslip given out', 'Recorded for 3 people, 3 payslips given out', 'Recorded for 2 people']);
  });
});

describe('a bank file', () => {
  it('sends the number that it will have, and each account that was shown', () => {
    const lines = [{ ...asha, accountNow: account('new', '4321') }, bala];
    expect(paymentFileRequest('r1', { format: 'csv', no: 2, lines, files: [{ id: 'f1' }], otherwise: 'salaries-2027-01-file-2.csv' })).toEqual({
      path: '/payroll/runs/r1/payment-file', method: 'POST', otherwise: 'salaries-2027-01-file-2.csv',
      body: { format: 'csv', no: 2, payments: [{ id: '1', bankAccountId: 'new' }, { id: '2', bankAccountId: 'a2' }], notPaidBy: ['f1'], expectedTotal: '16598.00' },
    });
  });

  it('names who cannot stand in it, also when the refusal comes as bytes', () => {
    const people = [{ employeeId: '1', name: 'Asha Rao', text: 'The account number of Asha Rao cannot be read.' }];
    const words = { success: false, error: { code: 'FILE_NOT_READY', message: '1 person cannot stand in the file.', details: { people } } };
    expect(notReadyIn({ response: { status: 409, data: new TextEncoder().encode(JSON.stringify(words)).buffer } })).toEqual(people);
    // Another refusal has names without a reason.
    expect([notReadyIn(refusal(409, 'ACCOUNT_CHANGED', 'x', { people: ['Asha Rao'] })), notReadyIn(noAnswer)]).toEqual([[], []]);
  });
});

describe('a change of one payment', () => {
  const change = { reason: ' Account closed ', date: TODAY, files: [] };

  it('goes to an address of its own, with the reason', () => {
    expect(changeRequest('p1', { ...change, step: 'hold', files: [{ id: 'f1' }] })).toMatchObject({ path: '/payroll/payments/p1/hold', body: { reason: 'Account closed', notPaidBy: ['f1'] } });
    expect(changeRequest('p1', { ...change, step: 'release' })).toMatchObject({ path: '/payroll/payments/p1/release', body: { reason: 'Account closed' } });
    expect(changeRequest('p1', { ...change, step: 'MISTAKE' })).toMatchObject({ path: '/payroll/payments/p1/undo', body: { reason: 'Account closed', as: 'MISTAKE', date: TODAY } });
    expect(changeRequest('p1', { ...change, step: 'CAME_BACK', booksAccountId: 'hdfc' }).body).toEqual({ reason: 'Account closed', as: 'CAME_BACK', date: TODAY, booksAccountId: 'hdfc' });
  });

  it('needs a reason, and for one that is undone a day since the payment', () => {
    const problems = (step: 'hold' | 'CAME_BACK', reason: string, date: string) => changeProblems({ step, reason, date }, { paidOn: '2027-02-03', today: TODAY });
    const day = 'Choose a day from the payment to today.';
    expect([problems('hold', ' ', ''), problems('CAME_BACK', 'x', '2027-02-02'), problems('CAME_BACK', 'x', '2027-02-06'), problems('CAME_BACK', 'x', ''), problems('CAME_BACK', 'x', '2027-02-03')]).toEqual([{ reason: 'Write why.' }, { date: day }, { date: day }, { date: day }, {}]);
  });
});

describe('a refusal about payments', () => {
  it('closes the window when the list was another one, with the words of the server', () => {
    for (const code of ['PAYMENTS_CHANGED', 'FILES_CHANGED', 'ACCOUNT_CHANGED', 'RUN_TOTAL_CHANGED', 'RUN_STATUS_CHANGED', 'IN_A_FILE', 'PAYMENTS_STARTED', 'OWNER_ONLY', 'OWN_RECORD']) expect(paymentProblem(refusal(409, code, 'Look again.'), RECORDING), code).toBe('The payment was not recorded. Look again.');
    expect(paymentProblem(refusal(404, 'NOT_FOUND', 'Payment not found.'), CHANGING)).toBe('The payment was not changed. Payment not found.');
  });

  it('closes the window of a bank that is not there any more, which goes with it', () => {
    for (const [status, code] of [[409, 'BANK_NOT_CONNECTED'], [403, 'PAYROLL_OFF']] as const) expect(paymentProblem(refusal(status, code, 'No bank is connected.'), TO_BANK), code).toBe('These salaries were not sent to the bank. No bank is connected.');
    expect(paymentProblem(refusal(409, 'OVER_BANK_LIMIT', 'x'), TO_BANK)).toBeNull();
  });

  it('leaves it open for what can be put right in it, such as a code that was not typed', () => {
    for (const [status, code] of [[403, 'HR_CODE_REQUIRED'], [400, 'VALIDATION_ERROR'], [409, 'PAY_ACCOUNT_MISSING'], [409, 'FILE_NOT_READY'], [503, 'SERVICE_UNAVAILABLE']] as const) expect(paymentProblem(refusal(status, code, 'x'), MAKING), code).toBeNull();
    expect(paymentProblem(new Error('This step was not done, because no code was typed.'), RECORDING)).toBeNull();
  });

  it('is never said of what may have gone through: then the list comes first', () => {
    expect(paymentProblem(noAnswer, RECORDING)).toBe('No answer came. Look at the list whether the payment is recorded, before you record it again.');
    expect(paymentProblem(refusal(504, '', ''), MAKING)).toBe('No answer came. Look under Files whether it was made. A file that was made counts, also when you did not get it.');
    const failed = paymentProblem(refusal(500, 'INTERNAL', 'The server failed.'), CHANGING);
    expect(failed).toContain('It may have gone through all the same. Look at the list whether it is saved.');
    expect(failed).not.toContain(CHANGING.not);
  });
});
