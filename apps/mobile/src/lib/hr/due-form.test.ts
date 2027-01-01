import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  approveRequest, approveText, bookAnswers, bookQuestions, DUE_FORM_WORDS, enteredSince, enteredText, fileCheckAsked, fileError, isConfirmed, lawText, listFileAsked, madeSince, madeText, moveProblems, moveRequest, moveStart, NOT_TICKED, noPayText, openChangedText,
  paymentContent, paymentProblems, paymentStart, paymentToSend, payRequest, pfFileAsked, takeBackRequest, WHOSE, type PaymentForm, type SentPayment,
} from './due-form';
import { inBooks, payment, pfDue, pfFile, taxDue } from './due-fixtures';
import { NotSentError } from '@/lib/errors';

const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/dues', file), 'utf8').replace(/\r/g, '');
const typed = (more: Partial<PaymentForm> = {}): PaymentForm => ({ ...paymentStart(pfDue(), '2027-02-12'), challan: 'CH-2', ...more });
const unpaid = (notBooked: string) => pfDue({ books: inBooks({ notThere: true, notBooked }) });

describe('the windows have the words of the website', () => {
  const { pay, move, takeBack, approve, undo, file } = DUE_FORM_WORDS;
  const problems = Object.values(paymentProblems({ ...typed(), amount: '', challan: '' }, true));
  it.each<[string, string[]]>([
    ['DueDialogs.tsx', [
      pay.title, `save="${pay.label}"`, pay.done, pay.about, pay.whose, ...WHOSE.flatMap(({ title, body }) => [title, body]), ...problems, move.title, move.done, move.noLaw, 'By the law it is ', ...Object.values(moveProblems({ ...moveStart(pfDue()), dueOn: '' })),
      takeBack.title, `save="${takeBack.label}"`, takeBack.done, takeBack.about, takeBack.inBooks, approve.title, approve.done, ...approveText(2).split(' (2 people)'), file.stops.title, file.stops.body, file.warnings, file.signAtEnd,
      'Interest (optional)', 'Fee or damages (optional)', 'Challan number', 'Without interest and fee. ', 'In the file', 'The file was not made', 'Approved on',
    ]],
    ['DueDrawer.tsx', [pay.title, move.title, undo.label, undo.done]],
    ['DueMoney.tsx', [pay.notBooked, pay.noPay, pay.knows, ' stand in the books already.', ' of this is professional tax that no salary took.', bookQuestions(pfDue({ books: inBooks() }), true, true).known ?? '-']],
    ['DueLists.tsx', ['The list was not made. Try again.', "'Excel'", "'CSV'"]],
  ])('from %s', (source, words) => {
    const text = website(source);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
  });
});

describe('entering a payment', () => {
  it('begins with what is still open, today', () => {
    expect(paymentStart(pfDue(), '2027-02-12')).toEqual({ paidOn: '2027-02-12', amount: '5320.00', interest: '', fee: '', challan: '', holdsHidden: '' });
  });

  it('needs an amount and the number of the challan, and from the Owner whose it is', () => {
    expect(paymentProblems(typed(), false)).toEqual({});
    expect(Object.keys(paymentProblems(typed({ amount: '12345678901', interest: '.', fee: '12345678901', challan: ' ' }), true))).toEqual(['amount', 'fee', 'challan', 'holdsHidden']);
    expect(paymentProblems(typed({ holdsHidden: 'NO' }), true)).toEqual({});
  });

  it('can be for interest alone: whether anything was paid at all the server says', () => {
    expect(paymentProblems(typed({ amount: '0', interest: '250' }), false)).toEqual({});
    expect(paymentContent(typed({ amount: '0', interest: '250' }), {})).toMatchObject({ amount: '0', interest: '250' });
  });

  it('sends what was typed and leaves out what was not', () => {
    expect(paymentContent(typed({ amount: '5320.', challan: '  CH  2 ' }), {})).toEqual({ paidOn: '2027-02-12', amount: '5320', challan: 'CH 2' });
    expect(paymentContent(typed({ interest: '12.5', fee: '.5', holdsHidden: 'NO' }), { booksAccountId: 'bank' })).toEqual({ paidOn: '2027-02-12', amount: '5320.00', interest: '12.5', fee: '0.5', challan: 'CH-2', holdsHidden: false, booksAccountId: 'bank' });
    expect(payRequest(pfDue(), paymentContent(typed(), {}), { knowsBooks: true }, 'k1')).toEqual({ path: '/payroll/dues/PF-2027-01/paid', body: { paidOn: '2027-02-12', amount: '5320.00', challan: 'CH-2', knowsBooks: true, key: 'k1' } });
  });

  it('says what else is open since the window was opened', () => {
    expect([openChangedText(pfDue(), pfDue()), openChangedText(pfDue(), pfDue({ paid: '9000.00' }))]).toEqual([null, 'This changed while the window was open: ₹320 is open now, not ₹5,320.']);
  });
});

