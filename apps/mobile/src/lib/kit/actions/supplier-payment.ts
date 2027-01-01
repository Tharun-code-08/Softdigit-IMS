import type { RecordAction } from '@/lib/kit/actions';

/** Money that a supplier was paid. */
export type SupplierPaymentFacts = { id: string; paymentNumber: string; reversedAt: string | null };
export type SupplierPaymentAction = never;

/** It is only shown, shared and printed. */
export const SUPPLIER_PAYMENT_ACTIONS: readonly RecordAction<SupplierPaymentFacts, SupplierPaymentAction>[] = [];
