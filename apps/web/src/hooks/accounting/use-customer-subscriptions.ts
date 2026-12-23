import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { formatAmount } from './use-journal-entries';
import type { RecurringFrequency } from './use-recurring-journals';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** Customer subscriptions (accounting roadmap 7.2): plans customers pay for every period, each period on one invoice. */
export type CustomerSubscriptionStatus = 'ACTIVE' | 'PAUSED' | 'CANCELLED' | 'ENDED';
export type SubscriptionPeriodStatus = 'INVOICED' | 'FAILED';

/** "1,000.00 a month" */
export const PERIOD_WORD: Record<RecurringFrequency, string> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', QUARTERLY: 'quarter', HALF_YEARLY: 'six months', YEARLY: 'year' };
export const per = (frequency: RecurringFrequency) => (frequency === 'HALF_YEARLY' ? 'every six months' : `a ${PERIOD_WORD[frequency]}`);
export const SUBSCRIPTION_STATUS_LABEL: Record<CustomerSubscriptionStatus, string> = { ACTIVE: 'Running', PAUSED: 'Paused', CANCELLED: 'Cancelled', ENDED: 'Ended' };

export type BillingPlan = {
  id: string;
  name: string;
  description: string | null;
  /** Per unit, per period, before GST. */
  price: string;
  frequency: RecurringFrequency;
  gstRate: string | null;
  hsnCode: string | null;
  isActive: boolean;
  /** On a subscription: its period is fixed and it cannot be deleted. */
  inUse: boolean;
};
export type BillingPlanInput = { name: string; description?: string; price: number; frequency: RecurringFrequency; gstRate: number | null; hsnCode?: string; isActive: boolean };

export type SubscriptionItem = {
  lineNo: number;
  planId: string;
  planName: string;
  description: string | null;
  quantity: string;
  /** This customer's own price, when it has one. */
  unitPrice: string | null;
  /** The price each unit is invoiced at now. */
  price: string;
  amount: string;
};

export type SubscriptionPeriod = {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: SubscriptionPeriodStatus;
  invoice: { id: string; invoiceNumber: string; status: string } | null;
  amount: string | null;
  note: string | null;
  /** It failed, or its invoice was voided. */
  canBillAgain: boolean;
  at: string;
};

export type CustomerSubscription = {
  id: string;
  subscriptionNumber: string;
  customer: { id: string; code: string; name: string };
  shop: { id: string; name: string };
  frequency: RecurringFrequency;
  startDate: string;
  endDate: string | null;
  billInAdvance: boolean;
  spreadRevenue: boolean;
  paymentTermsTemplateId: string | null;
  status: CustomerSubscriptionStatus;
  /** The period invoiced next, and the day its invoice is made. */
  nextPeriod: { start: string; end: string; invoiceOn: string } | null;
  remarks: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** For one period, before GST, at the prices as they are now. */
  amount: string;
  items: SubscriptionItem[];
  lastPeriod?: SubscriptionPeriod | null;
};
export type CustomerSubscriptionDetail = CustomerSubscription & { periods: SubscriptionPeriod[] };

export type CustomerSubscriptionInput = {
  customerId: string;
  startDate: string;
  endDate: string | null;
  billInAdvance: boolean;
  spreadRevenue: boolean;
  paymentTermsTemplateId: string | null;
  remarks?: string;
  items: { planId: string; description?: string; quantity: number; unitPrice: number | null }[];
};

export type BillingRunSummary = { invoiced: number; total: string; failed: { subscriptionNumber: string; customer: string; period: string; reason: string }[]; more: number };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const PLANS = '/accounting/billing-plans';
const BASE = '/accounting/subscriptions';

export function useBillingPlans() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'billing-plans', tenant], queryFn: async () => unwrap<BillingPlan[]>(await api.get(PLANS)) });
}

export function useCustomerSubscriptions() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'customer-subscriptions', tenant], queryFn: async () => unwrap<CustomerSubscription[]>(await api.get(BASE)) });
}

export function useCustomerSubscription(id: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'customer-subscription', tenant, id ?? ''],
    queryFn: async () => unwrap<CustomerSubscriptionDetail>(await api.get(`${BASE}/${id}`)),
    enabled: Boolean(id),
  });
}

function useSubscriptionMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveBillingPlan = () =>
  useSubscriptionMutation(async ({ id, input }: { id?: string; input: BillingPlanInput }) => unwrap<BillingPlan>(id ? await api.patch(`${PLANS}/${id}`, input) : await api.post(PLANS, input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useDeleteBillingPlan = () => useSubscriptionMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`${PLANS}/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useSaveCustomerSubscription = () =>
  useSubscriptionMutation(async ({ id, input }: { id?: string; input: CustomerSubscriptionInput }) => unwrap<CustomerSubscription>(id ? await api.patch(`${BASE}/${id}`, input) : await api.post(BASE, input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useSubscriptionAction = () =>
  useSubscriptionMutation(async ({ id, action, reason }: { id: string; action: 'pause' | 'resume' | 'cancel'; reason?: string }) =>
    unwrap<CustomerSubscription>(await api.post(`${BASE}/${id}/${action}`, action === 'cancel' && reason ? { reason } : {})), ({ id, action, reason }) =>
      patchIn(accountingKeys.all, id, { status: ({ pause: 'PAUSED', resume: 'ACTIVE', cancel: 'CANCELLED' } as const)[action], ...(action === 'cancel' && reason ? { cancelReason: reason } : {}) }),
  );
export const useDeleteCustomerSubscription = () => useSubscriptionMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`${BASE}/${id}`)), (id) => removeIn(accountingKeys.all, id));
/** Invoices every period now due, as the nightly job does. */
export const useBillSubscriptions = () => useSubscriptionMutation(async () => unwrap<BillingRunSummary>(await api.post(`${BASE}/run`, {})));
export const useBillPeriodAgain = () => useSubscriptionMutation(async (periodId: string) => unwrap<BillingRunSummary>(await api.post(`${BASE}/periods/${periodId}/retry`, {})));

/** "3 invoices made for 7,680.00 · 1 failed (CSUB-00002, 1 Dec 2026: …) · more are due: run it again" for a run's toast. */
export function describeBilling(summary: BillingRunSummary): string {
  const first = summary.failed[0];
  const parts = [
    summary.invoiced ? `${summary.invoiced} ${summary.invoiced === 1 ? 'invoice' : 'invoices'} made for ${formatAmount(summary.total)}` : '',
    first ? `${summary.failed.length} failed (${first.subscriptionNumber}, ${first.period}: ${first.reason})` : '',
    summary.more ? 'more are due: run it again' : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing is due yet';
}
