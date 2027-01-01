import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import type { SaleItem } from '@/lib/documents/sale-lines';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';

export type CreditNoteBody = { customerId: string; invoiceId: string; creditDate: string; reason: string; items: SaleItem[] };

/** POST /credit-notes/preview (mobile 2.4, A14). */
export type CreditNotePreview = {
  lines: ServerLine[];
  totals: ServerTotals;
  placeOfSupply: string | null;
  pricesIncludeTax: boolean;
  /** What settles the invoice now, and what stays as credit for another invoice. */
  appliesToInvoice: string | null;
  leftAsCredit: string | null;
};

export type CreditNote = {
  id: string;
  creditNumber: string;
  creditDate: string;
  status: string;
  amount: number;
  appliedAmt: number;
  /** Of the credit used, what went back to the customer as money. */
  handedBack: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  cessAmount: number;
  reason: string;
  remarks: string | null;
  customer: { id: string; customerName: string; customerCode?: string | null } | null;
  invoice: { id: string; invoiceNumber: string } | null;
  return: { id: string; returnNumber: string } | null;
  items: ServerLine[];
};

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function toCreditNote(r: Record<string, unknown>): CreditNote {
  return {
    id: String(r.id ?? ''),
    creditNumber: String(r.creditNumber ?? ''),
    creditDate: String(r.creditDate ?? ''),
    status: String(r.status ?? ''),
    amount: num(r.amount),
    appliedAmt: num(r.appliedAmt),
    handedBack: num(r.handedBack),
    taxableValue: num(r.taxableValue),
    cgstAmount: num(r.cgstAmount),
    sgstAmount: num(r.sgstAmount),
    igstAmount: num(r.igstAmount),
    cessAmount: num(r.cessAmount),
    reason: String(r.reason ?? ''),
    remarks: (r.remarks as string) ?? null,
    customer: (r.customer as CreditNote['customer']) ?? null,
    invoice: (r.invoice as CreditNote['invoice']) ?? null,
    return: (r.return as CreditNote['return']) ?? null,
    items: Array.isArray(r.items) ? (r.items as ServerLine[]) : [],
  };
}

export const creditNoteKeys = {
  all: ['credit-notes'] as const,
  list: () => [...creditNoteKeys.all, 'list'] as const,
  detail: (id: string) => [...creditNoteKeys.all, 'detail', id] as const,
};

/** Newest first, from returns and made on their own (the server sends the latest 200). */
export function useCreditNotes() {
  return useQuery({
    queryKey: creditNoteKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/credit-notes')).data);
      return Array.isArray(rows) ? rows.map((r) => toCreditNote(r as Record<string, unknown>)) : [];
    },
  });
}

export function useCreditNote(id: string) {
  return useQuery({
    queryKey: creditNoteKeys.detail(id),
    queryFn: async () => toCreditNote(unwrapData<Record<string, unknown>>((await api.get(`/credit-notes/${id}`)).data)),
    enabled: !!id,
  });
}

/** Saves the credit note; the key makes a retry return the one it already made. */
export function useCreateCreditNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: CreditNoteBody }) =>
      toCreditNote(unwrapData<Record<string, unknown>>((await api.post('/credit-notes', body, { headers: idempotencyHeaders(key) })).data)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: creditNoteKeys.all });
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['finance-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['party-finance'] });
    },
  });
}
