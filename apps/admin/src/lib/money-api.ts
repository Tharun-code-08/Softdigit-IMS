import { api, unwrap } from './api';

/** Control Center release 13: refunds (recorded, never made here), credit notes, paid period, invoice register. */

export type StatusLine = { status: string; at: string; source: string; amountPaise?: number; reference?: string };

export type BillingInvoice = {
  id: string;
  invoiceNumber: string;
  plan: string;
  billingCycle: string | null;
  amountPaise: number;
  taxPaise: number;
  totalPaise: number;
  currency: string;
  /** INVOICE or CREDIT_NOTE */
  documentType: string;
  issuedAt: string;
  reason: string | null;
  relatedInvoiceId: string | null;
  relatedInvoiceNumber: string | null;
  /** For an invoice: the credit notes against it, with GST. */
  creditedPaise: number | null;
};

export type BillingPayment = {
  id: string;
  plan: string;
  billingCycle: string | null;
  amountPaise: number;
  taxPaise: number;
  netPaise: number | null;
  gstPercent: number;
  currency: string;
  status: string;
  failureReason: string | null;
  renewalAttempt: number | null;
  razorpayPaymentId: string | null;
  invoiceId: string | null;
  createdAt: string;
  consumedAt: string | null;
  /** razorpay or offline (bank transfer). */
  method: string;
  refundedPaise: number;
  refundedAt: string | null;
  statusHistory: StatusLine[];
  periodStartsAt: string | null;
  periodEndsAt: string | null;
  creditedPaise: number;
};

export type TenantBillingFull = {
  subscription: { id: string; subscriptionPlan: string; subscriptionStatus: string; billingCycle: string | null; subscriptionEndsAt: string | null; complimentary: boolean; pendingPlan: string | null };
  creditNotesEnabled: boolean;
  invoices: BillingInvoice[];
  payments: BillingPayment[];
};

export type Breakdown = { amountPaise: number; netPaise: number; taxPaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };

export type RefundPreview = {
  payment: { id: string; method: string; amountPaise: number; taxPaise: number; gstPercent: number; refundedPaise: number; creditedPaise: number; invoiceNumber: string | null };
  breakdown: Breakdown;
  refundablePaise: number;
  creditablePaise: number;
  creditNote: { enabled: boolean; possible: boolean; why: string | null };
  problems: string[];
};

export type PeriodPreview = {
  company: { id: string; companyCode: string; plan: string; status: string; subscriptionEndsAt: string | null; complimentary: boolean };
  change: { endsAt: string; endedNow: boolean; daysRemoved: number; statusAfter: string } | null;
  blocked: { code: string; message: string } | null;
  runningPayment: { id: string; amountPaise: number; refundedPaise: number; periodStartsAt: string | null; periodEndsAt: string | null } | null;
  unusedNetPaise: number | null;
  note: string;
};

export type RegisterItem = {
  id: string;
  companyId: string;
  companyName: string;
  companyCode: string;
  documentType: string;
  invoiceNumber: string;
  relatedInvoiceNumber: string | null;
  issuedAt: string;
  plan: string;
  billingCycle: string | null;
  buyerGstin: string | null;
  placeOfSupply: string | null;
  gstPercent: number;
  netPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  totalPaise: number;
  reason: string | null;
};
type Totals = { netPaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; taxPaise: number; totalPaise: number };
export type InvoiceRegister = {
  month: string;
  timeZone: string;
  items: RegisterItem[];
  truncated: boolean;
  totals: { invoices: Totals & { count: number }; creditNotes: Totals & { count: number }; net: Totals };
};

export type TermsChange = {
  id: string;
  companyId: string;
  change: 'set' | 'clear';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string;
  changedByEmail: string;
  noticeSentTo: number;
  createdAt: string;
};

const base = (companyId: string) => `/platform/tenants/${encodeURIComponent(companyId)}`;
const post = async <T>(url: string, body: unknown) => unwrap<T>((await api.post(url, body)).data);
const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);

export const moneyApi = {
  refundPreview: (companyId: string, paymentId: string, amountPaise: number) =>
    post<RefundPreview>(`${base(companyId)}/billing/payments/${encodeURIComponent(paymentId)}/refund-preview`, { amountPaise }),
  recordRefund: (companyId: string, paymentId: string, body: { amountPaise: number; reference: string; refundedOn: string; reason: string; requestId: string }) =>
    post<{ paymentId: string; refundedPaise: number; status: string; replayed: boolean }>(`${base(companyId)}/billing/payments/${encodeURIComponent(paymentId)}/refunds`, body),
  issueCreditNote: (companyId: string, paymentId: string, body: { amountPaise: number; reason: string; requestId: string }) =>
    post<{ creditNoteId: string; invoiceNumber: string; totalPaise: number; replayed: boolean }>(`${base(companyId)}/billing/payments/${encodeURIComponent(paymentId)}/credit-notes`, body),
  periodPreview: (companyId: string, endsAt: string) => post<PeriodPreview>(`${base(companyId)}/billing/period/preview`, { endsAt }),
  changePeriod: (companyId: string, body: { endsAt: string; expectedEndsAt: string; reason: string; requestId: string }) =>
    post<{ endedNow: boolean; daysRemoved: number; replayed: boolean }>(`${base(companyId)}/billing/period`, body),
  register: (month: string) => get<InvoiceRegister>('/platform/billing/invoice-register', { month }),
  async registerCsv(month: string): Promise<{ blob: Blob; filename: string }> {
    const res = await api.get('/platform/billing/invoice-register/export', { params: { month }, responseType: 'blob' });
    const disposition = (res.headers as Record<string, string | undefined>)['content-disposition'] ?? '';
    return { blob: res.data as Blob, filename: /filename="([^"]+)"/.exec(disposition)?.[1] ?? `invoice-register-${month}.csv` };
  },
  termsHistory: (companyId: string) => get<TermsChange[]>(`${base(companyId)}/plan-override/history`),
};

/** Rupees typed by a person ("1,770.50") as paise, or null when it is not an amount. */
export function rupeesToPaiseStrict(text: string): number | null {
  const clean = text.replace(/[,\s₹]/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
