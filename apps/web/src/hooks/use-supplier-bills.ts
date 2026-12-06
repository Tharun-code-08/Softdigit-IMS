import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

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
  /** Its purchase order: a one-time supplier's order carries the seller's own details. */
  purchaseOrder?: { poNumber: string; oneTimeSupplierName?: string | null; oneTimeSupplierPhone?: string | null; oneTimeSupplierEmail?: string | null } | null;
  /** The supplier's own invoice number and date. */
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate?: string | null;
  /** Reverse charge: the buyer pays the GST, so totalValue is the value before GST. */
  reverseCharge?: boolean;
  /** An import (accounting 9.4), from a supplier outside India. */
  isImport?: boolean;
  /** TDS the bill deducted: the supplier is owed totalValue less this. */
  tdsAmount?: string | number;
  /** A foreign-currency bill (an import, accounting 6.1c): its currency and its rate to the base currency. */
  currency?: string | null;
  fxRateUsed?: string | number | null;
};

export type SupplierBillFilters = {
  shopId?: string;
  status?: SupplierBillStatus;
  supplierId?: string;
  /** Apps plan S14: bills on one purchase order or goods receipt. */
  purchaseOrderId?: string;
  goodsReceiptId?: string;
  take?: number;
};

export type CreateSupplierBillPayload = {
  billNumber?: string;
  billDate?: string;
  supplierId?: string;
  dueDate?: string;
  remarks?: string;
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId } on its expense lines (from a receipt, its price variance). */
  dimensions?: Record<string, string>;
  supplierInvoiceNumber?: string;
  supplierInvoiceDate?: string;
  paymentTermsTemplateId?: string;
  /** Reverse charge: you pay the GST to the government; the supplier is owed the value before GST. */
  reverseCharge?: boolean;
  /** An import (accounting 9.4), from a supplier outside India; left out, the server decides by currency and supplier. */
  isImport?: boolean;
  /** A foreign currency, and its rate to the base currency (left out: the company rate on the bill date). */
  currency?: string;
  exchangeRate?: number;
  /** Per goods-receipt line: the supplier's price where it differs, the GST they charged, and blocked credit. */
  lines?: ReceiptBillLinePayload[];
};

/** One goods-receipt line on its bill; anything left out takes the receipt's price and the line's own GST rate. */
export type ReceiptBillLinePayload = {
  grItemId: string;
  unitCost?: number;
  gstRate?: number;
  itcEligible?: boolean;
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
  /** Sent as false for blocked credit (the tax is charged to the line's account). */
  itcEligible?: boolean;
  /** Both or neither: the cost is deferred and recognized month by month into the line's account (accounting 6.4b). */
  serviceStartDate?: string;
  serviceEndDate?: string;
  /** Accounting dimensions of this line, over the bill's. */
  dimensions?: Record<string, string>;
};

export type CreateStandaloneBillPayload = Omit<CreateSupplierBillPayload, 'lines'> & {
  supplierId: string;
  shopId?: string;
  items: SupplierBillLinePayload[];
};

type Money = string | number;

