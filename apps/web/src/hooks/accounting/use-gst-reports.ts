import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

export type GstDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE' | 'BILL' | 'RETURN' | 'BILL_OF_ENTRY';

export type GstDocumentRow = {
  date: string;
  documentType: GstDocumentType;
  documentId: string;
  number: string;
  reference: string | null;
  partyName: string;
  partyGstin: string | null;
  ownGstin: string | null;
  placeOfSupply: string | null;
  interState: boolean;
  reverseCharge: boolean;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  cess: string;
  total: string;
  itcEligible?: string;
  itcIneligible?: string;
};

export type GstItemRow = {
  date: string;
  documentType: GstDocumentType;
  documentId: string;
  number: string;
  partyName: string;
  partyGstin: string | null;
  hsn: string | null;
  description: string;
  quantity: string;
  uom: string;
  rate: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  cess: string;
  itcEligible?: boolean;
};

export type GstRegisterTotals = { documents: number; taxable: string; cgst: string; sgst: string; igst: string; cess: string; total: string; itcEligible?: string; itcIneligible?: string };

export type GstRegister =
  | { period: { from: string; to: string }; view: 'documents'; rows: GstDocumentRow[]; totals: GstRegisterTotals }
  | { period: { from: string; to: string }; view: 'items'; rows: GstItemRow[]; totals: GstRegisterTotals };

export type HsnSummaryRow = { b2b?: boolean; hsn: string; description: string; uom: string; rate: string; quantity: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string; total: string };
export type HsnSummary = {
  period: { from: string; to: string };
  side: 'outward' | 'inward';
  rows: HsnSummaryRow[];
  totals: { quantity: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string; total: string };
};

export type GstReportFilters = { from?: string; to?: string; registrationId?: string; shopId?: string };
export type GstRegisterKind = 'sales' | 'purchases';

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
/** Only the filters that are set, so the server applies its defaults (this month to date) to the rest. */
const params = (filters: object) => Object.fromEntries(Object.entries(filters).filter(([, v]) => Boolean(v)));
const path = (kind: GstRegisterKind) => (kind === 'sales' ? 'sales-register' : 'purchase-register');

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

/** The sales or purchase register, by document or by line. */
export function useGstRegister(kind: GstRegisterKind, filters: GstReportFilters & { view: 'documents' | 'items' }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gst-reports', tenant, kind, filters],
    queryFn: async () => unwrap<GstRegister>(await api.get(`/accounting/gst-reports/${path(kind)}`, { params: params(filters) })),
  });
}

/** The HSN summary of outward (B2B and B2C) or inward supplies. */
export function useHsnSummary(filters: GstReportFilters & { side: 'outward' | 'inward' }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gst-reports', tenant, 'hsn', filters],
    queryFn: async () => unwrap<HsnSummary>(await api.get('/accounting/gst-reports/hsn-summary', { params: params(filters) })),
  });
}

export type Gstr1RateItem = { rate: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string };
export type Gstr1Entry = {
  number: string;
  date: string;
  value: string;
  placeOfSupply: string | null;
  partyName: string;
  partyGstin: string | null;
  items: Gstr1RateItem[];
  noteType?: 'C' | 'D';
  against?: string | null;
  /** B2B and CDNR: regular, SEZ with or without IGST, deemed export (slice 9.3). */
  invoiceType?: 'R' | 'SEWP' | 'SEWOP' | 'DE';
  /** CDNUR: a note on an export, with or without IGST. */
  exportType?: 'EXPWP' | 'EXPWOP';
};
/** Table 6A: an export (slice 9.3). */
export type Gstr1Export = { exportType: 'WPAY' | 'WOPAY'; number: string; date: string; value: string; partyName: string; portCode: string | null; shippingBillNumber: string | null; shippingBillDate: string | null; items: Gstr1RateItem[] };
export type Gstr1Section = 'B2B' | 'B2CL' | 'B2CS' | 'EXP' | 'CDNR' | 'CDNUR' | 'NIL';
export type Gstr1 = {
  period: { from: string; to: string };
  gstin: string | null;
  gstins: string[];
  b2b: Gstr1Entry[];
  b2cl: Gstr1Entry[];
  b2cs: { supplyType: 'INTRA' | 'INTER'; placeOfSupply: string | null; rate: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string }[];
  exp: Gstr1Export[];
  cdnr: Gstr1Entry[];
  cdnur: Gstr1Entry[];
  nil: { supplyType: 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C'; nilRated: string }[];
  hsn: { b2b: HsnSummaryRow[]; b2c: HsnSummaryRow[] };
  documents: { kind: 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE'; from: string; to: string; total: number; cancelled: number; issued: number }[];
  summary: { section: Gstr1Section; documents: number; taxable: string; igst: string; cgst: string; sgst: string; cess: string }[];
  warnings: string[];
};

/** GSTR-1 for the period: its tables, a summary per table, and anything that needs fixing before filing. */
export function useGstr1(filters: GstReportFilters) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gst-reports', tenant, 'gstr1', filters],
    queryFn: async () => unwrap<Gstr1>(await api.get('/accounting/gst-reports/gstr1', { params: params(filters) })),
  });
}

