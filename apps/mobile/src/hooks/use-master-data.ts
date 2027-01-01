import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { customerKeys, invoiceKeys, supplierKeys } from '@/lib/query-keys';
import { toEinvoice, type EinvoiceSummary } from '@/lib/einvoice';
import { useMobileConfig } from '@/hooks/use-mobile-config';

const PAGE_SIZE = 30;

export type Supplier = {
  id: string;
  supplierCode: string;
  supplierName: string;
  contactPerson?: string | null;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  taxId?: string | null;
  vatNumber?: string | null;
  paymentTerms?: string | null;
  rating?: number | null;
  categories?: string[];
  isActive: boolean;
};

export type Customer = {
  id: string;
  customerCode: string;
  customerName: string;
  email?: string | null;
  phone?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
  taxId?: string | null;
  pan?: string | null;
  isActive: boolean;
  shop?: { id: string; shopName: string } | null;
};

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

type CursorMeta = { nextCursor?: string | null; hasMore?: boolean };
type Page<T> = { items: T[]; nextCursor: string | undefined };

/** One page of a cursor-paged list endpoint (`take` + `cursor`, `meta.nextCursor`). */
export async function fetchPage<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  cursor: string | undefined,
  map: (row: Record<string, unknown>) => T,
): Promise<Page<T>> {
  const query: Record<string, string | number> = { take: PAGE_SIZE };
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query[key] = value;
  }
  if (cursor) query.cursor = cursor;
  const res = await api.get(path, { params: query });
  const rows = unwrapData<unknown>(res.data);
  const meta = (res.data as { meta?: CursorMeta } | undefined)?.meta;
  return {
    items: Array.isArray(rows) ? rows.map((row) => map(row as Record<string, unknown>)) : [],
    nextCursor: meta?.hasMore ? (meta.nextCursor ?? undefined) : undefined,
  };
}

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Bank details (account number, IBAN, routing number) come back from the API
 * but are deliberately not carried into the app: nothing on a handset needs
 * them, and they should not sit in the device's cache.
 */
function toSupplier(r: Record<string, unknown>): Supplier {
  return {
    id: String(r.id ?? ''),
    supplierCode: String(r.supplierCode ?? ''),
    supplierName: String(r.supplierName ?? ''),
    contactPerson: (r.contactPerson as string) ?? null,
    email: (r.email as string) ?? null,
    phone: (r.phone as string) ?? null,
    street: (r.street as string) ?? null,
    city: (r.city as string) ?? null,
    state: (r.state as string) ?? null,
    postalCode: (r.postalCode as string) ?? null,
    country: (r.country as string) ?? null,
    taxId: (r.taxId as string) ?? null,
    vatNumber: (r.vatNumber as string) ?? null,
    paymentTerms: (r.paymentTerms as string) ?? null,
    rating: r.rating != null ? num(r.rating) : null,
    categories: Array.isArray(r.categories) ? (r.categories as string[]) : [],
    isActive: Boolean(r.isActive ?? true),
  };
}

function toCustomer(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id ?? ''),
    customerCode: String(r.customerCode ?? ''),
    customerName: String(r.customerName ?? ''),
    email: (r.email as string) ?? null,
    phone: (r.phone as string) ?? null,
    street: (r.street as string) ?? null,
    city: (r.city as string) ?? null,
    state: (r.state as string) ?? null,
    postalCode: (r.postalCode as string) ?? null,
    country: (r.country as string) ?? null,
    taxId: (r.taxId as string) ?? null,
    pan: (r.pan as string) ?? null,
    isActive: Boolean(r.isActive ?? true),
    shop: (r.shop as Customer['shop']) ?? null,
  };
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

export function useSuppliersInfinite(search?: string) {
  const term = search?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: [...supplierKeys.list({ search: term }), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/suppliers', { search: term }, pageParam, toSupplier),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useSupplier(id: string) {
  return useQuery({
    queryKey: supplierKeys.detail(id),
    queryFn: async () => toSupplier(unwrapData<Record<string, unknown>>((await api.get(`/suppliers/${id}`)).data)),
    enabled: !!id,
  });
}

export function useCustomersInfinite(search?: string) {
  const term = search?.trim() || undefined;
  return useInfiniteQuery({
    queryKey: [...customerKeys.list({ search: term }), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/customers', { search: term }, pageParam, toCustomer),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: customerKeys.detail(id),
    queryFn: async () => toCustomer(unwrapData<Record<string, unknown>>((await api.get(`/customers/${id}`)).data)),
    enabled: !!id,
  });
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

/**
 * Fields an administrator has hidden for a module in the tenant configuration.
 * Returns a predicate: `shows('phone')` is false when that field is hidden.
 */
export function useFieldVisibility(module: string): (field: string) => boolean {
  const config = useMobileConfig();
  const hidden = config.data?.modules[module]?.config.hiddenFields;
  const set = new Set(Array.isArray(hidden) ? (hidden as string[]) : []);
  return (field: string) => !set.has(field);
}
