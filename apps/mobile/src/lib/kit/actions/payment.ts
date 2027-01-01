import { needs, needsBills, type ActionContext, type RecordAction } from '@/lib/kit/actions';
import type { Standing } from '@/lib/kit/step-rules';

/** Money that a customer has paid, or that a supplier was paid (lib/payment-record). */
export type PaymentFacts = {
  id: string;
  number: string;
  party: { email: string | null } | null;
  bill: { status: string | null } | null;
  /** It was made by a payment entry, which is undone as a whole. */
  paymentEntryId: string | null;
  /** From a bill of the till. */
  isCounterSale: boolean;
  reversedAt: string | null;
  reversedById: string | null;
  reversalReason: string | null;
};
export type PaymentAction = 'email' | 'reverse';

/** A payment that was taken back is only shown, shared and printed. */
export const canBeEmailed = ({ reversedAt, party }: PaymentFacts): boolean => !reversedAt && Boolean(party?.email?.trim());
/** What is true of both sides. The till takes goods back with a return. */
export const canBeReversed = ({ reversedAt, paymentEntryId, isCounterSale, bill }: PaymentFacts): boolean => !reversedAt && !paymentEntryId && !isCounterSale && bill?.status !== 'VOID';

/** It is one's own doing only with the same reason and the same person. */
export const reversedAs = (reason: string, userId: string) => (payment: PaymentFacts | null): Standing => {
  if (!payment?.reversedAt) return 'open';
  return payment.reversedById === userId && payment.reversalReason === reason ? 'done' : 'other';
};
/** Until the reason is known. */
export const isReversed = (payment: PaymentFacts | null): Standing => (payment?.reversedAt ? 'done' : 'open');

/** In place of "Reverse": what to do instead. */
export function whyNotReversed({ reversedAt, paymentEntryId, isCounterSale, bill }: PaymentFacts): string | null {
  if (reversedAt) return null;
  if (paymentEntryId) return 'Made by a payment entry. Undo it on the website.';
  if (isCounterSale) return 'This is a counter sale. To give the money back, take the goods back with a return.';
  return bill?.status === 'VOID' ? 'Its bill is void, so this payment stays as it is.' : null;
}

const mayReverse = needs('billing:write');
/** An older server has no way to take a receipt back. */
const knowsReversal = ({ serverCan }: ActionContext) => serverCan('reverse-receipt');

export const PAYMENT_ACTIONS: readonly RecordAction<PaymentFacts, PaymentAction>[] = [
  {
    id: 'email',
    label: 'Email receipt',
    icon: 'mail-outline',
    isAside: true,
    when: canBeEmailed,
    may: needsBills,
    step: {
      ask: ({ number, party }) => ({ title: `Email ${number}?`, message: `It goes to ${party?.email?.trim()} with its PDF.`, confirmLabel: 'Email receipt' }),
      done: ({ number }) => `${number} emailed to the customer`,
      isRepeatable: true,
    },
  },
  // A window asks why, and `stands` comes from `reversedAs` once that is typed.
  {
    id: 'reverse',
    label: 'Reverse receipt',
    icon: 'arrow-undo-outline',
    tone: 'danger',
    when: (payment, now) => canBeReversed(payment) && knowsReversal(now),
    may: mayReverse,
    step: { done: ({ number }) => `${number} reversed`, stands: isReversed, other: 'This receipt was already reversed by somebody else.', isFresh: true },
  },
];

/** For whoever could reverse it. */
export const receiptHint = (payment: PaymentFacts, now: ActionContext): string | null => (now.isReadOnly || !mayReverse(now) || !knowsReversal(now) ? null : whyNotReversed(payment));
