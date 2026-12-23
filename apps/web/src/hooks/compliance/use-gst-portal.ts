import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from '../accounting/use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type EinvoiceStatus = 'PENDING' | 'GENERATED' | 'FAILED' | 'CANCELLED';
export type EinvoiceDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE';

/** The portal's reasons for cancelling an IRN. */
export const IRN_CANCEL_REASONS = [
  { value: 'DATA_ENTRY_MISTAKE', label: 'Data entry mistake' },
  { value: 'DUPLICATE', label: 'Duplicate' },
  { value: 'ORDER_CANCELLED', label: 'Order cancelled' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type IrnCancelReason = (typeof IRN_CANCEL_REASONS)[number]['value'];

export type GspProvider = { name: string; label: string; testOnly: boolean };

/** A GSTIN's GST portal set-up: provider credentials (never the password), seller details, and its e-invoices by status. */
export type PortalRegistration = {
  id: string;
  gstin: string;
  legalName: string | null;
  tradeName: string | null;
  registrationType: string;
  address: string | null;
  location: string | null;
  pincode: string | null;
  isActive: boolean;
  isDefault: boolean;
  gspProvider: string | null;
  gspUsername: string | null;
  gspVerifiedAt: string | null;
  einvoiceEnabled: boolean;
  /** Its e-way bills are generated through the provider. */
  ewaybillEnabled: boolean;
  providerTestOnly: boolean;
  /** What it lacks before e-invoicing can be switched on. */
  missing: string[];
  /** What it lacks before e-way bills can go through the provider. */
  ewaybillMissing: string[];
  einvoices: { pending: number; generated: number; failed: number; cancelled: number };
};
export type PortalOverview = { providers: GspProvider[]; registrations: PortalRegistration[] };

/** A document's e-invoice (IRN). */
export type Einvoice = {
  id: string;
  registrationId?: string;
  documentType?: EinvoiceDocumentType;
  documentId?: string;
  documentNumber?: string;
  status: EinvoiceStatus;
  provider: string | null;
  irn: string | null;
  ackNumber: string | null;
  ackDate: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  requests: number;
  requestedAt: string;
  generatedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelRemark: string | null;
  registration?: { gstin: string };
};

/** The portal cancels an IRN within 24 hours of its acknowledgement. */
export const canCancelIrn = (e: Pick<Einvoice, 'status' | 'ackDate'>, now = Date.now()) =>
  e.status === 'GENERATED' && Boolean(e.ackDate) && now - new Date(e.ackDate!).getTime() <= 24 * 60 * 60 * 1000;

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useGstPortal() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'gst-portal', tenant], queryFn: async () => unwrap<PortalOverview>(await api.get('/accounting/gst-portal')) });
}

export function useEinvoices(filter: { status?: EinvoiceStatus | '' } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'einvoices', tenant, filter.status ?? ''],
    queryFn: async () => unwrap<Einvoice[]>(await api.get('/accounting/einvoices', { params: { status: filter.status || undefined, take: 100 } })),
  });
}

/** Portal and e-invoice changes show on the accounting pages and on invoice and credit note lists. */
function usePortalMutation<I, O = unknown>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: fn, optimistic,
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: accountingKeys.all }), qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['credit-notes'] })]),
  });
}

export const useSaveGspCredentials = () =>
  usePortalMutation(async ({ registrationId, ...input }: { registrationId: string; provider: string; username: string; password: string }) =>
    unwrap<PortalRegistration>(await api.put(`/accounting/gst-portal/registrations/${registrationId}/credentials`, input)),
  );
export const useVerifyGspCredentials = () =>
  usePortalMutation(async (registrationId: string) => unwrap<PortalRegistration>(await api.post(`/accounting/gst-portal/registrations/${registrationId}/verify`, {})));
export const useRemoveGspCredentials = () =>
  usePortalMutation(async (registrationId: string) => unwrap<PortalRegistration>(await api.delete(`/accounting/gst-portal/registrations/${registrationId}/credentials`)));
export const useSetEinvoicing = () =>
  usePortalMutation(async ({ registrationId, enabled }: { registrationId: string; enabled: boolean }) =>
    unwrap<PortalRegistration>(await api.patch(`/accounting/gst-portal/registrations/${registrationId}/einvoicing`, { enabled })), ({ registrationId, enabled }) => patchIn([...accountingKeys.all, 'gst-portal'], registrationId, { einvoiceEnabled: enabled }),
  );
