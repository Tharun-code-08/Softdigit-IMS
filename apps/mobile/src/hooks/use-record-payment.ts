import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { paidCreate, paidModes, receiptCreate, receiptModes } from '@/contracts/payment';
import type { Contract } from '@/contracts/shape';
import { answerOf, checked } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, invoiceKeys, MONEY_FIGURES, paymentKeys, soKeys } from '@/lib/query-keys';
import { canRecord, paymentPath, type PaymentSide } from '@/lib/payment-form';
import { TO_PAYMENT, type PaymentRecord } from '@/lib/payment-record';
import { idempotencyHeaders } from '@/lib/save-once';
import { posKeys } from '@/hooks/use-pos';
import { closingKeys } from '@/hooks/use-store-closing';
import { supplierBillKeys } from '@/hooks/use-supplier-bills';
import { hasPermission } from '@/lib/permissions';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useAuthStore } from '@/store/authStore';

export type PaymentMode = { id: string; name: string; type: string; account?: { code: string; name: string } };

const MODES: Record<PaymentSide, Contract> = { customer: receiptModes, supplier: paidModes };
const CREATE: Record<PaymentSide, Contract> = { customer: receiptCreate, supplier: paidCreate };

/** The books' modes of payment (empty before the books are active: the method is then free text). */
export function usePaymentModes(side: PaymentSide) {
  return useQuery({
    queryKey: ['payment-modes', side],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data } = await api.get(`${paymentPath(side)}/modes-of-payment`);
      checked(MODES[side], data);
      const list = unwrapData<unknown>(data);
      return (Array.isArray(list) ? list : []) as PaymentMode[];
    },
  });
}

/**
 * Records a payment (mobile 2.3). The screen's save key goes in the header and the body, so sending the same one again returns the
 * payment already recorded instead of a second one: also when that was reversed since. "Confirm it's you" is asked by the API client
 * when the server requires it (A10/P10).
 */
export const postPayment = async (side: PaymentSide, body: Record<string, unknown>, key: string): Promise<PaymentRecord> =>
  TO_PAYMENT[side](answerOf(CREATE[side], (await api.post(paymentPath(side), { ...body, idempotencyKey: key }, { headers: idempotencyHeaders(key) })).data));

/**
 * After money was recorded or taken back: the payments, the bills and orders, what is owed, the till, the day's count, the reports
 * and the figures of both homes. The page of the payment reads itself.
 */
export function useRefreshMoney(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    const shown = [paymentKeys.lists(), invoiceKeys.all, supplierBillKeys.all, soKeys.all, posKeys.all, closingKeys.all, dashboardKeys.all, ['customer-returns'], ...MONEY_FIGURES];
    for (const queryKey of shown) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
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
