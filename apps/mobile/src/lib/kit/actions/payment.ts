import type { RecordAction } from '@/lib/kit/actions';

/** Money that a customer has paid. */
export type PaymentFacts = { id: string; paymentNumber: string; reversedAt: string | null };
export type PaymentAction = never;

/** It is only shown, shared and printed. */
export const PAYMENT_ACTIONS: readonly RecordAction<PaymentFacts, PaymentAction>[] = [];