describe('the questions about the books', () => {
  const none = { unpaid: null, known: null };

  it('are asked only on a day on which the books are in use, and where there is something to confirm', () => {
    expect([bookQuestions(unpaid('9320.00'), false, true), bookQuestions(pfDue({ books: inBooks() }), true, false)]).toEqual([none, none]);
    expect(bookQuestions(unpaid('9320.00'), true, false)).toEqual({ unpaid: '₹9,320 of unpaid PF stand in the books already.', known: null });
    expect(bookQuestions(pfDue({ books: inBooks({ mustKnow: 'It is for one person.' }) }), true, false).known).toBe('It is for one person.');
    expect(bookQuestions(pfDue({ books: inBooks() }), true, true).known).toMatch(/^Everybody who can open the books sees this payment/);
  });

  it('count only for the amount and the sentence that stood there', () => {
    const before = bookQuestions(unpaid('9320.00'), true, false);
    const said = { ...NOT_TICKED, unpaid: before.unpaid ?? '' };
    expect([isConfirmed(none, NOT_TICKED), isConfirmed(before, NOT_TICKED), isConfirmed(before, said)]).toEqual([true, false, true]);
    expect([bookAnswers(before, said), bookAnswers(before, NOT_TICKED), bookAnswers(none, said)]).toEqual([{ unpaidInBooks: true }, {}, {}]);
    // Another run was approved meanwhile: the yes was not about this amount.
    const after = bookQuestions(unpaid('12000.00'), true, false);
    expect([isConfirmed(after, said), bookAnswers(after, said)]).toEqual([false, {}]);
  });

  it('do not hold back a word about tax that no salary took', () => {
    expect([noPayText(inBooks({ noPay: '690.00' }), true)?.split('.')[0], noPayText(inBooks({ noPay: '690.00' }), false), noPayText(inBooks(), true), noPayText(null, true)]).toEqual(['₹690 of this is professional tax that no salary took', null, null, null]);
  });
});

describe('one payment is entered once', () => {
  let made = 0;
  const newKey = () => `k${(made += 1)}`;
  const content = (more: Partial<PaymentForm> = {}) => paymentContent(typed(more), {});
  const send = (last: SentPayment | null, more: Partial<PaymentForm> = {}, due = pfDue()) => paymentToSend(last, due, content(more), newKey);
  const lost = (sent: SentPayment): SentPayment => ({ ...sent, isLost: true });

  it('sent again it has the same key, and after a refusal another one gets its own', () => {
    const first = send(null);
    expect(send(first).request.key).toBe(first.request.key);
    expect(send(first, { challan: 'CH-3' }).request.key).not.toBe(first.request.key);
    expect(send(first, {}, pfDue({ id: 'PF-2027-02' })).request.key).not.toBe(first.request.key);
  });

  it('while an answer is missing, whatever is typed keeps the key, so that the server enters only one of the two', () => {
    const first = lost(send(null));
    const second = send(first, { challan: 'CH-3', amount: '1000' });
    expect([second.request.key, second.isLost, second.challans]).toEqual([first.request.key, true, ['CH-2', 'CH-3']]);
    expect(send(second).request.key).toBe(first.request.key);
  });

  it('is found in the list once it is there, and told from those that were there before', () => {
    const sent = send(null, { challan: 'CH-1' });
    const own = payment({ id: 'pay-2', amount: '5320.00' });
    // The one with the same number that was there before is not it.
    expect(enteredSince(lost(sent), pfDue())).toBeNull();
    expect(enteredSince(lost(sent), pfDue({ payments: [payment(), own] }))).toBe(own);
    expect([enteredSince(sent, pfDue({ payments: [own] })), enteredSince(null, pfDue()), enteredSince(lost(sent), pfDue({ payments: null }))]).toEqual([null, null, null]);
    // Taken back it was there too, and the server would answer for its key that all is done.
    const takenBack = payment({ id: 'pay-3', takenBack: { by: 'Ravi', at: '2027-02-12T06:00:00.000Z', reason: 'Wrong' } });
    expect(enteredSince(lost(sent), pfDue({ payments: [takenBack] }))).toBe(takenBack);
    expect(enteredText(own)).toBe('Challan CH-1 over ₹5,320 is in the list now, so it was entered. Go back to look at it.');
  });
});

