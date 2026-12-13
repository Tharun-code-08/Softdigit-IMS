import { useCallback, useState } from 'react';
import { api } from '@/api/client';
import { CHECKOUT_METHODS, type CheckoutMethod } from '@/lib/checkout-methods';
import type { BillingInterval, PlanId } from '@/lib/plans';
import { apiData } from '@/lib/api-data';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (response: unknown) => void) => void;
    };
  }
}

const SCRIPT_ID = 'razorpay-checkout-js';
const SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

function loadRazorpayScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  if (existing) {
    if ((existing as HTMLScriptElement).dataset.loaded === '1') {
      return window.Razorpay ? Promise.resolve() : Promise.reject(new Error('Razorpay script loaded but SDK unavailable'));
    }
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Razorpay')));
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => { script.dataset.loaded = '1'; resolve(); };
    script.onerror = () => { script.remove(); reject(new Error('Failed to load Razorpay. Check your connection and try again.')); };
    document.body.appendChild(script);
  });
}

export type RazorpaySuccess = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

/** The window was closed with no failure reported. A UPI payment approved in the app can still arrive afterwards. */
export class PaymentNotFinishedError extends Error {
  constructor() {
    super('Payment cancelled');
    this.name = 'PaymentNotFinishedError';
  }
}

/** Razorpay reported that the payment did not go through. */
export class PaymentFailedError extends Error {
  override name = 'PaymentFailedError';
}

/** Razorpay took the payment but our server has not confirmed it: the buyer must not pay again. */
export class PaymentUnconfirmedError extends Error {
  readonly paymentId: string;
  constructor(paymentId: string, message: string) {
    super(message);
    this.name = 'PaymentUnconfirmedError';
    this.paymentId = paymentId;
  }
}

function parseApiError(err: unknown, fallback: string): string {
  const ax = err as {
    message?: string;
    response?: { data?: { error?: { message?: string } } };
  };
  return ax.response?.data?.error?.message ?? ax.message ?? fallback;
}

export function useRazorpayCheckout() {
  const [loading, setLoading] = useState(false);


  const checkout = useCallback(
    async (args: {
      plan: Exclude<PlanId, 'trial'>;
      billing: BillingInterval;
      prefill?: { name?: string; email?: string; contact?: string };
      /** Where the order is created: '/billing/upgrade-order' (signed-in organisation) or '/welcome/checkout' (sign-up). */
      orderEndpoint: string;
      /** Onboarding derives plan/price from its server-held intent. */
      serverIntent?: boolean;
      /** Body for the order request when the endpoint needs more than plan and billing (e.g. consent). */
      orderBody?: Record<string, unknown>;
      verifyEndpoint?: string;
      /**
       * Set by our payment page: Razorpay's window opens on this method only, and a closed, failed or unconfirmed
       * payment rejects with its own error class so the page can say which it was.
       */
      method?: CheckoutMethod;
      /** The total the buyer was shown; the window is not opened when the order comes back different. */
      expectedAmountPaise?: number;
      description?: string;
      onSuccess: (payload: RazorpaySuccess) => void | Promise<void>;
      onDismiss?: () => void;
    }) => {
      setLoading(true);
      try {
        await loadRazorpayScript();
        let orderRes;
        try {
          orderRes = await api.post(args.orderEndpoint, args.orderBody ?? (args.serverIntent ? {} : {
            plan: args.plan,
            billing: args.billing,
          }));
        } catch (err) {
          throw new Error(parseApiError(err, 'Could not start payment'), { cause: err });
        }
        const data = apiData(orderRes);
        if (!data?.order_id) throw new Error('Could not start payment');
        const orderId = data.order_id as string;
        const amount = data.amount as number;
        const currency = data.currency as string;
        const keyId = (data.key_id as string) || import.meta.env.VITE_RAZORPAY_KEY_ID;

        if (!window.Razorpay || !keyId) {
          throw new Error('Razorpay is not available');
        }

        if (args.expectedAmountPaise !== undefined && amount !== args.expectedAmountPaise) {
          throw new Error('The price changed while you were on this page. Check the new total and pay again.');
        }

        const method = CHECKOUT_METHODS.find((item) => item.id === args.method);
        const prefill = method && args.prefill?.contact && args.prefill.email ? { ...args.prefill, method: method.id } : args.prefill;
        let failure = '';

        await new Promise<void>((resolve, reject) => {
          const rzp = new window.Razorpay!({
            ...(method
              ? {
                  config: {
                    display: {
                      blocks: { chosen: { name: `Pay by ${method.name}`, instruments: [{ method: method.id }] } },
                      sequence: ['block.chosen'],
                      preferences: { show_default_blocks: false },
                    },
                  },
                  retry: { enabled: false },
                }
              : {}),
            key: keyId,
            amount,
            currency,
            name: 'Softdigit Consulting',
            description: args.description ?? `${args.plan.toUpperCase()} plan (${args.billing})`,
            order_id: orderId,
            prefill,
            theme: { color: method ? '#153b6f' : '#4338ca' },
            handler: async (response: RazorpaySuccess) => {
              try {
                await api.post(args.verifyEndpoint ?? '/billing/verify-payment', response);
                await args.onSuccess(response);
                resolve();
              } catch (err) {
                reject(method ? new PaymentUnconfirmedError(response.razorpay_payment_id, parseApiError(err, 'Could not confirm the payment')) : err);
              }
            },
            modal: {
              ondismiss: () => {
                args.onDismiss?.();
                reject(failure ? new PaymentFailedError(failure) : new PaymentNotFinishedError());
              },
            },
          });
          rzp.on('payment.failed', (response: unknown) => {
            const resp = response as { error?: { description?: string } };
            const reason = resp?.error?.description ?? 'Payment failed';
            // On our page the failure is shown once Razorpay's window has closed.
            if (method) failure = reason;
            else reject(new Error(reason));
          });
          rzp.open();
        });
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  return { checkout, loading };
}
