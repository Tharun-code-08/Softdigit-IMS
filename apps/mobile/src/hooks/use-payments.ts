import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { paidList, paidOne, receiptList, receiptOne } from '@/contracts/payment';
import type { Contract } from '@/contracts/shape';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { answerOf } from '@/lib/answer-check';
import { fetchPage } from '@/lib/fetch-page';
import { paymentPath, type PaymentSide } from '@/lib/payment-form';
import { paymentQuery, TO_PAYMENT, type PaymentFilters, type PaymentRecord } from '@/lib/payment-record';
import { paymentKeys } from '@/lib/query-keys';

const LIST: Record<PaymentSide, Contract> = { customer: receiptList, supplier: paidList };
const ONE: Record<PaymentSide, Contract> = { customer: receiptOne, supplier: paidOne };

/** The payments of one side, page by page, also the reversed ones. */
export function usePaymentList(side: PaymentSide, filters: PaymentFilters) {
  const params = paymentQuery(side, filters, useServerCan('document-search'));
  return usePagedList<PaymentRecord>({ queryKey: [...paymentKeys.list(side, params), 'pages'], path: paymentPath(side), params, sizeParam: 'take', map: TO_PAYMENT[side], contract: LIST[side], rowId: (payment) => payment.id });
}

/** More payments than this on one bill are looked up in the list. */
const MOST_ON_A_BILL = 100;

/** What was paid on one supplier bill, also what was reversed. */
export function useSupplierBillPayments(billId: string, enabled: boolean) {
  const params = { supplier_bill_id: billId, include_reversed: 'true', take: MOST_ON_A_BILL };
  return useQuery({
    queryKey: [...paymentKeys.list('supplier', params), 'of-bill'],
    queryFn: async () => (await fetchPage(paymentPath('supplier'), params, undefined, TO_PAYMENT.supplier, paidList)).items,
    enabled: enabled && !!billId,
  });
}

/** One payment as it is now. */
export const readPayment = async (side: PaymentSide, id: string): Promise<PaymentRecord> => TO_PAYMENT[side](answerOf(ONE[side], (await api.get(`${paymentPath(side)}/${id}`)).data));

export function usePayment(side: PaymentSide, id: string) {
  return useQuery({ queryKey: paymentKeys.detail(side, id), queryFn: () => readPayment(side, id), enabled: !!id, subscribed: useInFront(paymentKeys.detail(side, id)) });
}

type Headers = Record<string, string>;
/** The steps on a payment, for hooks/use-step. An email goes to the party's own address, with the PDF. */
export const emailPayment = (side: PaymentSide, id: string, headers: Headers) => api.post(`${paymentPath(side)}/${id}/send`, undefined, { headers });
/** It is kept and marked, and its bill is owed again. */
export const reversePayment = (side: PaymentSide, id: string, reason: string, headers: Headers) => api.post(`${paymentPath(side)}/${id}/reverse`, { reason }, { headers });
