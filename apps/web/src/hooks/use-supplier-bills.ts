import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';

export type SupplierBillStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'VOID';

export type SupplierBill = {
  id: string;
  billNumber: string;
  billDate: string;
  dueDate?: string | null;
  status: SupplierBillStatus;
  totalValue: string | number;
  paidValue?: string | number;
  purchaseOrderId?: string | null;
  goodsReceiptId?: string | null;
  shopId: string;
  supplierId: string;
  supplier?: { id: string; supplierCode?: string; supplierName: string };
  purchaseOrder?: { poNumber: string } | null;
  /** The supplier's own invoice number and date. */
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate?: string | null;
};

export type SupplierBillFilters = {
  shopId?: string;
  status?: SupplierBillStatus;
  supplierId?: string;
  take?: number;
};

export type CreateSupplierBillPayload = {
  billNumber?: string;
  billDate?: string;
  supplierId?: string;
  dueDate?: string;
  remarks?: string;
  supplierInvoiceNumber?: string;
  supplierInvoiceDate?: string;
  paymentTermsTemplateId?: string;
  /** The supplier's prices where they differ from the goods receipt. */
  lineCosts?: { grItemId: string; unitCost: number }[];
};

/** One line of a bill without a goods receipt. */
export type SupplierBillLinePayload = {
  description: string;
  accountId?: string;
  quantity: number;
  uom?: string;
  unitCost: number;
  gstRate?: number;
  hsnCode?: string;
};

export type CreateStandaloneBillPayload = Omit<CreateSupplierBillPayload, 'lineCosts'> & {
  supplierId: string;
  shopId?: string;
  items: SupplierBillLinePayload[];
};

const keys = {
  all: ['supplier-bills'] as const,
  lists: () => [...keys.all, 'list'] as const,
  list: (filters: SupplierBillFilters) => [...keys.lists(), filters] as const,
};

function extractRows(payload: unknown): SupplierBill[] {
  if (Array.isArray(payload)) return payload as SupplierBill[];
  if (!payload || typeof payload !== 'object') return [];
  const source = payload as { data?: unknown; items?: unknown[] };
  if (Array.isArray(source.items)) return source.items as SupplierBill[];
  if (Array.isArray(source.data)) return source.data as SupplierBill[];
  return [];
}

export function useSupplierBills(filters: SupplierBillFilters = {}) {
  return useQuery({
    queryKey: keys.list(filters),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.shopId) params.set('shop_id', filters.shopId);
      if (filters.status) params.set('status', filters.status);
      if (filters.supplierId) params.set('supplier_id', filters.supplierId);
      if (filters.take) params.set('take', String(filters.take));
      const qs = params.toString();
      const res = await api.get(`/supplier-bills${qs ? `?${qs}` : ''}`);
      return extractRows(res.data?.data ?? res.data);
    },
  });
}

export function useCreateSupplierBillFromGr() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      grId,
      ...payload
    }: CreateSupplierBillPayload & { grId: string }) => {
      const res = await api.post(`/supplier-bills/from-gr/${grId}`, payload);
      return res.data.data as SupplierBill;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
      qc.invalidateQueries({ queryKey: ['supplier-payments'] });
    },
  });
}

export type BillAccount = { id: string; code: string; name: string; rootType: string };

const NOT_FOR_BILL_LINES = new Set(['STOCK', 'RECEIVABLE', 'PAYABLE', 'CASH', 'BANK', 'TAX', 'STOCK_RECEIVED_NOT_BILLED', 'TEMPORARY']);

/**
 * Expense and asset accounts a bill line may be charged to; an empty list for a
 * company without accounting (its bills then need no account).
 */
export function useBillAccounts() {
  return useQuery({
    queryKey: ['accounting', 'bill-accounts'],
    queryFn: async () => {
      try {
        const res = await api.get('/accounting/accounts');
        const rows = ((res.data?.data ?? res.data) ?? []) as (BillAccount & { accountType: string | null; isGroup: boolean; isActive: boolean; isFrozen: boolean })[];
        return rows
          .filter((a) => !a.isGroup && a.isActive && !a.isFrozen && (a.rootType === 'EXPENSE' || a.rootType === 'ASSET') && !(a.accountType && NOT_FOR_BILL_LINES.has(a.accountType)))
          .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      } catch {
        return [] as BillAccount[];
      }
    },
    retry: false,
  });
}

/** Rough totals of bill lines before saving (the server splits GST into CGST + SGST or IGST). */
export function estimateBillTotals(lines: { quantity: number; unitCost: number; gstRate: number }[]) {
  const paise = lines.reduce(
    (acc, l) => {
      const taxable = Math.round((Number(l.quantity) || 0) * (Number(l.unitCost) || 0) * 100);
      return { taxable: acc.taxable + taxable, gst: acc.gst + Math.round((taxable * (Number(l.gstRate) || 0)) / 100) };
    },
    { taxable: 0, gst: 0 },
  );
  return { taxable: paise.taxable / 100, gst: paise.gst / 100, total: (paise.taxable + paise.gst) / 100 };
}

export function useCreateStandaloneSupplierBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateStandaloneBillPayload) => {
      const res = await api.post('/supplier-bills', payload);
      return res.data.data as SupplierBill;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
      qc.invalidateQueries({ queryKey: ['supplier-payments'] });
    },
  });
}

export function useVoidSupplierBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason?: string }) => {
      const res = await api.post(`/supplier-bills/${id}/void`, { reason });
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
    },
  });
}
