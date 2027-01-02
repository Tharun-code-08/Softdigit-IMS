/**
 * A small expense paid in cash, such as tea or a taxi: what is typed, what is sent, and how a saved one is shown and taken back. The server makes one entry in the books of
 * it, and the store closing of that day expects so much less in the drawer. Pure, tested in cash-expense.test.ts; hooks/use-cash-expenses reads and sends.
 */
import type { ExpenseAnswer } from '@/contracts/books';
import type { FieldErrors } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import type { ActionContext } from '@/lib/kit/actions';
import { amountOf } from '@/lib/kit/money-field';
import type { StepRules, Standing } from '@/lib/kit/step-rules';
import { effectiveMethod } from '@/lib/payment-form';
import { figure } from '@/lib/report-page';

export type ExpenseForm = {
  shopId: string;
  amount: string;
  /** What it was for. */
  note: string;
  accountId: string;
  /** The name of a way to pay. '': the one that the form has chosen. */
  method: string;
  date: string;
  /** The number on the bill. */
  reference: string;
  /** Only once the server has asked who approves it. */
  approverId: string;
};
export const emptyExpense = (shopId: string, today: string): ExpenseForm => ({ shopId, amount: '', note: '', accountId: '', method: '', date: today, reference: '', approverId: '' });
/** The shop, the day, the account and the way to pay are quickly chosen again. */
export const isEmptyExpense = ({ amount, note, reference }: ExpenseForm): boolean => ![amount, note, reference].some((text) => text.trim());

/** The server takes no more letters. */
export const NOTE_MOST = 300;
export const NUMBER_MOST = 100;

/** `method`: the one that is chosen, or the first of `cashFirst`. `accounts`: the expense accounts that are in use. A draft can hold one that no longer is. */
export function expenseProblems(form: ExpenseForm, { method, accounts, today }: { method: string; accounts: readonly { id: string }[]; today: string }): FieldErrors {
  const amount = amountOf(form.amount);
  return {
    ...(form.shopId ? {} : { shopId: 'Choose the shop' }),
    ...(amount === null ? { amount: 'Enter the amount' } : amount <= 0 ? { amount: 'The amount must be more than zero' } : {}),
    ...(form.note.trim() ? {} : { note: 'Say what it was for' }),
    ...(accounts.some(({ id }) => id === form.accountId) ? {} : { accountId: 'Choose the account' }),
    ...(method ? {} : { method: 'Choose how it was paid' }),
    ...(!form.date ? { date: 'Choose the day' } : form.date > today ? { date: 'The day can’t be in the future' } : {}),
  };
}

export type ExpenseBody = { shopId: string; accountId: string; amount: number; method: string; date: string; note: string; reference?: string; approverId?: string };
/** Call it once `expenseProblems` has found nothing. */
export const expenseBody = ({ shopId, accountId, amount, note, date, reference, approverId }: ExpenseForm, method: string): ExpenseBody => ({
  shopId, accountId, amount: amountOf(amount) ?? 0, method, date, note: note.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}), ...(approverId ? { approverId } : {}),
});

type Mode = { name: string; type: string };
/** The ways to pay, those in cash first. Cash itself stands before petty cash, as an expense starts with the first one. */
export function cashFirst<M extends Mode>(modes: readonly M[]): M[] {
  const place = ({ name, type }: Mode) => (type !== 'CASH' ? 2 : name.trim().toLowerCase() === 'cash' ? 0 : 1);
  return [...modes].sort((one, other) => place(one) - place(other));
}

/** The way to pay that is sent. A draft can hold one that is gone: the server would take the money from the first bank account for it. `modes`: as `cashFirst` sorts them, none while they are not known. */
export const methodOf = (chosen: string, modes: readonly Mode[]): string => effectiveMethod(modes.length === 0 || modes.some(({ name }) => name === chosen) ? chosen : '', modes);

