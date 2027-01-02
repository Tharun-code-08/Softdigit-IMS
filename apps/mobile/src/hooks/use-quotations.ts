import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { quoteCreate, quoteList, quoteOne, type QuoteAnswer, type QuoteLineAnswer } from '@/contracts/quote';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { whatsAppKeys } from '@/hooks/use-whatsapp';
import { answerOf } from '@/lib/answer-check';
import { savedParts, type QuotePatch, type SavedLine } from '@/lib/documents/edit-draft';
import type { QuoteBody } from '@/lib/documents/quote-form';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, quoteKeys, soKeys } from '@/lib/query-keys';
import type { QuoteSendBy } from '@/lib/quotation-actions';
import { idempotencyHeaders } from '@/lib/save-once';

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'USER_REQUESTED' | 'CANCELLED' | 'CONVERTED';
export type QuotationItem = SavedLine & { uom: string; lineValue: number };

export type Quotation = {
  id: string;
  quoteNumber: string;
  quoteDate: string;
  validUntil: string | null;
  status: QuotationStatus;
  totalValue: number;
  remarks: string | null;
  shopId: string;
  /** The order that was made of it. */
  salesOrderId: string | null;
  customer: { id: string; customerCode?: string; customerName: string; email?: string | null } | null;
  items: QuotationItem[];
  updatedAt?: string;
  /** What the customer wants to pay, and what they wrote to it. */
  customerRequestedTotal: number | null;
  customerRequestNote: string | null;
  /** One quote only: how it can reach the customer. */
  sendBy?: QuoteSendBy;
};

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const amount = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

function normalizeItem(raw: QuoteLineAnswer): QuotationItem {
  return {
    id: String(raw.id ?? ''),
    productId: String(raw.productId ?? ''),
    quantity: amount(raw.quantity),
    uom: String(raw.uom ?? ''),
    unitPrice: amount(raw.unitPrice),
    lineValue: amount(raw.lineValue),
    product: raw.product ?? null,
    ...savedParts(raw),
  };
}

export function normalizeQuotation(raw: unknown): Quotation {
  const quote = raw as QuoteAnswer;
  return {
    id: String(quote.id ?? ''),
    quoteNumber: String(quote.quoteNumber ?? ''),
    quoteDate: String(quote.quoteDate ?? ''),
    validUntil: text(quote.validUntil),
    status: (quote.status as QuotationStatus | undefined) ?? 'DRAFT',
    totalValue: amount(quote.totalValue),
    remarks: text(quote.remarks),
    shopId: String(quote.shopId ?? ''),
    salesOrderId: text(quote.salesOrderId),
    customer: quote.customer ?? null,
    items: Array.isArray(quote.items) ? quote.items.map(normalizeItem) : [],
    updatedAt: text(quote.updatedAt) ?? undefined,
    customerRequestedTotal: quote.customerRequestedTotal == null ? null : amount(quote.customerRequestedTotal),
    customerRequestNote: text(quote.customerRequestNote),
    sendBy: quote.sendBy as QuoteSendBy | undefined,
  };
}

/** The list of quotes. An older server sends its newest ones all at once, and knows neither a search nor a shop there. */
export function useQuotationList({ shopId, search }: { shopId?: string; search?: string }) {
  const paged = useServerCan('document-search');
  const pagedParams = { shop_id: shopId, search };
  return usePagedList<Quotation>({
    queryKey: [...quoteKeys.list(paged ? pagedParams : {}), 'pages'],
    path: '/sales-quotations',
    pagedParams,
    paged,
    sizeParam: 'take',
    map: normalizeQuotation,
    contract: quoteList,
    rowId: (quote) => quote.id,
  });
}

/** One quote as it is now. */
export const readQuotation = async (id: string): Promise<Quotation> => normalizeQuotation(answerOf(quoteOne, (await api.get(`/sales-quotations/${id}`)).data));

/** `isAnew`: read from the server when the page opens, whatever the phone has of it: for a form that changes it. */
export function useQuotation(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  return useQuery({
    queryKey: quoteKeys.detail(id),
    queryFn: () => readQuotation(id),
    enabled: !!id,
    subscribed: useInFront(quoteKeys.detail(id)) || isAnew,
    ...(isAnew ? { refetchOnMount: 'always' as const } : {}),
  });
}

/** Saves a draft quote; the key makes a retry return the quote it already made. */
export const postQuotation = async (body: QuoteBody, key: string): Promise<Quotation> => normalizeQuotation(answerOf(quoteCreate, (await api.post('/sales-quotations', body, { headers: idempotencyHeaders(key) })).data));

type Headers = Record<string, string>;
/** Changes a draft, or one that the customer wants at another price. The headers name the version that was changed (`unmodifiedSince`). */
export const patchQuotation = (id: string, body: QuotePatch, headers: Headers) => api.patch(`/sales-quotations/${id}`, body, { headers });
export const deleteQuotation = (id: string, headers: Headers) => api.delete(`/sales-quotations/${id}`, { headers });

/** What a step answers with: after a send also what has carried it. */
export type QuotationReply = { salesOrderId?: string | null; emailDelivery?: { to?: string } | null; whatsappDelivery?: { to?: string } | null };
export type QuotationStepPath = 'send' | 'resend' | 'accept' | 'cancel' | 'convert-to-sales-order';
/** The steps on a quote, for hooks/use-step. `agreedInPerson`: a draft is accepted without being sent. */
export const stepQuotation = async (id: string, step: QuotationStepPath, headers: Headers, body?: { agreedInPerson: true }): Promise<QuotationReply> =>
  unwrapData<QuotationReply>((await api.post(`/sales-quotations/${id}/${step}`, body, { headers })).data);

/** After a quote was made or has changed: the lists, the orders made of it and what went on WhatsApp. The page of the quote reads itself. */
export function useRefreshQuotations(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [quoteKeys.lists(), soKeys.lists(), dashboardKeys.all, whatsAppKeys.sends]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
