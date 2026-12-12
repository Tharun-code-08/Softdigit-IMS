import { useCallback, useState } from 'react';
import { PaymentFailedError, PaymentNotFinishedError, PaymentUnconfirmedError, useRazorpayCheckout } from '@/hooks/use-razorpay-checkout';
import { getApiErrorMessage } from '@/lib/api-error';

/** How an attempt on our payment page ended, when it did not end in a paid plan. */
export type CheckoutOutcome =
  | { kind: 'unfinished' }
  | { kind: 'failed'; reason: string }
  | { kind: 'unconfirmed'; paymentId: string }
  | { kind: 'error'; message: string };

export function outcomeOf(error: unknown): CheckoutOutcome {
  if (error instanceof PaymentNotFinishedError) return { kind: 'unfinished' };
  if (error instanceof PaymentFailedError) return { kind: 'failed', reason: error.message };
  if (error instanceof PaymentUnconfirmedError) return { kind: 'unconfirmed', paymentId: error.paymentId };
  return { kind: 'error', message: getApiErrorMessage(error, 'Payment could not be completed') };
}

export function useCheckoutPayment() {
  const { checkout, loading: paying } = useRazorpayCheckout();
  const [outcome, setOutcome] = useState<CheckoutOutcome | null>(null);
  const pay = useCallback(async (args: Parameters<typeof checkout>[0]) => {
    setOutcome(null);
    try {
      await checkout(args);
    } catch (err) {
      setOutcome(outcomeOf(err));
    }
  }, [checkout]);
  return { pay, paying, outcome, setOutcome };
}
