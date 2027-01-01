import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useServerCan } from '@/hooks/use-server-can';
import type { PaymentTerms } from '@/lib/documents/bill-form';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';

/**
 * The payment terms that a bill can name, for those who make bills without reading the books. None until the books are set up, and
 * none from an older server, which knows neither this list nor the day that a bill is due by them.
 */
export function usePaymentTerms(): PaymentTerms[] {
  const isKnown = useServerCan('edit-drafts');
  const { data } = useQuery({
    queryKey: invoiceKeys.paymentTerms(),
    queryFn: async () => {
      const { terms } = unwrapData<{ terms?: unknown }>((await api.get('/invoices/payment-terms')).data);
      return Array.isArray(terms) ? (terms as PaymentTerms[]).map(({ id, name }) => ({ id: String(id), name: String(name) })) : [];
    },
    enabled: isKnown,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return data ?? [];
}
