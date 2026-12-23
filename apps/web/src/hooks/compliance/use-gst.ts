import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from '../accounting/use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type TaxKind = 'SALES' | 'PURCHASE';
export type GstComponent = 'CGST' | 'SGST' | 'IGST' | 'CESS';
export const ALLOWED_GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

export type GstRegistration = {
  id: string;
  gstin: string;
  stateCode: string;
  legalName: string | null;
  tradeName: string | null;
  registrationType: string;
  isDefault: boolean;
  isActive: boolean;
  shops: { id: string; name: string }[];
};
export type GstOverview = {
  /** False while the company has no books: then there are no tax templates or rules, which point at ledger accounts. Absent from older APIs. */
  booksSetUp?: boolean;
  registrations: GstRegistration[];
  shops: { id: string; shopName: string; taxId: string | null; gstRegistrationId: string | null }[];
  itemTaxTemplates: { id: string; name: string; gstRate: string; cessRate: string; cessPerUnit: string; isActive: boolean; hsnCodes: number }[];
  hsnCodes: { id: string; code: string; description: string | null; isService: boolean; itemTaxTemplateId: string | null; itemTaxTemplateName: string | null }[];
  categories: { id: string; name: string; description: string | null }[];
  templates: { id: string; name: string; kind: TaxKind; categoryName: string | null; isActive: boolean; components: { component: GstComponent; accountId: string; accountName: string }[] }[];
  rules: {
    id: string;
    kind: TaxKind;
    priority: number;
    supply: string;
    partyRegistered: string;
    partyStateCode: string | null;
    registrationGstin: string | null;
    templateName: string;
    categoryName: string | null;
    isActive: boolean;
  }[];
};
export type TaxPreviewLine = { hsnCode?: string; description?: string; quantity: number; unitPrice: number; gstRate?: number };
export type TaxPreview = {
  supply: 'INTRA_STATE' | 'INTER_STATE';
  registration: { gstin: string; stateCode: string } | null;
  ownStateCode: string | null;
  partyStateCode: string | null;
  template: { name: string; components: { component: GstComponent; accountName: string }[] } | null;
  missingComponents: GstComponent[];
  lines: { hsnCode: string | null; rateSource: string; rateName: string | null; gstRate: string; taxable: string; cgst: string; sgst: string; igst: string; cess: string; lineValue: string }[];
  totals: { taxable: string; cgst: string; sgst: string; igst: string; cess: string; tax: string; total: string };
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const gstKey = (tenant: string) => [...accountingKeys.all, 'gst', tenant] as const;

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useGstOverview() {
  const tenant = useTenant();
  return useQuery({ queryKey: gstKey(tenant), queryFn: async () => unwrap<GstOverview>(await api.get('/accounting/tax')) });
}

function useGstMutation<I, O = unknown>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

/** What "Add missing defaults" added. `booksSetUp` false: templates and rules were left for the books set-up. */
export type GstSeedResult = Partial<Record<'registrations' | 'shopsLinked' | 'rates' | 'categories' | 'templates' | 'rules', number>> & { booksSetUp?: boolean };
export const useSeedGstDefaults = () => useGstMutation(async () => unwrap<GstSeedResult>(await api.post('/accounting/tax/seed-defaults', {})));
export const useCreateRegistration = () =>
  useGstMutation(async (input: { gstin: string; legalName?: string; registrationType?: string }) => unwrap<GstRegistration>(await api.post('/accounting/tax/registrations', input)));
export const useUpdateRegistration = () =>
  useGstMutation(
    async ({ id, ...input }: { id: string; isDefault?: boolean; isActive?: boolean; legalName?: string; address?: string; location?: string; pincode?: string }) =>
      unwrap(await api.patch(`/accounting/tax/registrations/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, { ...input, isDefault: undefined }),
  );
export const useSetShopRegistration = () =>
  useGstMutation(async ({ shopId, gstRegistrationId }: { shopId: string; gstRegistrationId: string | null }) => unwrap(await api.patch(`/accounting/tax/shops/${shopId}/registration`, { gstRegistrationId })), ({ shopId, gstRegistrationId }) => patchIn([...accountingKeys.all, 'gst'], shopId, { gstRegistrationId }));
export const useCreateItemTaxTemplate = () =>
  useGstMutation(async (input: { name: string; gstRate: number; cessRate?: number; cessPerUnit?: number }) => unwrap(await api.post('/accounting/tax/item-tax-templates', input)));
export const useCreateHsn = () =>
  useGstMutation(async (input: { code: string; description?: string; itemTaxTemplateId?: string | null }) => unwrap(await api.post('/accounting/tax/hsn-codes', input)));
export const useUpdateHsn = () =>
  useGstMutation(async ({ id, ...input }: { id: string; itemTaxTemplateId?: string | null; description?: string }) => unwrap(await api.patch(`/accounting/tax/hsn-codes/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));
export const useDeleteHsn = () => useGstMutation(async (id: string) => unwrap(await api.delete(`/accounting/tax/hsn-codes/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useImportHsn = () =>
  useGstMutation(async () => unwrap<{ created: number; skipped: number; conflicts: { code: string; rates: string[] }[]; unknownRates: { code: string; rate: string }[] }>(await api.post('/accounting/tax/hsn-codes/import-from-products', {})));
export const useCreateRule = () =>
  useGstMutation(
    async (input: { kind: TaxKind; priority: number; supply: string; partyRegistered: string; partyStateCode?: string | null; gstRegistrationId?: string | null; taxTemplateId: string }) =>
      unwrap(await api.post('/accounting/tax/rules', input)),
  );
export const useDeleteRule = () => useGstMutation(async (id: string) => unwrap(await api.delete(`/accounting/tax/rules/${id}`)), (id) => removeIn(accountingKeys.all, id));

export function useTaxPreview() {
  return useMutation({
    mutationFn: async (input: { kind: TaxKind; shopId: string; partyGstin?: string; partyStateCode?: string; lines: TaxPreviewLine[] }) => unwrap<TaxPreview>(await api.post('/accounting/tax/preview', input)),
  });
}

/** A letter of undertaking (slice 9.3): exports and SEZ supplies under it carry no IGST. */
export type GstLut = { id: string; gstin: string; financialYear: string; referenceNumber: string; validFrom: string; validTo: string; invoices: number };

export function useGstLuts() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...gstKey(tenant), 'luts'], queryFn: async () => unwrap<GstLut[]>(await api.get('/accounting/tax/luts')) });
}
export const useCreateGstLut = () =>
  useGstMutation(async (input: { gstin: string; financialYear: string; referenceNumber: string; validFrom?: string; validTo?: string }) => unwrap<GstLut>(await api.post('/accounting/tax/luts', input)));
export const useDeleteGstLut = () => useGstMutation(async (id: string) => unwrap<{ id: string }>(await api.delete(`/accounting/tax/luts/${id}`)), (id) => removeIn(accountingKeys.all, id));
