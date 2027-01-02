import { describe, expect, it } from 'vitest';
import {
  canUndoExpense, cashFirst, emptyExpense, expenseBody, expenseFacts, expenseNote, expenseProblems, isEmptyExpense, methodOf, savedText, shiftHint, toCashExpense, undoneAs, UNDO_EXPENSE, type CashExpense, type ExpenseForm,
} from './cash-expense';

const TODAY = '2027-01-03';
const form = (more: Partial<ExpenseForm> = {}): ExpenseForm => ({ ...emptyExpense('main', TODAY), amount: '250', note: ' Tea and snacks ', accountId: 'welfare', ...more });
const look = { method: 'Cash', accounts: [{ id: 'welfare' }], today: TODAY };
const expense = (more: Partial<CashExpense> = {}): CashExpense => ({ ...toCashExpense({ id: 'e1', entryNumber: 'JV-26-00041', status: 'POSTED', date: TODAY, shopId: 'main', amount: '250.00', account: { id: 'welfare', code: '5201', name: 'Staff welfare' }, paidFrom: { id: 'cash', code: '1131', name: 'Cash' }, method: 'Cash', note: 'Tea and snacks', reference: null, rejectionReason: null, createdBy: { id: 'me', name: 'Meena' } }), ...more });

describe('a new cash expense', () => {
  it('is nothing worth keeping before something is typed', () => {
    expect(isEmptyExpense({ ...emptyExpense('main', TODAY), accountId: 'welfare', method: 'Petty cash' })).toBe(true);
    for (const typed of [{ amount: '5' }, { note: 'Tea' }, { reference: '7' }]) expect(isEmptyExpense({ ...emptyExpense('main', TODAY), ...typed })).toBe(false);
  });

  it('says all at once what is missing', () => {
    expect(Object.keys(expenseProblems(emptyExpense('', ''), { ...look, method: '' })).sort()).toEqual(['accountId', 'amount', 'date', 'method', 'note', 'shopId']);
    expect(expenseProblems(form(), look)).toEqual({});
  });

  it('is more than nothing, not of tomorrow, and on an account that is in use', () => {
    expect(expenseProblems(form({ amount: '0.00' }), look)).toEqual({ amount: expect.stringMatching(/more than zero/) });
    expect(expenseProblems(form({ date: '2027-01-04' }), look)).toEqual({ date: expect.stringMatching(/future/) });
    expect(expenseProblems(form({ accountId: 'gone' }), look)).toEqual({ accountId: expect.any(String) });
  });

  it('is sent to the paisa, without what was left empty', () => {
    expect(expenseBody(form({ amount: '199.50' }), 'Cash')).toEqual({ shopId: 'main', accountId: 'welfare', amount: 199.5, method: 'Cash', date: TODAY, note: 'Tea and snacks' });
    expect(expenseBody(form({ amount: '12000.', reference: ' 77 ', approverId: 'asha' }), 'Cash')).toMatchObject({ amount: 12000, reference: '77', approverId: 'asha' });
  });

  it('starts with the cash of the drawer, also where petty cash stands first', () => {
    const modes = [{ name: 'Bank transfer', type: 'BANK' }, { name: 'A tin of petty cash', type: 'CASH' }, { name: 'Cash', type: 'CASH' }, { name: 'UPI', type: 'BANK' }];
    const sorted = cashFirst(modes);
    expect(sorted.map(({ name }) => name)).toEqual(['Cash', 'A tin of petty cash', 'Bank transfer', 'UPI']);
    expect([methodOf('', sorted), methodOf('UPI', sorted), methodOf('', [])]).toEqual(['Cash', 'UPI', 'Cash']);
    // One that is no longer among them is not sent.
    expect([methodOf('Old tin', sorted), methodOf('Old tin', [])]).toEqual(['Cash', 'Old tin']);
  });

  it('tells how short a till will be', () => expect(shiftHint('₹250.00')).toMatch(/short by ₹250\.00: write “expense”/));
});

describe('a saved cash expense', () => {
  it('says whether it waits for somebody', () => {
    expect([savedText(expense()), savedText(expense({ status: 'PENDING_APPROVAL' })), savedText(null)]).toEqual(['Expense JV-26-00041 saved', 'Expense JV-26-00041 sent for approval', 'The expense you sent before was saved']);
    expect([expenseNote(expense()), expenseNote(expense({ status: 'DRAFT', sentBackFor: 'No bill' }))]).toEqual([null, 'Its approver has sent it back: No bill. It is corrected or deleted on the website.']);
    expect(expenseNote(expense({ status: 'PENDING_APPROVAL' }))).toMatch(/once it is approved/);
  });

  it('shows what there is, and the account only where it has another name than the way to pay', () => {
    const facts = (one: CashExpense) => Object.fromEntries(expenseFacts(one, { money: (value) => `₹${value}`, shop: undefined }).map(({ label, value }) => [label, value]));
    expect(facts(expense())).toEqual({ Amount: '₹250', 'What for': 'Tea and snacks', Account: 'Staff welfare', 'Paid from': 'Cash', Day: '3 Jan 2027', 'Saved by': 'Meena' });
    expect(facts(expense({ paidFrom: 'Cash in hand' }))['Paid from']).toBe('Cash · Cash in hand');
  });

  it('reads one of which the server knows less', () => {
    expect(toCashExpense({ id: 'e2', account: null, paidFrom: null, createdBy: null })).toMatchObject({ id: 'e2', amount: 0, account: '', by: '', shopId: null });
  });
});

describe('taking a cash expense back', () => {
  const now = { can: (right: string) => right === 'accounting:post', isReadOnly: false };
  it('is for whoever writes in the books, and only of one that is posted', () => {
    expect(canUndoExpense(expense(), now)).toBe(true);
    expect([canUndoExpense(expense(), { ...now, can: () => false }), canUndoExpense(expense(), { ...now, isReadOnly: true })]).toEqual([false, false]);
    for (const status of ['DRAFT', 'PENDING_APPROVAL', 'CANCELLED']) expect(canUndoExpense(expense({ status }), now)).toBe(false);
  });

  it('was done by oneself only with the same reason and the same person', () => {
    const gone = expense({ status: 'CANCELLED', cancelReason: 'Typed twice', cancelledById: 'me' });
    expect([undoneAs('Typed twice', 'me')(gone), undoneAs('Typed twice', 'asha')(gone), undoneAs('Wrong amount', 'me')(gone), undoneAs('Typed twice', 'me')(expense()), undoneAs('Typed twice', 'me')(null)]).toEqual(['done', 'other', 'other', 'open', 'open']);
    expect(UNDO_EXPENSE.isFresh).toBe(true);
  });
});
