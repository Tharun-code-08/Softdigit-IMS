import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { supplierBillCreate, supplierBillFromReceipt, supplierBillList, supplierBillOne, type SupplierBillAnswer } from '@/contracts/supplier-bill';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import { billToPay } from '@/lib/documents/bill-lines';
import type { BillOwed, ExpenseBillBody, ReceiptBillBody } from '@/lib/documents/supplier-bill-form';
import { unwrapData } from '@/lib/envelope';
import { num } from '@/lib/fetch-page';
import { grKeys, MONEY_FIGURES } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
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
  /** What is still to pay. */
  toPay: number;
  currency: string | null;
  supplierInvoiceNumber: string | null;
  supplierInvoiceDate: string | null;
  supplier: { id: string; supplierCode?: string | null; supplierName: string } | null;
  goodsReceiptId: string | null;
  shopId: string | null;
  /** The order it came from; a one-time seller's name is kept there. */
  purchaseOrder?: { oneTimeSupplierName?: string | null } | null;
  updatedAt?: string;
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

export function toSupplierBill(raw: unknown): SupplierBill {
  const r = raw as SupplierBillAnswer;
  const money = { totalValue: num(r.totalValue), paidValue: num(r.paidValue), debitedValue: num(r.debitedValue), tdsAmount: num(r.tdsAmount) };
  return {
    id: String(r.id ?? ''),
    billNumber: String(r.billNumber ?? ''),
    billDate: String(r.billDate ?? ''),
    dueDate: r.dueDate ?? null,
    status: (r.status as SupplierBillStatus | undefined) ?? 'ISSUED',
    ...money,
    toPay: billToPay(money),
    updatedAt: r.updatedAt ?? undefined,
    currency: r.currency ?? null,
    supplierInvoiceNumber: r.supplierInvoiceNumber ?? null,
    supplierInvoiceDate: r.supplierInvoiceDate ?? null,
    supplier: r.supplier ?? null,
    goodsReceiptId: r.goodsReceiptId ?? null,
    shopId: r.shopId ?? null,
    purchaseOrder: r.purchaseOrder ?? null,
    taxableValue: r.taxableValue === undefined ? undefined : num(r.taxableValue),
    totalCgst: r.totalCgst === undefined ? undefined : num(r.totalCgst),
    totalSgst: r.totalSgst === undefined ? undefined : num(r.totalSgst),
    totalIgst: r.totalIgst === undefined ? undefined : num(r.totalIgst),
    totalCess: r.totalCess === undefined ? undefined : num(r.totalCess),
    reverseCharge: r.reverseCharge === undefined ? undefined : Boolean(r.reverseCharge),
    remarks: r.remarks ?? null,
    goodsReceipt: r.goodsReceipt ?? null,
    // With more in each line than is looked at here.
    items: Array.isArray(r.items) ? (r.items as unknown as SupplierBill['items']) : undefined,
  };
}

export const supplierBillKeys = {
  all: ['supplier-bills'] as const,
  lists: () => [...supplierBillKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...supplierBillKeys.lists(), filters] as const,
  detail: (id: string) => [...supplierBillKeys.all, 'detail', id] as const,
  accounts: () => [...supplierBillKeys.all, 'accounts'] as const,
  terms: () => [...supplierBillKeys.all, 'terms'] as const,
};

/** The list of supplier bills, page by page. `unpaid`: only what has something left to pay, from a server that knows `unpaid-bills`. */
export function useSupplierBillList({ shopId, status, unpaid, search }: { shopId?: string; status?: SupplierBillStatus; unpaid?: true; search?: string }) {
  const params = { shop_id: shopId, status, unpaid, search };
  return usePagedList<SupplierBill>({ queryKey: [...supplierBillKeys.list(params), 'pages'], path: '/supplier-bills', params, sizeParam: 'take', map: toSupplierBill, contract: supplierBillList, rowId: (bill) => bill.id });
}

/** One bill as it is now. */
export const readSupplierBill = async (id: string): Promise<SupplierBill> => toSupplierBill(answerOf(supplierBillOne, (await api.get(`/supplier-bills/${id}`)).data));

export function useSupplierBill(id: string) {
  return useQuery({ queryKey: supplierBillKeys.detail(id), queryFn: () => readSupplierBill(id), enabled: !!id, subscribed: useInFront(supplierBillKeys.detail(id)) });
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

export type BillTerm = { id: string; name: string };
/** The payment terms that a bill can name: none until the books are set up, and none with an older server. */
export function useSupplierBillTerms(enabled: boolean) {
  return useQuery({
    queryKey: supplierBillKeys.terms(),
    queryFn: async () => unwrapData<{ terms: BillTerm[] }>((await api.get('/supplier-bills/payment-terms')).data).terms,
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

/** POST /supplier-bills/preview: the bill as it would be saved. `payable`: what the supplier is owed after TDS. */
export type BillPreview = BillOwed & {
  lines: (ServerLine & { accountId?: string | null })[];
  totals: ServerTotals;
  pricesIncludeTax: boolean;
  currency: string | null;
};

/** POST /supplier-bills/from-gr/:id/preview: the bill as it would be made from the receipt. */
export type ReceiptBillPreview = BillOwed & {
  grNumber: string;
  supplier: { id: string; supplierName: string };
  currency: string | null;
  receiptValue: string;
  taxableInBase: string;
  varianceAmount: string;
  /** Over the allowance: the server refuses the bill, with this message. */
  overBilling: { message: string } | null;
  lines: (ServerLine & { grItemId: string; receiptRate?: string; productCode?: string | null })[];
  totals: ServerTotals;
};

/** Saves a bill without a goods receipt; the key makes a retry return the bill it already made. */
export const postExpenseBill = async (body: ExpenseBillBody, key: string): Promise<SupplierBill> => toSupplierBill(answerOf(supplierBillCreate, (await api.post('/supplier-bills', body, { headers: idempotencyHeaders(key) })).data));

/** Saves a bill from a posted goods receipt; the key makes a retry return it instead of "already billed". */
export const postReceiptBill = async (grId: string, body: ReceiptBillBody, key: string): Promise<SupplierBill> =>
  toSupplierBill(answerOf(supplierBillFromReceipt, (await api.post(`/supplier-bills/from-gr/${grId}`, body, { headers: idempotencyHeaders(key) })).data));

/** Voids a bill nothing was paid on, for hooks/use-step. */
export const voidSupplierBill = (id: string, reason: string, headers: Record<string, string>) => api.post(`/supplier-bills/${id}/void`, { reason }, { headers });

/** After a bill was made or voided: what is owed, and the receipts, as one can be billed once. The page of the bill reads itself. */
export function useRefreshSupplierBills(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [supplierBillKeys.lists(), grKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}