describe('the last day', () => {
  it('is sent with the version that was on the screen, and as none when it is that of the law', () => {
    const due = pfDue({ dueOn: '2027-02-20' });
    const form = { ...moveStart(due), reason: ' More time ' };
    expect(moveRequest(due, { ...form, dueOn: '2027-02-28' })).toEqual({ method: 'PATCH', path: '/payroll/dues/PF-2027-01', body: { dueOn: '2027-02-28', reason: 'More time', version: 3 } });
    expect(moveRequest(due, { ...form, dueOn: '2027-02-15' }).body).toMatchObject({ dueOn: null });
  });

  it('needs a day and a reason, and says what the law says', () => {
    expect(moveProblems(moveStart(pfDue({ dueOn: null })))).toEqual({ dueOn: 'Choose a day.', reason: 'Write why.' });
    expect([lawText(moveStart(pfDue())), lawText(moveStart(pfDue({ dueByLaw: null })))]).toEqual(['By the law it is 15 Feb 2027.', 'The day of the law is not known for this month.']);
  });
});

describe('the other steps', () => {
  it('name the payment, the file and the day', () => {
    expect(takeBackRequest(pfDue(), 'pay-1', 'Typed twice')).toEqual({ path: '/payroll/dues/PF-2027-01/paid/pay-1/take-back', body: { reason: 'Typed twice' } });
    expect([approveRequest(pfDue(), 'f1', '2027-02-12'), approveRequest(pfDue(), 'f1', null)].map(({ body }) => body)).toEqual([{ approvedOn: '2027-02-12' }, { approvedOn: null }]);
    expect([approveText(1), approveText(null)].map((text) => text.split('. ')[0])).toEqual(['From then on everybody in this file (1 person) counts as filed', 'From then on everybody in this file counts as filed']);
  });

  it('ask for the file for PF by what it is, and call it as the website does', () => {
    expect(fileCheckAsked(pfDue(), { what: 'ARREARS', ownerOnly: true })).toEqual({ path: '/payroll/dues/PF-2027-01/file-check', params: { what: 'ARREARS', ownerOnly: true } });
    expect(pfFileAsked(pfDue(), { what: 'MONTH', ownerOnly: false }, false)).toEqual({ method: 'POST', path: '/payroll/dues/PF-2027-01/file', body: { what: 'MONTH', ownerOnly: false, signAtEnd: false }, name: 'pf-return-2027-01.txt' });
    expect(pfFileAsked(pfDue(), { what: 'ARREARS', ownerOnly: true }, true).name).toBe('pf-arrears-2027-01-owner.txt');
  });

  it('ask for a list of one place, or of all', () => {
    expect(listFileAsked(taxDue(), { name: 'Madurai', placeId: 'm' }, 'xlsx')).toEqual({ method: 'POST', path: '/payroll/dues/PROFESSIONAL-2026-10/list', body: { format: 'xlsx', placeId: 'm' }, name: 'professional-tax-madurai-2026-10.xlsx' });
    expect(listFileAsked(pfDue({ kind: 'WELFARE_FUND', id: 'WELFARE-2026-12', month: '2026-12' }), { name: 'Welfare fund' }, 'csv')).toMatchObject({ body: { format: 'csv' }, name: 'welfare-fund-2026-12.csv' });
    // A name in Tamil letters has nothing for the name of a file.
    expect(listFileAsked(taxDue(), { name: 'மதுரை', placeId: 'm' }, 'csv').name).toBe('professional-tax-2026-10.csv');
  });

  it('say of a file without an answer that it may have been written down', () => {
    const refused = { response: { status: 409, data: { error: { code: 'FILE_STOPPED', message: 'The file cannot be made yet.' } } } };
    const notSent = new NotSentError('No signal');
    expect([fileError(refused), fileError(notSent)]).toEqual([refused, notSent]);
    expect(fileError({ isAxiosError: true, request: {}, message: 'Network Error' })).toEqual(new Error(DUE_FORM_WORDS.file.lost));
  });

  it('find a file that was made without reaching the phone, and take no other for it', () => {
    const asked = { what: 'MONTH', ownerOnly: false } as const;
    const files = [pfFile({ id: 'f3', what: 'ARREARS' }), pfFile({ id: 'f2' }), pfFile()];
    expect(madeSince(['f1'], { files }, asked)).toBe(files[1]);
    expect([madeSince(['f1', 'f2'], { files }, asked), madeSince(['f1', 'f2', 'f3'], { files: [pfFile({ id: 'f4', ownerOnly: true }), ...files] }, asked)]).toEqual([null, null]);
    expect(madeText(files[1])).toMatch(/has not reached this phone\. Made by Meena Iyer on 11 Feb 2027\. The return is not approved yet\. The list keeps no copy of it/);
  });
});
