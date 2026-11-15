import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';

export type GstDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE' | 'BILL' | 'RETURN';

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

const unwrap = <T,>(res: { data?: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;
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
