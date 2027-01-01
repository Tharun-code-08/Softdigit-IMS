import { needsBills, type ActionContext, type RecordAction } from '@/lib/kit/actions';
import { canBeEmailed, canBeReversed, isReversed, whyNotReversed, type PaymentAction, type PaymentFacts } from '@/lib/kit/actions/payment';

/** Money that a supplier was paid. */
export const SUPPLIER_PAYMENT_ACTIONS: readonly RecordAction<PaymentFacts, PaymentAction>[] = [
  {
    id: 'email',
    label: 'Email to the supplier',
    icon: 'mail-outline',
    isAside: true,
    when: canBeEmailed,
    may: needsBills,
    step: {
      ask: ({ number, party }) => ({ title: `Email ${number}?`, message: `It goes to ${party?.email?.trim()} with its PDF.`, confirmLabel: 'Send the email' }),
      done: ({ number }) => `${number} emailed to the supplier`,
      isRepeatable: true,
    },
  },
  // A window asks why, and `stands` comes from `reversedAs` once that is typed.
  {
    id: 'reverse',
    label: 'Reverse payment',
    icon: 'arrow-undo-outline',
    tone: 'danger',
    when: canBeReversed,
    may: needsBills,
    step: { done: ({ number }) => `${number} reversed`, stands: isReversed, other: 'This payment was already reversed by somebody else.', isFresh: true },
  },
];

/** For whoever could reverse it. */
export const supplierPaymentHint = (payment: PaymentFacts, now: ActionContext): string | null => (now.isReadOnly || !needsBills(now) ? null : whyNotReversed(payment));
