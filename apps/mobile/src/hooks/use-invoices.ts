import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import type { StoredFields } from '@/lib/company-fields';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { toInvoicePayments, type InvoicePayment } from '@/lib/documents/invoice-payments';
import { toEinvoice, type EinvoiceSummary } from '@/lib/einvoice';
import { unwrapData } from '@/lib/envelope';
import { fetchPage, num } from '@/lib/fetch-page';
import { documentStatus } from '@/lib/kit/document-status';
import type { Status } from '@/lib/kit/status';
import { invoiceKeys } from '@/lib/query-keys';

export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

export type Invoice = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string | null;
  status: InvoiceStatus;
  shopId: string;
  /** A further charge on another bill. */
  isDebitNote: boolean;
  totalValue: number;
  paidValue: number;
  creditedValue?: number;
  /** What is still to pay (`invoiceBalance`). */
  balance: number;
  discountAmount?: number;
  taxAmount?: number;
  currency?: string | null;
  remarks?: string | null;
  salesOrderId?: string | null;
  customer?: { id: string; customerCode?: string; customerName: string; email?: string | null; phone?: string | null } | null;
  /** A walk-in sale's buyer: their name and, if given, mobile number. */
  walkInName?: string | null;
  walkInPhone?: string | null;
  /** GST invoice type (REGULAR, EXPORT_WITH_TAX, …); an export's e-way bill needs the port of export. */
  invoiceType?: string | null;
  salesOrder?: { id: string; soNumber?: string } | null;
  updatedAt?: string;
  /** Detail only: its receipts, also the reversed ones. */
  payments: InvoicePayment[];
  /** Detail only (mobile 2.4): the lines as saved, and credit notes against the invoice. */
  items?: InvoiceLine[];
  /** Detail only: the lines of a till bill that keeps none of its own (its order's). */
  billLines?: InvoiceLine[];
  creditNotes?: Array<{ id: string; creditNumber: string; creditDate: string; amount: number; status: string; handedBack?: number }>;
  /** Detail only: its e-way bills. */
  ewayBills?: Array<{ id: string; ewayBillNumber: string; status: string; validUpto: string | null }>;
  /** Its number from the GST portal, when one was asked for. */
  einvoice?: EinvoiceSummary | null;
  /** Detail only: when, why and by whom it was voided. */
  voidedAt?: string | null;
  voidReason?: string | null;
  voidedById?: string | null;
  /** Detail only: the company's own fields. */
  customFields?: StoredFields;
};

export type InvoiceLine = { lineNo: number; productId: string | null; description: string; quantity: number; uom: string; unitPrice: number; gstRate: number; lineValue: number };

/** What a bill billed, line by line: its own lines, or its order's for a till bill that keeps none. */
export function invoiceLines(invoice: Pick<Invoice, 'items' | 'billLines'>): InvoiceLine[] {
  return invoice.items?.length ? invoice.items : (invoice.billLines ?? []);
}

function toInvoiceLine(i: Record<string, unknown>): InvoiceLine {
  return {
    lineNo: num(i.lineNo),
    productId: (i.productId as string) ?? null,
    description: String(i.description ?? ''),
    quantity: num(i.quantity),
    uom: String(i.uom ?? ''),
    unitPrice: num(i.unitPrice),
    gstRate: num(i.gstRate),
    lineValue: num(i.lineValue),
  };
}

