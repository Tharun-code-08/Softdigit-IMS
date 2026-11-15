import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';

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

const unwrap = <T,>(res: { data?: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;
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

function useTdsMutation<I, O = unknown>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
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
  useTdsMutation(async ({ id, ...input }: Partial<TdsSectionInput> & { id: string }) => unwrap<TdsSection>(await api.patch(`/accounting/tds/sections/${id}`, input)));

export type TdsCertificateInput = { supplierId: string; sectionId: string; certificateNumber: string; rate: number; limitAmount: number; validFrom: string; validTo: string };

export const useCreateTdsCertificate = () =>
  useTdsMutation(async (input: TdsCertificateInput) => unwrap<TdsCertificate>(await api.post('/accounting/tds/certificates', input)));

/** The TDS an advance (or a bill) would deduct, worked out as posting would; null when no section applies. */
export type TdsPreview = { sectionId: string; sectionCode: string; base: string; advanceBase: string; rate: string; amount: string; certificateId: string | null; note: string };

export type TdsPreviewInput = { supplierId: string; sectionId?: string; base: number; date?: string; kind?: 'advance' | 'bill' };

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