export const useSetEwaybills = () =>
  usePortalMutation(async ({ registrationId, enabled }: { registrationId: string; enabled: boolean }) =>
    unwrap<PortalRegistration>(await api.patch(`/accounting/gst-portal/registrations/${registrationId}/ewaybills`, { enabled })), ({ registrationId, enabled }) => patchIn([...accountingKeys.all, 'gst-portal'], registrationId, { ewaybillEnabled: enabled }),
  );
export const useGenerateEinvoice = () =>
  usePortalMutation(async (input: { documentType: EinvoiceDocumentType; documentId: string }) => unwrap<Einvoice>(await api.post('/accounting/einvoices/generate', input)));
export const useCancelEinvoice = () =>
  usePortalMutation(async ({ id, ...input }: { id: string; reason: IrnCancelReason; remark: string }) => unwrap<Einvoice>(await api.post(`/accounting/einvoices/${id}/cancel`, input)));

export type GstinStatus = 'ACTIVE' | 'CANCELLED' | 'SUSPENDED' | 'INACTIVE';
/** A taxpayer's details as the GST portal reported them, and whether this is the last check (within a week) or a new one. */
export type GstinLookupResult = {
  gstin: string;
  legalName: string;
  tradeName: string | null;
  status: GstinStatus;
  registrationType: string | null;
  constitution: string | null;
  address: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  registeredOn: string | null;
  cancelledOn: string | null;
  checkedAt: string;
  cached: boolean;
};

/** Checks a GSTIN on the GST portal (cached for a week unless refresh). */
export function useGstinLookup() {
  return useMutation({
    mutationFn: async (input: { gstin: string; refresh?: boolean }) => unwrap<GstinLookupResult>(await api.post('/accounting/gst-portal/gstin/lookup', input)),
  });
}

export type PartyGstinState = GstinStatus | 'REFUSED' | 'UNCHECKED' | 'INVALID';
export type PartyGstinFilter = 'problems' | 'unchecked' | 'all';
/** A customer's or supplier's GSTIN and its status from the last portal check. */
export type PartyGstinRow = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  partyCode: string;
  gstin: string;
  state: PartyGstinState;
  /** Last answered a week ago or more: the next check asks again. */
  stale: boolean;
  legalName: string | null;
  tradeName: string | null;
  cancelledOn: string | null;
  /** When the portal last answered (or refused). */
  checkedAt: string | null;
  /** The portal's refusal, for REFUSED. */
  error: string | null;
};
export type PartyGstinReport = {
  summary: Record<PartyGstinState, number> & { parties: number; gstins: number; due: number; stale: number };
  /** A GSTIN has verified portal credentials, so GSTINs can be checked. */
  canCheck: boolean;
  rows: PartyGstinRow[];
};
export type PartyGstinCheckResult = { due: number; checked: number; refused: number; failed: number; remaining: number; stopped: string | null; failures: { gstin: string; message: string }[] };

export function usePartyGstins(filter: PartyGstinFilter) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'party-gstins', tenant, filter],
    queryFn: async () => unwrap<PartyGstinReport>(await api.get('/accounting/gst-portal/party-gstins', { params: { filter } })),
    placeholderData: keepPreviousData,
  });
}

/** Checks the party GSTINs due (never checked, or over a week ago) on the portal, as the nightly run does. */
export const useCheckPartyGstins = () =>
  usePortalMutation(async () => unwrap<PartyGstinCheckResult>(await api.post('/accounting/gst-portal/party-gstins/check', {})));

export type GspUsage = {
  days: number;
  since: string;
  /** The company's time zone the days are counted in. */
  timeZone: string;
  totals: { calls: number; failed: number; successRate: number | null; avgMs: number | null };
  operations: { operation: string; calls: number; failed: number; successRate: number | null; avgMs: number | null }[];
  byDay: { day: string; calls: number; failed: number }[];
  byRegistration: { registrationId: string | null; gstin: string | null; calls: number }[];
  recentFailures: { id: string; operation: string; provider: string; gstin: string | null; errorCode: string | null; errorMessage: string | null; durationMs: number | null; at: string }[];
};

export function useGspUsage(days: number) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gsp-usage', tenant, days],
    queryFn: async () => unwrap<GspUsage>(await api.get('/accounting/gst-portal/usage', { params: { days } })),
  });
}
