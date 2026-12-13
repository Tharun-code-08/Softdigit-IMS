import { vi } from 'vitest';
import type { SubscriptionSnapshot } from '@/lib/plans';

/** Test helpers for the 2027 plans: a workspace, the server's quote, and an API double that answers the billing screens. */

const DAY = 86_400_000;

export function subscription(overrides: Omit<Partial<SubscriptionSnapshot>, 'pricing'> & { pricing?: Partial<NonNullable<SubscriptionSnapshot['pricing']>> } = {}): SubscriptionSnapshot {
  const { pricing, ...rest } = overrides;
  const plan = rest.plan ?? 'PRO';
  return {
    plan,
    billingCycle: plan === 'TRIAL' ? null : 'YEARLY',
    status: 'ACTIVE',
    trialStartsAt: null,
    trialEndsAt: null,
    subscriptionEndsAt: plan === 'TRIAL' ? null : new Date(Date.now() + 180 * DAY).toISOString(),
    daysLeftInTrial: plan === 'TRIAL' ? 9 : null,
    isTrialExpired: false,
    lifecycleStage: null,
    trialProgressPct: null,
    limits: plan === 'PLUS'
      ? { maxUsers: 6, maxWarehouses: 10, maxSkus: 50_000, maxIntegrations: 3 }
      : plan === 'PRO'
        ? { maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000, maxIntegrations: 1 }
        : { maxUsers: 2, maxWarehouses: 1, maxSkus: 500, maxIntegrations: 1 },
    features: { reports: true, purchaseOrders: true, integrations: true, api: false, vendorPortal: true, auditRbac: false, backups: true },
    ...rest,
    pricing: { version: '2027', planName: plan === 'PRO' ? 'Starter' : plan === 'PLUS' ? 'Growth' : 'Trial', renewalDiscountPercent: null, trialDays: 15, ...pricing },
  };
}

type QuoteBody = { plan: 'pro' | 'plus'; billing: string; couponCode?: string; changeMode?: 'now' | 'at_renewal' };

/** What the server answers for a quote: list price, GST at 18%, and a credit of ₹15,000 for an upgrade that starts now. */
export function quoteFor(body: QuoteBody, options: { renewalDiscount?: boolean; credit?: number } = {}) {
  const listPaise = body.plan === 'pro' ? 3_000_000 : 6_000_000;
  const discountPaise = options.renewalDiscount ? listPaise / 2 : 0;
  const creditPaise = body.changeMode === 'now' ? (options.credit ?? 1_500_000) : 0;
  const netPaise = listPaise - discountPaise - creditPaise;
  const taxPaise = Math.round((netPaise * 18) / 200) * 2;
  return {
    plan: body.plan === 'pro' ? 'PRO' : 'PLUS',
    billingCycle: 'YEARLY',
    listPaise,
    discountPaise,
    creditPaise,
    netPaise,
    taxPaise,
    gstPercent: 18,
    totalPaise: netPaise + taxPaise,
    bonusMonths: 0,
    changeMode: body.changeMode ?? 'now',
    pricingVersion: 'rules-2027-v1',
    promotion: options.renewalDiscount ? 'renewal_discount' : null,
    couponCode: body.couponCode ?? null,
  };
}

export const apiError = (message: string, status = 400) => ({ response: { status, data: { success: false, error: { message } } } });

/**
 * Routes api.get and api.post to answers for the billing screens. `quote` decides the answer to POST /billing/quote;
 * return a value to answer, or throw (use apiError) to refuse.
 */
export function routeBillingApi(
  api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> },
  options: { quote?: (body: QuoteBody) => unknown; current?: () => SubscriptionSnapshot; email?: string | null; users?: number; shops?: number; integrations?: number } = {},
) {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));
  api.get.mockImplementation(async (url: string) => {
    if (url === '/billing/subscription') return { data: { data: (options.current ?? subscription)() } };
    if (url === '/billing/contact') return { data: { data: { email: options.email ?? null } } };
    if (url === '/users') return { data: { data: rows(options.users ?? 2) } };
    if (url === '/shops') return { data: { data: rows(options.shops ?? 1) } };
    if (url === '/integrations/connections') return { data: { data: rows(options.integrations ?? 1) } };
    if (url === '/billing/invoices') return { data: { data: [] } };
    return { data: { data: null } };
  });
  api.post.mockImplementation(async (url: string, body: QuoteBody) => {
    if (url === '/billing/quote' || url === '/welcome/quote') {
      const answer = options.quote ? options.quote(body) : quoteFor(body);
      return { data: { data: answer } };
    }
    return { data: { data: { ok: true } } };
  });
}
