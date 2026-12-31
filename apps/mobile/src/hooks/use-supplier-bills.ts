import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { grKeys } from '@/lib/query-keys';
import { fetchPage } from '@/hooks/use-master-data';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import type { BillItem } from '@/lib/documents/bill-lines';
export { billSupplierName, billToPay } from '@/lib/documents/bill-lines';

export type SupplierBillStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

export type SupplierBill = {
  id: string;
  billNumber: string;
  billDate: string;
  dueDate: string | null;
  status: SupplierBillStatus;
  totalValue: number;
  paidValue: number;
  debitedValue: number;
  tdsAmount: number;
  currency: string | null;
  supplierInvoiceNumber: string | null;
  supplierInvoiceDate: string | null;
  supplier: { id: string; supplierCode?: string | null; supplierName: string } | null;
  goodsReceiptId: string | null;
  /** The order it came from; a one-time seller's name is kept there. */
  purchaseOrder?: { oneTimeSupplierName?: string | null } | null;
  /** Detail only. */
  taxableValue?: number;
  totalCgst?: number;
  totalSgst?: number;
  totalIgst?: number;
  totalCess?: number;
  reverseCharge?: boolean;
  remarks?: string | null;
  goodsReceipt?: { id: string; grNumber: string } | null;
  items?: (ServerLine & { account?: { id: string; code: string; name: string } | null; product?: { productCode: string } | null })[];
};

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function toSupplierBill(r: Record<string, unknown>): SupplierBill {
  return {
    id: String(r.id ?? ''),
    billNumber: String(r.billNumber ?? ''),
    billDate: String(r.billDate ?? ''),
    dueDate: (r.dueDate as string) ?? null,
    status: (r.status as SupplierBillStatus) ?? 'ISSUED',
    totalValue: num(r.totalValue),
    paidValue: num(r.paidValue),
    debitedValue: num(r.debitedValue),
    tdsAmount: num(r.tdsAmount),
    currency: (r.currency as string) ?? null,
    supplierInvoiceNumber: (r.supplierInvoiceNumber as string) ?? null,
    supplierInvoiceDate: (r.supplierInvoiceDate as string) ?? null,
    supplier: (r.supplier as SupplierBill['supplier']) ?? null,
    goodsReceiptId: (r.goodsReceiptId as string) ?? null,
    purchaseOrder: (r.purchaseOrder as SupplierBill['purchaseOrder']) ?? null,
    taxableValue: r.taxableValue === undefined ? undefined : num(r.taxableValue),
    totalCgst: r.totalCgst === undefined ? undefined : num(r.totalCgst),
    totalSgst: r.totalSgst === undefined ? undefined : num(r.totalSgst),
    totalIgst: r.totalIgst === undefined ? undefined : num(r.totalIgst),
    totalCess: r.totalCess === undefined ? undefined : num(r.totalCess),
    reverseCharge: r.reverseCharge === undefined ? undefined : Boolean(r.reverseCharge),
    remarks: (r.remarks as string) ?? null,
    goodsReceipt: (r.goodsReceipt as SupplierBill['goodsReceipt']) ?? null,
    items: Array.isArray(r.items) ? (r.items as SupplierBill['items']) : undefined,
  };
}

export const supplierBillKeys = {
  all: ['supplier-bills'] as const,
  list: (filters: Record<string, unknown>) => [...supplierBillKeys.all, 'list', filters] as const,
  detail: (id: string) => [...supplierBillKeys.all, 'detail', id] as const,
  accounts: () => [...supplierBillKeys.all, 'accounts'] as const,
};

export function useSupplierBillsInfinite(filters: { status?: SupplierBillStatus; supplierId?: string } = {}) {
  return useInfiniteQuery({
    queryKey: supplierBillKeys.list(filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/supplier-bills', { status: filters.status, supplier_id: filters.supplierId }, pageParam, toSupplierBill),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useSupplierBill(id: string) {
  return useQuery({
    queryKey: supplierBillKeys.detail(id),
    queryFn: async () => toSupplierBill(unwrapData<Record<string, unknown>>((await api.get(`/supplier-bills/${id}`)).data)),
    enabled: !!id,
  });
}

export type BillAccount = { id: string; code: string; name: string; rootType: 'EXPENSE' | 'ASSET'; accountType: string | null };

/** GET /supplier-bills/accounts (A14): the accounts a line can be charged to, and whether every line needs one. */
export function useBillAccounts(enabled = true) {
  return useQuery({
    queryKey: supplierBillKeys.accounts(),
    queryFn: async () => unwrapData<{ booksActive: boolean; accounts: BillAccount[] }>((await api.get('/supplier-bills/accounts')).data),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export type ExpenseBillBody = {
  shopId: string;
  supplierId: string;
  billDate: string;
  supplierInvoiceNumber?: string;
  supplierInvoiceDate?: string;
  reverseCharge?: boolean;
  items: BillItem[];
};

/** POST /supplier-bills/preview (A14). */
export type BillPreview = {
  lines: (ServerLine & { accountId?: string | null })[];
  totals: ServerTotals;
  pricesIncludeTax: boolean;
  reverseCharge: boolean;
  currency: string | null;
  tds: { sectionCode: string; rate: string; amount: string } | null;
  /** What the supplier is owed after TDS. */
  payable: string;
  /** Under reverse charge: the GST you pay the government. */
  reverseChargeTax: string;
  /** Input GST the lines cannot claim. */
  blockedTax: string;
};

function invalidateMoney(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: supplierBillKeys.all });
  void queryClient.invalidateQueries({ queryKey: ['finance-overview'] });
  void queryClient.invalidateQueries({ queryKey: ['party-finance'] });
}

/** Saves a bill without a goods receipt; the key makes a retry return the bill it already made. */
export function useCreateExpenseBill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: ExpenseBillBody }) =>
      toSupplierBill(unwrapData<Record<string, unknown>>((await api.post('/supplier-bills', body, { headers: { 'x-idempotency-key': key } })).data)),
    onSuccess: () => invalidateMoney(queryClient),
  });
}

export type ReceiptBillBody = { supplierId?: string; supplierInvoiceNumber?: string; supplierInvoiceDate?: string; lines?: { grItemId: string; unitCost?: number }[] };

/** Saves a bill from a posted goods receipt (Q4); the key makes a retry return it instead of "already billed". */
export function useCreateReceiptBill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, grId, body }: { key: string; grId: string; body: ReceiptBillBody }) =>
      toSupplierBill(unwrapData<Record<string, unknown>>((await api.post(`/supplier-bills/from-gr/${grId}`, body, { headers: { 'x-idempotency-key': key } })).data)),
    onSuccess: () => {
      invalidateMoney(queryClient);
      void queryClient.invalidateQueries({ queryKey: grKeys.all });
    },
  });
}