function toInvoice(r: Record<string, unknown>): Invoice {
  const amounts = { totalValue: num(r.totalValue), paidValue: num(r.paidValue), creditedValue: num(r.creditedValue) };
  return {
    id: String(r.id ?? ''),
    invoiceNumber: String(r.invoiceNumber ?? ''),
    invoiceDate: String(r.invoiceDate ?? ''),
    dueDate: (r.dueDate as string) ?? null,
    status: (r.status as InvoiceStatus) ?? 'DRAFT',
    shopId: String(r.shopId ?? ''),
    isDebitNote: r.kind === 'DEBIT_NOTE',
    ...amounts,
    balance: invoiceBalance(amounts),
    updatedAt: (r.updatedAt as string) ?? undefined,
    discountAmount: num(r.discountAmount),
    taxAmount: num(r.taxAmount),
    currency: (r.currency as string) ?? null,
    remarks: (r.remarks as string) ?? null,
    salesOrderId: (r.salesOrderId as string) ?? null,
    customer: (r.customer as Invoice['customer']) ?? null,
    walkInName: (r.walkInName as string) ?? null,
    walkInPhone: (r.walkInPhone as string) ?? null,
    invoiceType: (r.invoiceType as string) ?? null,
    salesOrder: (r.salesOrder as Invoice['salesOrder']) ?? null,
    einvoice: toEinvoice(r.einvoice),
    items: Array.isArray(r.items) ? (r.items as Record<string, unknown>[]).map(toInvoiceLine) : undefined,
    billLines: Array.isArray(r.billLines) ? (r.billLines as Record<string, unknown>[]).map(toInvoiceLine) : undefined,
    creditNotes: Array.isArray(r.creditNotes)
      ? (r.creditNotes as Record<string, unknown>[]).map((c) => ({
          id: String(c.id ?? ''),
          creditNumber: String(c.creditNumber ?? ''),
          creditDate: String(c.creditDate ?? ''),
          amount: num(c.amount),
          status: String(c.status ?? ''),
          handedBack: num(c.handedBack),
        }))
      : undefined,
    ewayBills: Array.isArray(r.ewayBills)
      ? (r.ewayBills as Record<string, unknown>[]).map((e) => ({
          id: String(e.id ?? ''),
          ewayBillNumber: String(e.ewayBillNumber ?? ''),
          status: String(e.status ?? ''),
          validUpto: (e.validUpto as string) ?? null,
        }))
      : undefined,
    voidedAt: (r.voidedAt as string) ?? null,
    voidReason: (r.voidReason as string) ?? null,
    voidedById: (r.voidedById as string) ?? null,
    payments: toInvoicePayments(r),
  };
}

/** How a bill stands, and whether it is a further charge on another one. */
export const invoiceStatuses = ({ status, isDebitNote }: Pick<Invoice, 'status' | 'isDebitNote'>): Status[] => [documentStatus('invoice', status), ...(isDebitNote ? [{ label: 'Debit note', tone: 'warning' as const }] : [])];

/** Amount still owed on an invoice (never negative). */
export function invoiceBalance(invoice: Pick<Invoice, 'totalValue' | 'paidValue' | 'creditedValue'>): number {
  return Math.max(0, invoice.totalValue - invoice.paidValue - (invoice.creditedValue ?? 0));
}

export function useInvoicesInfinite(filters: { status?: InvoiceStatus; customerId?: string; search?: string } = {}) {
  return useInfiniteQuery({
    queryKey: [...invoiceKeys.list(filters), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchPage('/invoices', { status: filters.status, customer_id: filters.customerId, search: filters.search }, pageParam, toInvoice),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export type InvoiceFilters = { shopId?: string; status?: InvoiceStatus; search?: string; from?: string; to?: string };

/** The list of customer bills, page by page. Every server knows these filters. A mobile number is found by a newer one only. */
export function useInvoiceList({ shopId, status, search, from, to }: InvoiceFilters) {
  const params = { shop_id: shopId, status, search, date_from: from, date_to: to };
  return usePagedList<Invoice>({
    queryKey: [...invoiceKeys.list(params), 'pages'],
    path: '/invoices',
    params,
    sizeParam: 'take',
    map: (raw) => toInvoice(raw as Record<string, unknown>),
    rowId: (invoice) => invoice.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One bill as it is now, with its receipts. */
export async function readInvoice(id: string): Promise<Invoice> {
  const raw = unwrapData<Record<string, unknown>>((await api.get(`/invoices/${id}`)).data);
  return { ...toInvoice(raw), customFields: (raw.customFields as StoredFields) ?? null };
}

export function useInvoice(id: string) {
  return useQuery({
    queryKey: invoiceKeys.detail(id),
    queryFn: () => readInvoice(id),
    enabled: !!id,
    subscribed: useInFront(invoiceKeys.detail(id)),
  });
}

type Headers = Record<string, string>;
/** The steps on a bill, for hooks/use-step. An email goes to the customer's own address, with the PDF. */
export const emailInvoice = (id: string, headers: Headers) => api.post(`/invoices/${id}/send`, undefined, { headers });
/** One that nothing was paid or credited on. It stays in the list with its number. */
export const voidInvoice = (id: string, reason: string, headers: Headers) => api.post(`/invoices/${id}/void`, { reason }, { headers });
