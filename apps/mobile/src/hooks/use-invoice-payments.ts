import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { toInvoicePayments } from '@/lib/documents/invoice-payments';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';

/** A bill's receipts, reversed ones marked. Kept under the bill's key, so a payment refreshes it. */
export function useInvoicePayments(invoiceId: string) {
  return useQuery({
    queryKey: [...invoiceKeys.detail(invoiceId), 'payments'],
    queryFn: async () => toInvoicePayments(unwrapData((await api.get(`/invoices/${invoiceId}`)).data)),
    enabled: !!invoiceId,
  });
}
