import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { api } from '@/api/client';
import { showToast } from '@/components/Toast';
import { useSaveOnce } from '@/hooks/use-save-once';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys, soKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

type InvoiceFrom = { shopId: string; customerId: string; salesOrderId?: string; deliveryNoteId?: string };
type MadeInvoice = { id: string; invoiceNumber: string };

const postInvoiceFrom = async ({ shopId, customerId, salesOrderId, deliveryNoteId }: InvoiceFrom, key: string): Promise<MadeInvoice> =>
  unwrapData<MadeInvoice>((await api.post('/invoices', { shopId, customerId, ...(salesOrderId ? { salesOrderId } : {}), ...(deliveryNoteId ? { deliveryNoteId } : {}) }, { headers: idempotencyHeaders(key) })).data);

function refreshAfter(queryClient: QueryClient): void {
  for (const queryKey of [invoiceKeys.all, soKeys.all, ['delivery-notes'], ['finance-overview']]) void queryClient.invalidateQueries({ queryKey });
}

/**
 * Invoice a confirmed order or a delivered delivery note (mobile 3.2): the server copies its lines, prices and GST.
 * The key (one per order or note, kept on the phone) makes a retry return the invoice already made.
 */
export function useInvoiceFrom() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...from }: InvoiceFrom & { key: string }) => postInvoiceFrom(from, key),
    onSuccess: () => refreshAfter(qc),
  });
}

/**
 * The key for invoicing a document: the same while its invoices stay as they are (tapping again, or after a lost
 * answer, returns the invoice made), a new one once an invoice exists or was voided (so re-invoicing is not replayed).
 */
export const invoiceFromKey = (kind: 'so' | 'dn', id: string, invoicesSoFar: number) => `m-inv-from-${kind}-${id}-${invoicesSoFar}`;

/**
 * The same with one tap on the page of the order or the delivery, saved once (hooks/use-save-once): without an answer the page
 * shows UnknownSavePanel, which asks the server and can send exactly the same again. Two colleagues who tap at once send one key,
 * and get the same bill.
 */
export function useMakeInvoice(kind: 'so' | 'dn', id: string, invoicesSoFar: number) {
  const queryClient = useQueryClient();
  const save = useSaveOnce<InvoiceFrom, MadeInvoice>({
    form: `invoice-from:${kind}:${id}`,
    // The refusal stands over the button.
    quiet: true,
    send: postInvoiceFrom,
    onSaved: (saved, screenOpen) => {
      refreshAfter(queryClient);
      showToast(saved.via === 'send' ? `Invoice ${saved.result.invoiceNumber} made` : 'Invoice made');
      // One that was sent on an earlier visit does not take anybody away from what they look at now.
      const isOfNow = saved.via === 'send' || saved.earlierSince === undefined;
      if (isOfNow && screenOpen()) router.push(`/invoices/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
      save.again();
    },
  });
  return {
    save,
    make: (from: InvoiceFrom) => {
      // Right before it is sent, as each finished save takes a key of its own for the next one.
      save.adoptKey(invoiceFromKey(kind, id, invoicesSoFar));
      return save.submit(from);
    },
  };
}
