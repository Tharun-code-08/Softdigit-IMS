import { describe, expect, it } from 'vitest';
import { canSend, firstPaid, sendToBankRequest, settleProblems, settleRequest, settlesOf } from './bank-pay';
import { account, payment } from './run-fixtures';

const TODAY = '2027-02-05';
const [asha, bala] = [payment('1', 'Asha Rao'), payment('2', 'Bala Kumar', { amount: '7598.00', accountNow: account('new', '4321') })];

describe('paying from a connected bank', () => {
  it('sends each account that was shown, the total, and who was checked', () => {
    expect(sendToBankRequest('r1', { payments: [asha, bala], files: [{ id: 'f1' }], checked: [bala], inBooks: { booksAccountId: 'hdfc' } })).toMatchObject({
      path: '/payroll/runs/r1/bank-release',
      body: { payments: [{ id: '1', bankAccountId: 'a1' }, { id: '2', bankAccountId: 'new' }], expectedTotal: '16598.00', notPaidBy: ['f1'], firstTime: ['2'], booksAccountId: 'hdfc' },
    });
  });

  it('is for people with an account that can be used, and asks about each new one', () => {
    expect([canSend(asha), canSend({ ...asha, accountNow: null }), canSend({ ...asha, problem: 'The account number cannot be read.' })]).toEqual([true, false, false]);
    expect(firstPaid([asha, bala], { firstTime: ['2', '9'] }).map(({ id }) => id)).toEqual(['2']);
  });
});

describe('what the bank did with a payment', () => {
  const sent = (status: 'QUEUED' | 'SENDING' | 'AT_BANK' | 'AWAITING_APPROVAL', maySettle = true) => settlesOf({ state: 'SENT', bank: { status, message: null, at: '' } }, maySettle);

  it('is said only by whoever may, once the bank has it, and never that it is not paid while it waits for its approval there', () => {
    expect([sent('QUEUED'), sent('SENDING'), sent('AT_BANK'), sent('AWAITING_APPROVAL'), sent('AT_BANK', false)]).toEqual([[], [], ['PAID', 'NOT_PAID'], ['PAID'], []]);
    expect(settlesOf({ state: 'PAID', bank: { status: 'AT_BANK', message: null, at: '' } }, true)).toEqual([]);
  });

  it('needs a day that has come, and how somebody knows that it was not paid', () => {
    const problems = (as: 'PAID' | 'NOT_PAID', date: string, text: string) => Object.keys(settleProblems({ as, date, text }, TODAY));
    expect([problems('PAID', TODAY, ''), problems('PAID', '2027-02-06', ''), problems('NOT_PAID', '', ' ')]).toEqual([[], ['date'], ['date', 'text']]);
  });

  it('goes with the number of the statement, or with the reason', () => {
    const body = (as: 'PAID' | 'NOT_PAID', text: string) => settleRequest('p1', { as, date: TODAY, text }).body;
    expect([body('PAID', ' N1 '), body('PAID', ' '), body('NOT_PAID', 'Not on the statement')]).toEqual([{ as: 'PAID', date: TODAY, reference: 'N1' }, { as: 'PAID', date: TODAY }, { as: 'NOT_PAID', date: TODAY, reason: 'Not on the statement' }]);
    expect(settleRequest('p1', { as: 'PAID', date: TODAY, text: '' }).path).toBe('/payroll/payments/p1/bank-answer');
  });
});
