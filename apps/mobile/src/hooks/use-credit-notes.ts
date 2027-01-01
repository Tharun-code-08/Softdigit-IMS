import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import type { CreditBody } from '@/lib/documents/credit-form';
import { unwrapData } from '@/lib/envelope';
import { closingKeys, dashboardKeys, invoiceKeys, MONEY_FIGURES, posKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';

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
  shopId: string | null;
  items: ServerLine[];
  updatedAt?: string;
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
    shopId: (r.shopId as string) ?? null,
    items: Array.isArray(r.items) ? (r.items as ServerLine[]) : [],
    updatedAt: (r.updatedAt as string) ?? undefined,
  };
}

export const creditNoteKeys = {
  all: ['credit-notes'] as const,
  lists: () => [...creditNoteKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...creditNoteKeys.lists(), filters] as const,
  detail: (id: string) => [...creditNoteKeys.all, 'detail', id] as const,
};

/** Newest first, from returns and made on their own. An older server sends the newest 200 at once, and refuses a search or a shop. */
export function useCreditNoteList({ shopId, search }: { shopId?: string; search?: string }) {
  const paged = useServerCan('document-search');
  const pagedParams = { shop_id: shopId, search };
  return usePagedList<CreditNote>({
    queryKey: [...creditNoteKeys.list(pagedParams), 'pages'],
    path: '/credit-notes',
    pagedParams,
    paged,
    sizeParam: 'take',
    map: (raw) => toCreditNote(raw as Record<string, unknown>),
    rowId: (note) => note.id,
  });
}

export function useCreditNote(id: string) {
  return useQuery({
    queryKey: creditNoteKeys.detail(id),
    queryFn: async () => toCreditNote(unwrapData<Record<string, unknown>>((await api.get(`/credit-notes/${id}`)).data)),
    enabled: !!id,
    subscribed: useInFront(creditNoteKeys.detail(id)),
  });
}

/** Saves the credit note; the key makes a retry return the one it already made. */
export const postCreditNote = async (body: CreditBody, key: string): Promise<CreditNote> => toCreditNote(unwrapData<Record<string, unknown>>((await api.post('/credit-notes', body, { headers: idempotencyHeaders(key) })).data));

/** After credit was given: the credit notes, the bill it settles, what is owed, the bills of the till and the day's count. */
export function useRefreshCreditNotes(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [creditNoteKeys.all, invoiceKeys.all, posKeys.all, closingKeys.all, dashboardKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
