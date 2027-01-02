import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { invoiceList, invoiceOne, type InvoiceAnswer, type InvoiceLineAnswer } from '@/contracts/invoice';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import type { StoredFields } from '@/lib/company-fields';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { toInvoicePayments, type InvoicePayment } from '@/lib/documents/invoice-payments';
import { toEinvoice, type EinvoiceSummary } from '@/lib/einvoice';
import { num } from '@/lib/fetch-page';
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
  /** The kinds of its tax. None on an older bill. */
  cgst?: number;
  sgst?: number;
  igst?: number;
  cess?: number;
  /** The GST code of the state that it was supplied to. */
  placeOfSupply?: string | null;
  currency?: string | null;
  remarks?: string | null;
  salesOrderId?: string | null;
  customer?: { id: string; customerCode?: string; customerName: string; email?: string | null; phone?: string | null; /** Their number of today: the bill keeps none of its own. */ taxId?: string | null } | null;
  /** A walk-in sale's buyer: their name and, if given, mobile number. */
  walkInName?: string | null;
  walkInPhone?: string | null;
  /** GST invoice type (REGULAR, EXPORT_WITH_TAX, …); an export's e-way bill needs the port of export. */
  invoiceType?: string | null;
  salesOrder?: { id: string; soNumber?: string } | null;
  updatedAt?: string;
  /** Detail only: its receipts, also the reversed ones. */
  payments: InvoicePayment[];
  /** Detail only: the lines as saved, and credit notes against the invoice. */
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

function toInvoiceLine(i: InvoiceLineAnswer): InvoiceLine {
  return {
    lineNo: num(i.lineNo),
    productId: i.productId ?? null,
    description: String(i.description ?? ''),
    quantity: num(i.quantity),
    uom: String(i.uom ?? ''),
    unitPrice: num(i.unitPrice),
    gstRate: num(i.gstRate),
    lineValue: num(i.lineValue),
  };
}

function toInvoice(raw: unknown): Invoice {
  const r = raw as InvoiceAnswer;
  const amounts = { totalValue: num(r.totalValue), paidValue: num(r.paidValue), creditedValue: num(r.creditedValue) };
  return {
    id: String(r.id ?? ''),
    invoiceNumber: String(r.invoiceNumber ?? ''),
    invoiceDate: String(r.invoiceDate ?? ''),
    dueDate: r.dueDate ?? null,
    status: (r.status as InvoiceStatus | undefined) ?? 'DRAFT',
    shopId: String(r.shopId ?? ''),
    isDebitNote: r.kind === 'DEBIT_NOTE',
    ...amounts,
    balance: invoiceBalance(amounts),
    updatedAt: r.updatedAt ?? undefined,
    discountAmount: num(r.discountAmount),
    taxAmount: num(r.taxAmount),
    cgst: num(r.totalCgst),
    sgst: num(r.totalSgst),
    igst: num(r.totalIgst),
    cess: num(r.totalCess),
    placeOfSupply: r.placeOfSupply ?? null,
    currency: r.currency ?? null,
    remarks: r.remarks ?? null,
    salesOrderId: r.salesOrderId ?? null,
    customer: r.customer ?? null,
    walkInName: r.walkInName ?? null,
    walkInPhone: r.walkInPhone ?? null,
    invoiceType: r.invoiceType ?? null,
    salesOrder: r.salesOrder ?? null,
    einvoice: toEinvoice(r.einvoice),
    items: Array.isArray(r.items) ? r.items.map(toInvoiceLine) : undefined,
    billLines: Array.isArray(r.billLines) ? r.billLines.map(toInvoiceLine) : undefined,
    creditNotes: Array.isArray(r.creditNotes)
      ? r.creditNotes.map((c) => ({
          id: String(c.id ?? ''),
          creditNumber: String(c.creditNumber ?? ''),
          creditDate: String(c.creditDate ?? ''),
          amount: num(c.amount),
          status: String(c.status ?? ''),
          handedBack: num(c.handedBack),
        }))
      : undefined,
    ewayBills: Array.isArray(r.ewayBills)
      ? r.ewayBills.map((e) => ({
          id: String(e.id ?? ''),
          ewayBillNumber: String(e.ewayBillNumber ?? ''),
          status: String(e.status ?? ''),
          validUpto: e.validUpto ?? null,
        }))
      : undefined,
    voidedAt: r.voidedAt ?? null,
    voidReason: r.voidReason ?? null,
    voidedById: r.voidedById ?? null,
    payments: toInvoicePayments(r),
  };
}

/** How a bill stands, and whether it is a further charge on another one. */
export const invoiceStatuses = ({ status, isDebitNote }: Pick<Invoice, 'status' | 'isDebitNote'>): Status[] => [documentStatus('invoice', status), ...(isDebitNote ? [{ label: 'Debit note', tone: 'warning' as const }] : [])];

/** Amount still owed on an invoice (never negative). */
export function invoiceBalance(invoice: Pick<Invoice, 'totalValue' | 'paidValue' | 'creditedValue'>): number {
  return Math.max(0, invoice.totalValue - invoice.paidValue - (invoice.creditedValue ?? 0));
}

/** `unpaid`: only what has something left to pay, from a server that knows `unpaid-bills`. */
export type InvoiceFilters = { shopId?: string; customerId?: string; status?: InvoiceStatus; unpaid?: true; search?: string; from?: string; to?: string };

/** The list of customer bills, page by page. Every server knows the other filters. A mobile number is found by a newer one only. */
export function useInvoiceList({ shopId, customerId, status, unpaid, search, from, to }: InvoiceFilters) {
  const params = { shop_id: shopId, customer_id: customerId, status, unpaid, search, date_from: from, date_to: to };
  return usePagedList<Invoice>({
    queryKey: [...invoiceKeys.list(params), 'pages'],
    path: '/invoices',
    params,
    sizeParam: 'take',
    map: toInvoice,
    contract: invoiceList,
    rowId: (invoice) => invoice.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One bill as it is now, with its receipts. */
export async function readInvoice(id: string): Promise<Invoice> {
  const raw = answerOf(invoiceOne, (await api.get(`/invoices/${id}`)).data);
  return { ...toInvoice(raw), customFields: raw.customFields ?? null };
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
/** Asks the GST portal for its number once more. The answer comes later, and stands on the bill then. */
export const askPortalAgain = ({ id, isDebitNote }: Pick<Invoice, 'id' | 'isDebitNote'>, headers: Headers) =>
  api.post('/accounting/einvoices/generate', { documentType: isDebitNote ? 'DEBIT_NOTE' : 'INVOICE', documentId: id }, { headers });
/** One that nothing was paid or credited on. It stays in the list with its number. */
export const voidInvoice = (id: string, reason: string, headers: Headers) => api.post(`/invoices/${id}/void`, { reason }, { headers });
