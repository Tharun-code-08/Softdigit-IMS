import { api, unwrap } from './api';
import type { BillingInvoice, BillingPayment, TenantBillingFull } from './money-api';
import type { SubscriptionPlan } from './platform-api';

/** Control Center release 4: tenant lifecycle actions, admins-only notes, billing reads and revenue. */

export type LifecycleAction = 'suspend' | 'reactivate' | 'plan' | 'trial_extend';
export type PaidPlan = 'PRO' | 'PLUS';
export type BillingCycle = 'MONTHLY' | 'YEARLY';

export type LifecycleSnapshot = {
  subscriptionPlan: SubscriptionPlan;
  billingCycle: BillingCycle | null;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  subscriptionEndsAt: string | null;
  complimentary: boolean;
  suspendedAt: string | null;
};

export type LifecycleParams = { plan?: PaidPlan; billingCycle?: BillingCycle; complimentaryUntil?: string; days?: number };

export type LifecyclePreview = {
  company: { id: string; companyCode: string; companyName: string; paidActivatedAt: string | null; suspendedReason: string | null } & LifecycleSnapshot;
  action: LifecycleAction;
  change: { before: Partial<LifecycleSnapshot>; after: Partial<LifecycleSnapshot> } | null;
  /** Why the action cannot run as asked (the same rule the action applies). */
  blocked: { code: string; message: string } | null;
  impact: { members: number; activeSessions: number; plants: number; products: number; exceeded: { limit: string; current: number; max: number }[] };
};

export type LifecycleResult = { action: LifecycleAction; company: { id: string; companyCode: string } & Partial<LifecycleSnapshot>; replayed: boolean; sessionsEnded?: number };

export type CompanyNote = { id: string; companyId: string; authorId: string; authorName: string | null; body: string; createdAt: string };

export type LifecycleHistory = {
  company: { id: string; companyCode: string; companyName: string; suspendedReason: string | null } & LifecycleSnapshot;
  actions: { id: string; createdAt: string; platformAction: string; reason: string | null; outcome: string | null; oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null; adminName: string | null }[];
  notes: CompanyNote[];
  milestones: { at: string; label: string }[];
};

/**
 * One tenant's billing. Release 13 adds refunds, how each payment was made, its status history, credit notes and the
 * paid period; those fields are optional so an older API still renders.
 */
export type TenantBilling = {
  subscription?: TenantBillingFull['subscription'];
  creditNotesEnabled?: boolean;
  invoices: (Pick<BillingInvoice, 'id' | 'invoiceNumber' | 'plan' | 'billingCycle' | 'totalPaise' | 'currency' | 'issuedAt'> & Partial<BillingInvoice>)[];
  payments: (Pick<BillingPayment, 'id' | 'plan' | 'billingCycle' | 'amountPaise' | 'currency' | 'status' | 'failureReason' | 'renewalAttempt' | 'razorpayPaymentId' | 'invoiceId' | 'createdAt' | 'consumedAt'> &
    Partial<BillingPayment>)[];
};

export type RevenueMonth = {
  month: string;
  /** Cash collected: revenue before GST plus the GST. */
  collectedPaise: number;
  gstPaise: number;
  /** Price before GST of the payments collected. */
  revenuePaise: number;
  /** Credit notes issued in the month, before GST. */
  creditNotePaise: number;
  /** revenuePaise less the credit notes. */
  subscriptionRevenuePaise: number;
  byPlan: Record<string, number>;
  paidCount: number;
  failedCount: number;
  /** Payments with money refunded in the month (by refund date). */
  refundedCount: number;
  /** Refunded in the month, including GST; an older API omits it. */
  refundedPaise?: number;
};
/** Read from what customers actually paid, before GST. */
export type RevenueFromPayments = { mrrInr: number; arrInr: number; notYetEarnedPaise: number; notCountedShops?: number };
export type Revenue = {
  generatedAt: string;
  months: RevenueMonth[];
  /** Money actually paid, before GST, spread over the paid period, minus refunds. */
  mrrInr: number;
  arrInr: number;
  /** List price beside it; an older API omits these. */
  listPriceMrrInr?: number;
  listPriceArrInr?: number;
  paidSubscribers: number;
  /** Paid shops whose payments pre-date recorded periods, so they are not in MRR. */
  notCountedShops?: number;
  complimentary: number;
  fromPayments: RevenueFromPayments;
};

const base = (companyId: string) => `/platform/tenants/${encodeURIComponent(companyId)}`;
const post = async <T>(url: string, body: unknown) => unwrap<T>((await api.post(url, body)).data);
const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);

export const lifecycleApi = {
  preview: (companyId: string, action: LifecycleAction, params: LifecycleParams = {}) => post<LifecyclePreview>(`${base(companyId)}/lifecycle/preview`, { action, ...params }),
  suspend: (companyId: string, body: { reason: string; requestId: string; confirmCode: string }) => post<LifecycleResult>(`${base(companyId)}/suspend`, body),
  reactivate: (companyId: string, body: { reason: string; requestId: string }) => post<LifecycleResult>(`${base(companyId)}/reactivate`, body),
  changePlan: (companyId: string, body: { reason: string; requestId: string; plan: PaidPlan; billingCycle: BillingCycle; complimentaryUntil?: string }) =>
    post<LifecycleResult>(`${base(companyId)}/plan`, body),
  extendTrial: (companyId: string, body: { reason: string; requestId: string; days: number }) => post<LifecycleResult>(`${base(companyId)}/trial/extend`, body),
  history: (companyId: string) => get<LifecycleHistory>(`${base(companyId)}/lifecycle`),
  addNote: (companyId: string, body: string) => post<CompanyNote>(`${base(companyId)}/notes`, { body }),
  billing: (companyId: string) => get<TenantBilling>(`${base(companyId)}/billing`),
  /** The invoice PDF. Each download is recorded on the platform audit trail. */
  async invoicePdf(companyId: string, invoiceId: string): Promise<{ blob: Blob; filename: string }> {
    const res = await api.get(`${base(companyId)}/billing/invoices/${encodeURIComponent(invoiceId)}/pdf`, { responseType: 'blob' });
    const disposition = (res.headers as Record<string, string | undefined>)['content-disposition'] ?? '';
    return { blob: res.data as Blob, filename: /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'invoice.pdf' };
  },
  revenue: (months = 12) => get<Revenue>('/platform/revenue', { months }),
  backfillInvoices: (reason: string) => post<{ companies: number; invoices: number }>('/platform/subscriptions/backfill-invoices', { reason }),
};

/** Paise as rupees: "INR 3,999". */
export const paise = (value: number) => `INR ${(value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** A date for people: "5 Dec 2026", or a dash. */
export const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

/** The last second of a yyyy-mm-dd day in India, so the day picked is the day shown. */
export const endOfDayIst = (dayText: string) => new Date(`${dayText}T23:59:59+05:30`).toISOString();
/** The yyyy-mm-dd day an instant falls on in India. */
export const istDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Saves a downloaded file in the browser. */
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