/** Said while a till is open in that shop, as a shift counts only what it has sold. Nobody can tell here whether the money comes out of the till. */
export const shiftHint = (amount: string): string =>
  `A till is open in this shop. If the money comes out of it, its count will be short by ${amount}: write “expense” as the reason. The store closing knows of it by itself.`;

export type CashExpense = {
  id: string;
  number: string;
  status: string;
  date: string;
  shopId: string | null;
  amount: number;
  account: string;
  paidFrom: string;
  method: string;
  note: string;
  reference: string;
  /** Why its approver has sent it back. */
  sentBackFor: string;
  by: string;
  /** Only when its entry was read: why and by whom it was taken back. */
  cancelReason?: string | null;
  cancelledById?: string | null;
};

export const toCashExpense = (raw: ExpenseAnswer): CashExpense => ({
  id: raw.id ?? '',
  number: raw.entryNumber ?? '',
  status: raw.status ?? '',
  date: raw.date ?? '',
  shopId: raw.shopId ?? null,
  amount: figure(raw.amount),
  account: raw.account?.name ?? '',
  paidFrom: raw.paidFrom?.name ?? '',
  method: raw.method ?? '',
  note: raw.note ?? '',
  reference: raw.reference ?? '',
  sentBackFor: raw.rejectionReason ?? '',
  by: raw.createdBy?.name ?? '',
});

/** Null: it was found by asking, after a lost answer. */
export function savedText(expense: Pick<CashExpense, 'number' | 'status'> | null): string {
  if (!expense) return 'The expense you sent before was saved';
  return expense.status === 'PENDING_APPROVAL' ? `Expense ${expense.number} sent for approval` : `Expense ${expense.number} saved`;
}

/** Every one that is posted needs no word in the list. */
export const isPosted = ({ status }: Pick<CashExpense, 'status'>): boolean => status === 'POSTED';

/** What there is to know of one, in the window of whoever may not read the books too. */
export const expenseFacts = (expense: CashExpense, { money, shop }: { money: (value: number) => string; shop: string | undefined }): { label: string; value: string }[] =>
  [
    { label: 'Amount', value: money(expense.amount) },
    { label: 'What for', value: expense.note },
    { label: 'Account', value: expense.account },
    { label: 'Paid from', value: expense.paidFrom && expense.paidFrom !== expense.method ? [expense.method, expense.paidFrom].filter(Boolean).join(' · ') : expense.method },
    { label: 'Day', value: formatDate(expense.date) },
    { label: 'Bill number', value: expense.reference },
    { label: 'Shop', value: shop ?? '' },
    { label: 'Saved by', value: expense.by },
  ].filter(({ value }) => value !== '');

/** What becomes of one that is not in the books, or no longer. */
export function expenseNote({ status, sentBackFor }: Pick<CashExpense, 'status' | 'sentBackFor'>): string | null {
  if (status === 'PENDING_APPROVAL') return 'It is in the books once it is approved. If the money came out of the drawer, the store closing counts it already.';
  if (status === 'DRAFT') return `Its approver has sent it back${sentBackFor ? `: ${sentBackFor}` : ''}. It is corrected or deleted on the website.`;
  return status === 'CANCELLED' ? 'It was taken back, and counts nowhere any more.' : null;
}

/** Whoever writes in the books may take one back. Whether its day is counted only the server knows, and says. */
export const canUndoExpense = (expense: Pick<CashExpense, 'status'>, now: Pick<ActionContext, 'can' | 'isReadOnly'>): boolean => isPosted(expense) && !now.isReadOnly && now.can('accounting:post');

/** One's own doing only with the same reason and the same person. */
export const undoneAs = (reason: string, userId: string) => (expense: CashExpense | null): Standing => {
  if (expense?.status !== 'CANCELLED') return 'open';
  return expense.cancelReason === reason && (expense.cancelledById ?? userId) === userId ? 'done' : 'other';
};
export const UNDO_EXPENSE: StepRules<CashExpense> = { done: ({ number }) => `Expense ${number} taken back`, other: 'Somebody else has taken this expense back already.', isFresh: true };
