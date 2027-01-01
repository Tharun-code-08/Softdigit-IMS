import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { toEinvoice, type EinvoiceSummary } from '@/lib/einvoice';
import { unwrapData } from '@/lib/envelope';
import { fetchPage, num } from '@/lib/fetch-page';
import { invoiceKeys } from '@/lib/query-keys';

export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

export type Invoice = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate?: string | null;
  status: InvoiceStatus;
  totalValue: number;
  paidValue: number;
  creditedValue?: number;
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
  payments?: Array<{ id: string; amount: number; method?: string | null; reference?: string | null }>;
  /** Detail only (mobile 2.4): the lines as saved, and credit notes against the invoice. */
  items?: InvoiceLine[];
  /** Detail only: the lines of a till bill that keeps none of its own (its order's). */
  billLines?: InvoiceLine[];
  creditNotes?: Array<{ id: string; creditNumber: string; creditDate: string; amount: number; status: string; handedBack?: number }>;
  /** Its number from the GST portal, when one was asked for. */
  einvoice?: EinvoiceSummary | null;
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
  return {
    id: String(r.id ?? ''),
    invoiceNumber: String(r.invoiceNumber ?? ''),
    invoiceDate: String(r.invoiceDate ?? ''),
    dueDate: (r.dueDate as string) ?? null,
    status: (r.status as InvoiceStatus) ?? 'DRAFT',
    totalValue: num(r.totalValue),
    paidValue: num(r.paidValue),
    creditedValue: num(r.creditedValue),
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
    payments: Array.isArray(r.payments)
      ? (r.payments as Record<string, unknown>[]).map((p) => ({
          id: String(p.id ?? ''),
          amount: num(p.amount),
          method: (p.method as string) ?? null,
          reference: (p.reference as string) ?? null,
        }))
      : [],
  };
}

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

export function useInvoice(id: string) {
  return useQuery({
    queryKey: invoiceKeys.detail(id),
    queryFn: async () => toInvoice(unwrapData<Record<string, unknown>>((await api.get(`/invoices/${id}`)).data)),
    enabled: !!id,
  });
}