export type Gstr3bAmounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
export type Gstr3b = {
  period: { from: string; to: string };
  gstin: string | null;
  gstins: string[];
  outward: { taxable: Gstr3bAmounts; zeroRated: Gstr3bAmounts; nilExempt: Gstr3bAmounts; reverseCharge: Gstr3bAmounts; nonGst: Gstr3bAmounts };
  interStateUnregistered: { placeOfSupply: string; taxable: string; igst: string }[];
  itc: {
    importGoods: Gstr3bAmounts;
    importServices: Gstr3bAmounts;
    reverseCharge: Gstr3bAmounts;
    isd: Gstr3bAmounts;
    others: Gstr3bAmounts;
    available: Gstr3bAmounts;
    reversedRules: Gstr3bAmounts;
    reversedOthers: Gstr3bAmounts;
    net: Gstr3bAmounts;
    /** 4(D)(1): not tracked yet, always zero. */
    reclaimed: Gstr3bAmounts;
    /** 4(D)(2): credit GSTR-2B says is not available. */
    ineligible: Gstr3bAmounts;
  };
  inwardExempt: { interState: string; intraState: string };
  reverseChargeCash: Gstr3bAmounts;
  /** Where table 4's credit came from: the month's GSTR-2B (slice 9.2), or the books. */
  itcSource: 'GSTR2B' | 'BOOKS';
  gstr2b: { id: string; period: string; generatedOn: string | null; uploadedAt: string } | null;
  itcReversedBreakdown: Record<'creditNotes' | 'notInBooks' | 'aboveBooks' | 'amendmentsDown', Gstr3bTax> | null;
  itcHeldBack: (Gstr3bTax & { bills: number }) | null;
  itcNotes: string[];
};
export type Gstr3bTax = { igst: string; cgst: string; sgst: string; cess: string };

/** GSTR-3B for the period: supplies, inter-state B2C by state, input tax credit, exempt purchases. */
export function useGstr3b(filters: GstReportFilters) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gst-reports', tenant, 'gstr3b', filters],
    queryFn: async () => unwrap<Gstr3b>(await api.get('/accounting/gst-reports/gstr3b', { params: params(filters) })),
  });
}

/** Downloads one GSTIN's GSTR-1 or GSTR-3B for a month (YYYY-MM) in the GST portal's JSON. */
export async function downloadReturnJson(gstReturn: 'gstr1' | 'gstr3b', input: { month: string; registrationId?: string; shopId?: string }) {
  const res = await api.get(`/accounting/gst-reports/${gstReturn}/json`, { params: params(input), responseType: 'blob' });
  const disposition = String(res.headers?.['content-disposition'] ?? '');
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `${gstReturn.toUpperCase()}_${input.month}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Downloads a register or the HSN summary as CSV. */
export async function downloadGstReportCsv(report: GstRegisterKind | 'hsn', filters: object) {
  const res = await api.get(`/accounting/gst-reports/${report === 'hsn' ? 'hsn-summary' : path(report)}/csv`, { params: params(filters), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${report === 'hsn' ? 'hsn-summary' : path(report)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
