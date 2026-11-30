import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';
import { canRecord, paymentBody, paymentPath, type PaymentForm, type PaymentSide } from '@/lib/payment-form';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useMobileConfig } from '@/hooks/use-mobile-config';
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

export class OfflineError extends Error {
  constructor() {
    super('You’re offline. Nothing was recorded. Try again when you’re connected.');
  }
}

/**
 * Records a payment (mobile 2.3). Online only. The idempotency key goes in the body and the header,
 * so a retry after a dropped answer returns the payment already recorded instead of a second one.
 * "Confirm it's you" is asked by the API client when the server requires it (A10/P10).
 */
export function useRecordPayment(side: PaymentSide) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ documentId, form }: { documentId: string; form: PaymentForm }) => {
      if (!isOnline()) throw new OfflineError();
      const res = await api.post(paymentPath(side), paymentBody(side, documentId, form), { headers: { 'x-idempotency-key': form.idempotencyKey } });
      return unwrapData<Record<string, unknown>>(res.data);
    },
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: invoiceKeys.all }),
        qc.invalidateQueries({ queryKey: ['party-finance'] }),
        qc.invalidateQueries({ queryKey: ['finance-overview'] }),
        qc.invalidateQueries({ queryKey: ['statement'] }),
      ]),
  });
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
  return canRecord(side, config.data?.modules, (p) => hasPermission(user, p));
}

/** Opens the payment screen for one invoice or bill. */
export function recordPaymentRoute(side: PaymentSide, doc: { id: string; number: string; open: number | string }, party?: string) {
  return { pathname: '/record-payment', params: { side, docId: doc.id, number: doc.number, party: party ?? '', balance: String(doc.open) } };
}
