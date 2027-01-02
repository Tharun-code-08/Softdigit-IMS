import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { invoiceCreate } from '@/contracts/invoice';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import { answerOf } from '@/lib/answer-check';
import type { BillBody } from '@/lib/documents/bill-form';
import { closingKeys, dashboardKeys, invoiceKeys, MONEY_FIGURES, posKeys, searchKeys, soKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

/** POST /invoices/preview (mobile 2.4, A14): the invoice as the server would save it. */
export type InvoicePreview = {
  lines: ServerLine[];
  totals: ServerTotals;
  placeOfSupply: string | null;
  pricesIncludeTax: boolean;
  currency: string | null;
  /** By its payment terms. Not from an older server. */
  dueDate?: string | null;
  /** Set when saving would take the customer over their credit limit (the server then refuses it). */
  creditLimitWarning: string | null;
};

export type SavedInvoice = { id: string; invoiceNumber: string };

/** Saves the invoice; the key makes a retry return the invoice it already made. */
export const postInvoice = async (body: BillBody, key: string): Promise<SavedInvoice> => answerOf(invoiceCreate, (await api.post('/invoices', body, { headers: idempotencyHeaders(key) })).data) as SavedInvoice;

/** After a bill was made or voided: the lists, the figures that count what is owed, the bills of the till and of the day, and what it was made of. The page of the bill reads itself. */
export function useRefreshInvoices(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [invoiceKeys.lists(), posKeys.all, closingKeys.all, ...MONEY_FIGURES, dashboardKeys.all, soKeys.all, ['delivery-notes'], searchKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