/** A bill from a goods receipt as the server would create it (nothing saved). */
export type ReceiptBillPreview = {
  goodsReceiptId: string;
  grNumber: string;
  supplier: { id: string; supplierName: string; taxId: string | null; registered: boolean };
  supplyType: 'INTRA_STATE' | 'INTER_STATE';
  reverseCharge: boolean;
  /** An import (accounting 9.4), from a supplier outside India. */
  isImport?: boolean;
  /** A foreign-currency bill: its currency and rate (lines and totals are in it); the base currency. */
  currency?: string | null;
  exchangeRate?: Money | null;
  baseCurrency?: string;
  /** In the base currency: the receipt's value, the bill's value before GST, and the variance. */
  receiptValue: Money;
  taxableInBase?: Money;
  varianceAmount: Money;
  overBilling: { allowancePercent: Money; ceiling: Money; message: string } | null;
  lines: {
    lineNo: number;
    grItemId: string;
    productId: string;
    productCode: string | null;
    description: string | null;
    quantity: Money;
    uom: string;
    receiptRate: Money;
    unitCost: Money;
    gstRate: Money;
    /** Where the rate came from: given on the line, the HSN code, the product, or none. */
    rateSource: 'LINE' | 'HSN' | 'PRODUCT' | 'NONE';
    hsnCode: string | null;
    taxableValue: Money;
    cgstAmount: Money;
    sgstAmount: Money;
    igstAmount: Money;
    cessAmount: Money;
    lineValue: Money;
    itcEligible: boolean;
  }[];
  totals: { totalValue: Money; taxableValue: Money; totalCgst: Money; totalSgst: Money; totalIgst: Money; totalCess: Money };
  taxTotal: Money;
  blockedTax: Money;
  reverseChargeTax: Money;
  /** TDS the bill would deduct (its section's), and what the supplier would then be owed. */
  tds?: { sectionCode: string; base: Money; rate: Money; amount: Money; note: string } | null;
  payable?: Money;
};

/** The bill a goods receipt would make with these choices, worked out by the server (lines, GST, totals, variance). */
export function useReceiptBillPreview(grId: string, payload: Pick<CreateSupplierBillPayload, 'reverseCharge' | 'isImport' | 'lines' | 'currency' | 'exchangeRate'>) {
  return useQuery({
    queryKey: [...keys.all, 'preview', grId, payload],
    queryFn: async () => {
      const res = await api.post(`/supplier-bills/from-gr/${grId}/preview`, payload);
      return apiData(res) as ReceiptBillPreview;
    },
    enabled: Boolean(grId),
    retry: false,
    // While a change is being worked out, keep showing the same receipt's last figures (never another receipt's).
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[2] === grId ? previous : undefined),
  });
}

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

export function useSupplierBills(filters: SupplierBillFilters = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: keys.list(filters),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.shopId) params.set('shop_id', filters.shopId);
      if (filters.status) params.set('status', filters.status);
      if (filters.supplierId) params.set('supplier_id', filters.supplierId);
      if (filters.purchaseOrderId) params.set('purchase_order_id', filters.purchaseOrderId);
      if (filters.goodsReceiptId) params.set('goods_receipt_id', filters.goodsReceiptId);
      if (filters.take) params.set('take', String(filters.take));
      const qs = params.toString();
      const res = await api.get(`/supplier-bills${qs ? `?${qs}` : ''}`);
      return extractRows(apiData(res));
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
        const rows = ((apiData(res)) ?? []) as (BillAccount & { accountType: string | null; isGroup: boolean; isActive: boolean; isFrozen: boolean })[];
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

/**
 * Rough totals of bill lines before saving (the server splits GST into CGST + SGST or IGST). Under reverse
 * charge the supplier is owed the value before GST (payable), and the GST is yours to pay.
 */
export function estimateBillTotals(
  lines: { quantity: number; unitCost: number; gstRate: number }[],
  options: { reverseCharge?: boolean; imported?: boolean; pricesIncludeTax?: boolean } = {},
) {
  // MRP pricing as the server applies it: never under reverse charge or on an import.
  const inclusive = Boolean(options.pricesIncludeTax) && !options.reverseCharge && !options.imported;
  const paise = lines.reduce(
    (acc, l) => {
      const amount = Math.round((Number(l.quantity) || 0) * (Number(l.unitCost) || 0) * 100);
      const rate = Number(l.gstRate) || 0;
      if (inclusive) {
        const taxable = Math.round(amount / (1 + rate / 100));
        return { taxable: acc.taxable + taxable, gst: acc.gst + (amount - taxable) };
      }
      return { taxable: acc.taxable + amount, gst: acc.gst + Math.round((amount * rate) / 100) };
    },
    { taxable: 0, gst: 0 },
  );
  const total = (paise.taxable + paise.gst) / 100;
  return { taxable: paise.taxable / 100, gst: paise.gst / 100, total, payable: options.reverseCharge ? paise.taxable / 100 : total };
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
