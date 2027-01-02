/** Cash and bank from the books (lib/cash-book), cash expenses (lib/cash-expense) and the days of a shop that are counted (hooks/use-store-closing). */
import { amount, amounts, list, moment, one, text, z, type Answer } from './shape';

const sides = z.object({ debit: amount, credit: amount });

export const trialBalance = one(
  'books.trialBalance',
  'GET',
  '/accounting/reports/trial-balance',
  z.object({ to: moment, rows: z.array(z.object({ accountId: text, name: text, accountType: z.nullable(text), period: sides, closing: sides })) }),
);

/** One page of it, the newest line first. */
export const ledgerPage = one(
  'books.ledger',
  'GET',
  '/accounting/reports/general-ledger',
  z.object({
    openingBalance: amount,
    closingBalance: amount,
    totals: sides,
    nextCursor: z.nullable(text),
    lines: z.array(
      z.object({
        entryId: text,
        sourceId: text,
        sourceType: text,
        postingDate: moment,
        reference: z.nullable(text),
        description: z.nullable(text),
        remarks: z.nullable(text),
        shopId: z.nullable(text),
        debit: amount,
        credit: amount,
        balance: amount,
      }),
    ),
  }),
);

export const bankList = list('books.banks', '/accounting/bank-accounts', z.object({ glAccountId: text, bankName: text, accountNumber: text, statement: z.object({ unreconciled: z.number() }) }), 'whole');

const account = z.nullable(z.object({ id: text, code: text, name: text }));
const expense = z.object({
  id: text,
  entryNumber: text,
  status: text,
  date: moment,
  shopId: z.nullable(text),
  amount,
  account,
  paidFrom: account,
  method: z.nullable(text),
  note: z.nullable(text),
  reference: z.nullable(text),
  rejectionReason: z.nullable(text),
  createdBy: z.nullable(z.object({ id: text, name: text })),
});
export const expenseList = list('expense.list', '/accounting/cash-expenses', expense);
export const expenseCreate = one('expense.create', 'POST', '/accounting/cash-expenses', expense);
export const expenseApprovers = list('expense.approvers', '/accounting/cash-expenses/approvers', z.object({ id: text, name: text }), 'whole');

const shift = z.object({ id: text, status: text, posProfile: z.nullable(z.object({ name: text })), actualCash: z.nullable(amount), variance: amount, varianceReason: z.nullable(text) });
export const closingList = list(
  'closing.list',
  '/store-closings',
  z.object({
    id: text,
    shopId: text,
    closingDate: moment,
    status: text,
    openingCash: amount,
    cashRefunds: amount,
    cashExpenses: amount,
    expectedCash: amount,
    actualCash: z.nullable(amount),
    variance: amount,
    varianceReason: z.nullable(text),
    paymentTotals: z.nullable(amounts),
    submittedById: z.nullable(text),
    rejectionReason: z.nullable(text),
    shifts: z.array(shift),
  }),
  'whole',
);

export type TrialBalanceAnswer = Answer<typeof trialBalance>;
export type ExpenseAnswer = Answer<typeof expenseList>;
