import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { invoiceCreate } from '@/contracts/invoice';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useRefreshInvoices } from '@/hooks/use-invoice-create';
import { useSaveOnce } from '@/hooks/use-save-once';
import { answerOf } from '@/lib/answer-check';
import { ABOUT_FIELDS } from '@/lib/company-fields';
import { asksOnEveryBill, type BillExtras } from '@/lib/documents/bill-form';
import { idempotencyHeaders, type SaveEnd } from '@/lib/save-once';

/** The order or the delivery that is billed, and what the company asks for beside it (components/InvoiceFieldsSheet). */
export type InvoiceFrom = { shopId: string; customerId: string; salesOrderId?: string; deliveryNoteId?: string } & BillExtras;
type MadeInvoice = { id: string; invoiceNumber: string };

const postInvoiceFrom = async (from: InvoiceFrom, key: string): Promise<MadeInvoice> => answerOf(invoiceCreate, (await api.post('/invoices', from, { headers: idempotencyHeaders(key) })).data) as MadeInvoice;

/**
 * The key for invoicing a document: the same while its invoices stay as they are (tapping again, or after a lost
 * answer, returns the invoice made), a new one once an invoice exists or was voided (so re-invoicing is not replayed).
 */
export const invoiceFromKey = (kind: 'so' | 'dn', id: string, invoicesSoFar: number) => `m-inv-from-${kind}-${id}-${invoicesSoFar}`;

/**
 * Invoice a confirmed order or a delivered delivery note: the server copies its lines, prices and GST. It takes one tap on the page of
 * the order or the delivery, and is saved once (hooks/use-save-once): without an answer the page shows UnknownSavePanel, which asks the
 * server and can send exactly the same again. Two colleagues who tap at once send one key, and get the same bill.
 *
 * Where the company asks for something on every bill, the page shows InvoiceFieldsSheet while `isAsking`, in place of the question.
 */
export function useMakeInvoice(kind: 'so' | 'dn', id: string, invoicesSoFar: number) {
  const queryClient = useQueryClient();
  const refreshInvoices = useRefreshInvoices();
  const company = useCompanyFields('invoices');
  const [isAsking, setAsking] = useState(false);
  const save = useSaveOnce<InvoiceFrom, MadeInvoice>({
    form: `invoice-from:${kind}:${id}`,
    // The refusal stands over the button.
    quiet: true,
    send: postInvoiceFrom,
    onSaved: (saved, screenOpen) => {
      setAsking(false);
      refreshInvoices();
      showToast(saved.via === 'send' ? `Invoice ${saved.result.invoiceNumber} made` : 'Invoice made');
      // One that was sent on an earlier visit does not take anybody away from what they look at now.
      const isOfNow = saved.via === 'send' || saved.earlierSince === undefined;
      if (isOfNow && screenOpen()) router.push(`/invoices/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
      save.again();
    },
  });

  async function make(from: InvoiceFrom): Promise<SaveEnd<MadeInvoice>> {
    // Right before it is sent, as each finished save takes a key of its own for the next one.
    save.adoptKey(invoiceFromKey(kind, id, invoicesSoFar));
    const end = await save.submit(from);
    if (end.end === 'refused' && ABOUT_FIELDS.has(end.refusal.code)) {
      // The settings have changed since this phone read them.
      void queryClient.invalidateQueries({ queryKey: ['mobile-config'] });
      setAsking(true);
    }
    return end;
  }

  return {
    save,
    company,
    make,
    /** The button of the page: one tap and a question, or the window where the company asks for more than the order or the delivery has. */
    begin: async (from: InvoiceFrom, question: { title: string; message: string }): Promise<void> => {
      if (asksOnEveryBill(company)) setAsking(true);
      else if (await confirmAction({ ...question, confirmLabel: 'Make invoice', icon: 'receipt-outline' })) await make(from);
    },
    isAsking,
    stopAsking: () => setAsking(false),
  };
}
export type MakeInvoice = ReturnType<typeof useMakeInvoice>;
