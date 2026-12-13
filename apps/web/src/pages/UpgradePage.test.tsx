import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { UpgradePage } from './UpgradePage';
import { BillingCheckoutPage } from '@/pages/checkout/BillingCheckoutPage';
import { api } from '@/api/client';
import { resetPublicPlans } from '@/hooks/use-plan-catalogue';
import { routeBillingApi, subscription } from '@/test/plans-2027';
import { useAuthStore } from '@/store/authStore';
import { usePricingStore } from '@/store/pricingStore';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/hooks/use-razorpay-checkout', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/use-razorpay-checkout')>()), useRazorpayCheckout: () => ({ checkout, loading: false }) }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

/** Answers GET /billing/subscription with `sub`, plus the rest of the billing screens. */
function serve(sub: unknown, invoices: unknown[] = []) {
  routeBillingApi({ get, post });
  const base = get.getMockImplementation()!;
  get.mockImplementation(async (url: string, ...rest: unknown[]) => {
    if (url === '/billing/subscription') return { data: { data: sub } };
    if (url === '/billing/invoices') return { data: { data: invoices } };
    return base(url, ...(rest as []));
  });
}

function page() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/upgrade']}><Routes><Route path="/upgrade" element={<UpgradePage />} /><Route path="/upgrade/checkout" element={<BillingCheckoutPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  resetPublicPlans();
  usePricingStore.setState({ userId: null, version: 'legacy' });
  useAuthStore.setState({ user: { id: 'u', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Upgrade page on today’s plans', () => {
  const legacySub = (overrides = {}) => {
    const { pricing: _pricing, ...rest } = subscription({ plan: 'PRO', ...overrides });
    return rest;
  };

  it('looks as before: Pro and Plus, the monthly and yearly choice, and no 2027 controls', async () => {
    serve(legacySub());
    page();
    expect(await screen.findByText('Pro plan')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Billing period' })).toBeInTheDocument();
    expect(screen.queryByText('In use on your plan')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Starter' })).not.toBeInTheDocument();
  });

  it('with an API that says "legacy" the page is the same, and an Enterprise label is not shown early', async () => {
    serve(subscription({ plan: 'PLUS', pricing: { version: 'legacy', planName: 'Acme Enterprise', renewalDiscountPercent: null, trialDays: 7 } }));
    page();
    expect(await screen.findByText('Plus plan')).toBeInTheDocument();
    expect(screen.queryByText('Acme Enterprise plan')).not.toBeInTheDocument();
  });

  it('an ended trial names Pro and Plus', async () => {
    serve({ ...legacySub({ plan: 'TRIAL', isTrialExpired: true, daysLeftInTrial: 0 }) });
    page();
    expect(await screen.findByText('Your trial has ended. Upgrade to Pro or Plus to restore full access.')).toBeInTheDocument();
  });

  it('lists the invoices’ plan as the API gives it', async () => {
    serve(legacySub(), [{ id: 'i1', invoiceNumber: 'INV-1', plan: 'PRO', billingCycle: 'MONTHLY', totalPaise: 34900, currency: 'INR', issuedAt: '2026-12-01T00:00:00Z' }]);
    page();
    expect(await screen.findByText('INV-1')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'PRO' })).toBeInTheDocument();
  });
});

describe('Upgrade page on the 2027 plans', () => {
  it('names the plan Starter, shows the 2027 plans and the billing controls', async () => {
    serve(subscription({ plan: 'PRO' }));
    page();
    expect(await screen.findByText('Starter plan')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Renew' })).toBeInTheDocument();
    expect(screen.getByText('In use on your plan')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Growth' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Billing period' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pro' })).not.toBeInTheDocument();
  });

  it('shows an Enterprise customer’s own label from the server', async () => {
    serve(subscription({ plan: 'PLUS', pricing: { planName: 'Acme Enterprise' } }));
    page();
    expect(await screen.findByText('Acme Enterprise plan')).toBeInTheDocument();
  });

  it('on the trial: the days left, and an ended trial names Starter and Growth', async () => {
    serve(subscription({ plan: 'TRIAL', isTrialExpired: true, daysLeftInTrial: 0 }));
    page();
    expect(await screen.findByText('Your trial has ended. Upgrade to Starter or Growth to restore full access.')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Starter' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Renew' })).not.toBeInTheDocument();
  });

  it('shows the invoices’ plan by its 2027 name', async () => {
    serve(subscription({ plan: 'PRO' }), [{ id: 'i1', invoiceNumber: 'INV-2', plan: 'PRO', billingCycle: 'YEARLY', totalPaise: 3540000, currency: 'INR', issuedAt: '2027-03-01T00:00:00Z' }]);
    page();
    expect(await screen.findByText('INV-2')).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByRole('cell', { name: 'Starter' })).toBeInTheDocument();
  });

  it('a payment is applied to the workspace through /billing/upgrade, which then refreshes the subscription', async () => {
    serve(subscription({ plan: 'PRO' }));
    checkout.mockImplementation(async (args: { onSuccess: (r: unknown) => Promise<void> }) => args.onSuccess({ razorpay_order_id: 'o1', razorpay_payment_id: 'p1', razorpay_signature: 's1' }));
    const user = page();
    await user.click(await screen.findByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    await user.click(await within(panel).findByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/billing/upgrade', { razorpay_order_id: 'o1', razorpay_payment_id: 'p1', razorpay_signature: 's1' }));
    await waitFor(() => expect(get.mock.calls.filter(([url]) => url === '/billing/subscription').length).toBeGreaterThan(1));
  });
});

describe('the pricing store', () => {
  it('records which plans the signed-in workspace is on once its subscription loads', async () => {
    serve(subscription({ plan: 'PRO' }));
    page();
    await screen.findByText('Starter plan');
    await waitFor(() => expect(usePricingStore.getState()).toMatchObject({ userId: 'u', version: '2027' }));
  });
});
