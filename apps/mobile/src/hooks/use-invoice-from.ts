import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys, soKeys } from '@/lib/query-keys';

/**
 * Invoice a confirmed order or a delivered delivery note (mobile 3.2): the server copies its lines, prices and GST.
 * The key (one per order or note, kept on the phone) makes a retry return the invoice already made.
 */
export function useInvoiceFrom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, shopId, customerId, salesOrderId, deliveryNoteId }: { key: string; shopId: string; customerId: string; salesOrderId?: string; deliveryNoteId?: string }) =>
      unwrapData<{ id: string; invoiceNumber: string }>(
        (await api.post('/invoices', { shopId, customerId, ...(salesOrderId ? { salesOrderId } : {}), ...(deliveryNoteId ? { deliveryNoteId } : {}) }, { headers: { 'x-idempotency-key': key } })).data,
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: invoiceKeys.all });
      void qc.invalidateQueries({ queryKey: soKeys.all });
      void qc.invalidateQueries({ queryKey: ['delivery-notes'] });
      void qc.invalidateQueries({ queryKey: ['finance-overview'] });
    },
  });
}

/**
 * The key for invoicing a document: the same while its invoices stay as they are (tapping again, or after a lost
 * answer, returns the invoice made), a new one once an invoice exists or was voided (so re-invoicing is not replayed).
 */
export const invoiceFromKey = (kind: 'so' | 'dn', id: string, invoicesSoFar: number) => `m-inv-from-${kind}-${id}-${invoicesSoFar}`;
