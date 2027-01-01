import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';
import { canRecord, paymentPath, type PaymentSide } from '@/lib/payment-form';
import { NotSentError } from '@/lib/errors';
import { idempotencyHeaders } from '@/lib/save-once';
import { supplierBillKeys } from '@/hooks/use-supplier-bills';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useAuthStore } from '@/store/authStore';

export type PaymentMode = { id: string; name: string; type: string; account?: { code: string; name: string } };

/** The books' modes of payment (empty before the books are active: the method is then free text). */
export function usePaymentModes(side: PaymentSide) {
  return useQuery({
    queryKey: ['payment-modes', side],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const list = unwrapData<unknown>((await api.get(`${paymentPath(side)}/modes-of-payment`)).data);
      return (Array.isArray(list) ? list : []) as PaymentMode[];
    },
  });
}

export class OfflineError extends NotSentError {
  constructor() {
    super('You’re offline. Nothing was recorded. Try again when you’re connected.');
  }
}

/**
 * Records a payment (mobile 2.3). Online only. The screen's save key goes in the header and the
 * body, so sending the same one again returns the payment already recorded instead of a second one.
 * "Confirm it's you" is asked by the API client when the server requires it (A10/P10).
 */
export async function postPayment(side: PaymentSide, body: Record<string, unknown>, key: string): Promise<Record<string, unknown>> {
  if (!isOnline()) throw new OfflineError();
  const res = await api.post(paymentPath(side), { ...body, idempotencyKey: key }, { headers: idempotencyHeaders(key) });
  return unwrapData<Record<string, unknown>>(res.data);
}

/** A recorded payment, for one found by asking about its key. */
export async function fetchPayment(side: PaymentSide, id: string): Promise<Record<string, unknown>> {
  return unwrapData<Record<string, unknown>>((await api.get(`${paymentPath(side)}/${id}`)).data);
}

/** Everything that shows what is owed, after a payment. */
export function useRefreshMoney() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: invoiceKeys.all }),
      qc.invalidateQueries({ queryKey: supplierBillKeys.all }),
      qc.invalidateQueries({ queryKey: ['party-finance'] }),
      qc.invalidateQueries({ queryKey: ['finance-overview'] }),
      qc.invalidateQueries({ queryKey: ['statement'] }),
    ]);
}

/** Emails the customer their receipt with its PDF (the server's own email). */
export function useEmailReceipt() {
  return useMutation({
    mutationFn: async (paymentId: string) => {
      if (!isOnline()) throw new OfflineError();
      await api.post(`/payments/${paymentId}/send`);
    },
  });
}

/** Whether this person may record a payment on this side (the server checks again). */
export function useCanRecordPayment(side: PaymentSide): boolean {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  return !readOnly && canRecord(side, config.data?.modules, (p) => hasPermission(user, p));
}

/** Opens the payment screen for one invoice or bill. The screen reads the rest from the server. */
export function recordPaymentRoute(side: PaymentSide, docId: string) {
  return { pathname: '/record-payment', params: { side, docId } };
}
