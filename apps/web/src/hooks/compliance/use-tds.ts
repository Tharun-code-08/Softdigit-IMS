import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from '../accounting/use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

type Money = string | number;

/** A TDS section: its rates for individuals/HUFs, others and without a PAN, thresholds, and TDS Payable account. */
export type TdsSection = {
  id: string;
  code: string;
  name: string;
  rateIndividual: Money;
  rateOther: Money;
  rateNoPan: Money;
  singleThreshold: Money | null;
  annualThreshold: Money | null;
  onExcessOnly: boolean;
  accountId: string | null;
  account?: { id: string; code: string; name: string } | null;
  isActive: boolean;
};

/** A supplier's lower deduction certificate (section 197) and how much of its limit bills have used. */
export type TdsCertificate = {
  id: string;
  supplierId: string;
  sectionId: string;
  certificateNumber: string;
  rate: Money;
  limitAmount: Money;
  usedAmount: Money;
  validFrom: string;
  validTo: string;
  supplier?: { id: string; supplierName: string };
  section?: { id: string; code: string };
};

export type TdsOverview = { sections: TdsSection[]; certificates: TdsCertificate[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const tdsKey = (tenant: string) => [...accountingKeys.all, 'tds', tenant] as const;

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

/** The TDS sections and certificates; an empty set for a company without accounting (quiet). */
export function useTdsOverview(options: { quiet?: boolean } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: tdsKey(tenant),
    queryFn: async () => {
      try {
        return unwrap<TdsOverview>(await api.get('/accounting/tds'));
      } catch (error) {
        if (options.quiet) return { sections: [], certificates: [] } as TdsOverview;
        throw error;
      }
    },
    retry: options.quiet ? false : undefined,
  });
}

function useTdsMutation<I, O = unknown>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSeedTdsSections = () => useTdsMutation(async () => unwrap<{ created: number }>(await api.post('/accounting/tds/seed-defaults', {})));

export type TdsSectionInput = {
  code: string;
  name: string;
  rateIndividual: number;
  rateOther: number;
  rateNoPan: number;
  singleThreshold?: number | null;
  annualThreshold?: number | null;
  onExcessOnly?: boolean;
  accountId?: string | null;
  isActive?: boolean;
};

export const useCreateTdsSection = () => useTdsMutation(async (input: TdsSectionInput) => unwrap<TdsSection>(await api.post('/accounting/tds/sections', input)));
export const useUpdateTdsSection = () =>
  useTdsMutation(async ({ id, ...input }: Partial<TdsSectionInput> & { id: string }) => unwrap<TdsSection>(await api.patch(`/accounting/tds/sections/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));

export type TdsCertificateInput = { supplierId: string; sectionId: string; certificateNumber: string; rate: number; limitAmount: number; validFrom: string; validTo: string };

export const useCreateTdsCertificate = () =>
  useTdsMutation(async (input: TdsCertificateInput) => unwrap<TdsCertificate>(await api.post('/accounting/tds/certificates', input)));

/** The TDS an advance (or a bill) would deduct, worked out as posting would; null when no section applies. */
export type TdsPreview = { sectionId: string; sectionCode: string; base: string; advanceBase: string; rate: string; amount: string; certificateId: string | null; note: string };

export type TdsPreviewInput = { supplierId: string; sectionId?: string; base: number; date?: string; kind?: 'advance' | 'bill' };

export type TdsPanKind = 'INDIVIDUAL' | 'OTHER' | 'NO_PAN';

export type TdsReportRow = {
  date: string;
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  reference: string | null;
  supplierId: string;
  supplierName: string;
  pan: string | null;
  panKind: TdsPanKind;
  sectionId: string;
  sectionCode: string;
  amount: string;
  taxedOnAdvance: string;
  taxable: string;
  rate: string;
  tds: string;
  certificateNumber: string | null;
};

export type TdsReport = {
  period: { from: string; to: string };
  rows: TdsReportRow[];
  sections: {
    sectionId: string;
    sectionCode: string;
    sectionName: string;
    documents: number;
    taxable: string;
    tds: string;
    suppliers: { supplierId: string; supplierName: string; pan: string | null; panKind: TdsPanKind; documents: number; taxable: string; tds: string }[];
  }[];
  totals: { documents: number; taxable: string; tds: string };
  payable: { accounts: { id: string; code: string; name: string }[]; opening: string; credited: string; debited: string; closing: string };
};

export type TdsReportFilters = { from?: string; to?: string; sectionId?: string; supplierId?: string };

/** Only the filters that are set, so the server applies its defaults (the fiscal year to date) to the rest. */
const reportParams = (filters: TdsReportFilters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => Boolean(v)));

/** The TDS computation report: bills and advances under each section in a period, and TDS Payable. */
export function useTdsReport(filters: TdsReportFilters) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...tdsKey(tenant), 'report', filters],
    queryFn: async () => unwrap<TdsReport>(await api.get('/accounting/tds/report', { params: reportParams(filters) })),
  });
}

/** Downloads the report's rows as CSV. */
export async function downloadTdsReportCsv(filters: TdsReportFilters) {
  const res = await api.get('/accounting/tds/report/csv', { params: reportParams(filters), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tds-${filters.from || 'fy-start'}-to-${filters.to || 'today'}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Asks the server what TDS a payment's advance would deduct; off until there is a supplier and something to tax. */
export function useTdsPreview(input: TdsPreviewInput | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...tdsKey(tenant), 'preview', input],
    queryFn: async () => unwrap<TdsPreview | null>(await api.post('/accounting/tds/preview', input)),
    enabled: Boolean(input?.supplierId && input.base > 0),
    staleTime: 10_000,
  });
}
