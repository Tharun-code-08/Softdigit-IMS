import { api, unwrap } from './api';
import type { Reasoned } from './coupons-api';
import type { BillingCycle, PaidPlan } from './lifecycle-api';
import type { SubscriptionPlan } from './platform-api';

/** A tenant's Enterprise record (own limits, label and agreed price on top of Growth) and bank-transfer payments. */

export type PlanOverride = {
  companyId: string;
  label: string | null;
  maxUsers: number | null;
  maxShops: number | null;
  maxSkus: number | null;
  maxIntegrations: number | null;
  /** The agreed yearly price before GST, in paise. */
  agreedYearlyPaise: number | null;
  notes: string | null;
  updatedByEmail: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A cap of null means no cap. */
export type PlanLimits = { maxUsers: number | null; maxWarehouses: number | null; maxSkus: number | null; maxIntegrations: number | null };
export type PlanUsage = { users: number; warehouses: number; skus: number; integrations: number };

export type PlanOverrideSummary = {
  plan: SubscriptionPlan;
  override: PlanOverride | null;
  /** True only when a record exists and the workspace is on Growth. */
  effective: boolean;
  limits: PlanLimits;
  usage: PlanUsage;
};

export type PlanOverrideInput = {
  label?: string;
  maxUsers?: number;
  maxShops?: number;
  maxSkus?: number;
  maxIntegrations?: number;
  agreedYearlyPaise?: number;
  notes?: string;
};

export type OfflinePaymentInput = {
  plan: PaidPlan;
  billingCycle: BillingCycle;
  netPaise: number;
  gstPercent?: number;
  reference: string;
  receivedOn: string;
  billingDetails?: { legalName?: string; gstin?: string; stateCode?: string; address?: string };
};

const base = (companyId: string) => `/platform/tenants/${encodeURIComponent(companyId)}`;

export const enterpriseApi = {
  get: async (companyId: string) => unwrap<PlanOverrideSummary>((await api.get(`${base(companyId)}/plan-override`)).data),
  set: async (companyId: string, body: PlanOverrideInput & Reasoned) =>
    unwrap<PlanOverrideSummary & { changed: boolean }>((await api.put(`${base(companyId)}/plan-override`, body)).data),
  remove: async (companyId: string, body: Reasoned) =>
    unwrap<PlanOverrideSummary & { changed: boolean }>((await api.delete(`${base(companyId)}/plan-override`, { data: body })).data),
  recordBankTransfer: async (companyId: string, body: OfflinePaymentInput & Reasoned) =>
    unwrap<{ paymentId: string; replayed: boolean }>((await api.post(`${base(companyId)}/billing/offline-payment`, body)).data),
};

/** What customers see: Trial, Starter (internal PRO) and Growth (internal PLUS). */
export function planName(plan: string): string {
  switch (plan) {
    case 'PRO':
      return 'Starter';
    case 'PLUS':
      return 'Growth';
    case 'TRIAL':
      return 'Trial';
    default:
      return plan;
  }
}

/**
 * How the Control Center names a plan: the display name first and the internal id in brackets, so an admin who sees
 * tenants on both pricing versions never has to guess which id a name means ("Starter (Pro)", "Growth (Plus)").
 * Payloads keep the ids; only what an admin reads goes through here. Accepts either case ("pro" from coupons).
 */
export function planLabel(plan: string | null | undefined): string {
  switch ((plan ?? '').toUpperCase()) {
    case 'PRO':
      return 'Starter (Pro)';
    case 'PLUS':
      return 'Growth (Plus)';
    case 'TRIAL':
      return 'Trial';
    default:
      return plan ?? '–';
  }
}

/**
 * Rupees typed by an admin ("1,25,000" or "999.50") as whole paise, or null when it is not an amount with at most two
 * decimals. Done on the digits, not with floating point, so 1.15 is 115 paise.
 */
export function rupeesToPaise(text: string): number | null {
  const clean = text.replace(/[,\s]/g, '');
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Paise as the plain number an admin would type into a rupees box: 12550 becomes "125.5". */
export function paiseToRupeesText(paise: number): string {
  return String(paise / 100);
}

/** GST on an amount before GST, in paise, rounded to the nearest paisa. */
export function gstOn(netPaise: number, percent: number): number {
  return Math.round((netPaise * percent) / 100);
}
