import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';
import type { SaleItem } from '@/lib/documents/sale-lines';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';

export type InvoiceBody = { shopId: string; customerId: string; invoiceDate: string; items: SaleItem[] };

/** POST /invoices/preview (mobile 2.4, A14): the invoice as the server would save it. */
export type InvoicePreview = {
  lines: ServerLine[];
  totals: ServerTotals;
  placeOfSupply: string | null;
  pricesIncludeTax: boolean;
  currency: string | null;
  /** Set when saving would take the customer over their credit limit (the server then refuses it). */
  creditLimitWarning: string | null;
};

/** Saves the invoice; the key makes a retry return the invoice it already made. */
export function useCreateInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: InvoiceBody }) =>
      unwrapData<{ id: string; invoiceNumber: string; totalValue: string | number }>(
        (await api.post('/invoices', body, { headers: { 'x-idempotency-key': key } })).data,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['finance-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['party-finance'] });
    },
  });
}
