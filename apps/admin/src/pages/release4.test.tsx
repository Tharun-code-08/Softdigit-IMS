import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LifecycleDialog } from '@/components/TenantActions';
import { TenantLayout } from '@/components/TenantLayout';
import { lifecycleApi, type LifecyclePreview } from '@/lib/lifecycle-api';
import { platformApi } from '@/lib/platform-api';
import { RevenuePage } from './billing/RevenuePage';
import { TenantBillingPage } from './billing/TenantBillingPage';
import { TenantLifecyclePage } from './billing/TenantLifecyclePage';
import { TenantsPage } from './TenantsPage';

import { overviewApi } from '@/lib/overview-api';
import { choose } from '@/test/choose';
import { quietTenantOverview } from '@/test/fixtures';
const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const tenant = { id: CO, companyCode: 'ACME', companyName: 'Acme Traders', subscriptionPlan: 'PLUS' as const, suspendedAt: null };

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function wrap(ui: React.ReactNode, path = '/') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const snapshot = { subscriptionPlan: 'PLUS' as const, billingCycle: 'YEARLY' as const, subscriptionStatus: 'ACTIVE', trialEndsAt: null, subscriptionEndsAt: '2027-06-01T00:00:00.000Z', complimentary: false, suspendedAt: null };
const preview = (over: Partial<LifecyclePreview> = {}): LifecyclePreview => ({
  company: { id: CO, companyCode: 'ACME', companyName: 'Acme Traders', paidActivatedAt: null, suspendedReason: null, ...snapshot },
  action: 'suspend',
  change: { before: { suspendedAt: null }, after: { suspendedAt: '2026-12-05T10:00:00.000Z' } },
  blocked: null,
  impact: { members: 6, activeSessions: 3, plants: 2, products: 40, exceeded: [] },
  ...over,
});

beforeEach(() => {
  vi.restoreAllMocks();
  let n = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-00000000000${++n}` as `${string}-${string}-${string}-${string}-${string}`);
});

describe('tenant directory filters', () => {
  it('keeps filters in the address and sends them to the API', async () => {
    const list = vi.spyOn(platformApi, 'listTenants').mockResolvedValue({
      items: [{ id: CO, companyCode: 'ACME', companyName: 'Acme Traders', isActive: true, subscriptionPlan: 'TRIAL', subscriptionStatus: 'ACTIVE', createdAt: '2026-01-01T00:00:00Z', activeConfig: null, trialEndsAt: '2026-12-20T00:00:00Z', suspendedAt: '2026-12-01T00:00:00Z' }],
      meta: { nextCursor: null, limit: 25, hasMore: false },
    });
    wrap(<Routes><Route path="/tenants" element={<TenantsPage />} /></Routes>, '/tenants?state=suspended');
    expect(await screen.findByText('suspended by SoftDigit')).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'suspended' }));
    expect(screen.getByText(/Trial ends/)).toBeInTheDocument();

    await choose(screen.getByLabelText('Plan'), 'TRIAL');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ plan: 'TRIAL', state: 'suspended' })));
    expect(screen.getByTestId('where').textContent).toContain('plan=TRIAL');
    await choose(screen.getByLabelText('Sort'), 'trial_end');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'trial_end' })));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/tenants'));
  });
});

describe('lifecycle dialogs', () => {
  it('suspend: shows the impact first, needs the typed code and a reason, and sends one request id', async () => {
    vi.spyOn(lifecycleApi, 'preview').mockResolvedValue(preview());
    const suspend = vi
      .spyOn(lifecycleApi, 'suspend')
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true }))
      .mockResolvedValueOnce({ action: 'suspend', company: { id: CO, companyCode: 'ACME' }, replayed: false, sessionsEnded: 3 });
    const onClose = vi.fn();
    wrap(<LifecycleDialog tenant={tenant} action="suspend" onClose={onClose} />);

    expect(await screen.findByText(/3 open sessions that will end/)).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Suspend tenant' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Chargeback, ticket 12' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Type ACME to confirm/), { target: { value: 'ACME' } });
    expect(confirm).toBeEnabled();

    fireEvent.click(confirm);
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    // A retry after a failure reuses the same request id, so the server cannot apply it twice.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend tenant' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(suspend).toHaveBeenCalledTimes(2);
    const [first, second] = suspend.mock.calls.map((c) => c[1]);
    expect(first).toEqual({ reason: 'Chargeback, ticket 12', requestId: '00000000-0000-4000-8000-000000000001', confirmCode: 'ACME' });
    expect(second.requestId).toBe(first.requestId);
  });

  it('a blocked action says why and cannot be confirmed', async () => {
    vi.spyOn(lifecycleApi, 'preview').mockResolvedValue(preview({ change: null, blocked: { code: 'TENANT_HAS_PLATFORM_ADMIN', message: 'A platform admin works in this tenant.' } }));
    const suspend = vi.spyOn(lifecycleApi, 'suspend');
    wrap(<LifecycleDialog tenant={tenant} action="suspend" onClose={() => {}} />);
    expect(await screen.findByText('A platform admin works in this tenant.')).toBeInTheDocument();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'x' } });
    fireEvent.change(within(dialog).getByLabelText(/Type ACME to confirm/), { target: { value: 'ACME' } });
    expect(within(dialog).getByRole('button', { name: 'Suspend tenant' })).toBeDisabled();
    expect(suspend).not.toHaveBeenCalled();
  });

  it('change plan on a lapsed trial asks for a complimentary end date and warns about limits', async () => {
    const trial = { ...tenant, subscriptionPlan: 'TRIAL' as const };
    const previewSpy = vi.spyOn(lifecycleApi, 'preview').mockImplementation(async (_id, _action, params) =>
      params?.complimentaryUntil
        ? preview({ action: 'plan', change: { before: { subscriptionPlan: 'TRIAL', complimentary: false }, after: { subscriptionPlan: 'PLUS', complimentary: true } }, impact: { members: 9, activeSessions: 1, plants: 2, products: 40, exceeded: [{ limit: 'users', current: 9, max: 5 }] } })
        : preview({ action: 'plan', change: null, blocked: { code: 'COMP_REQUIRED', message: 'A trial needs a complimentary end date.' } }),
    );
    const change = vi.spyOn(lifecycleApi, 'changePlan').mockResolvedValue({ action: 'plan', company: { id: CO, companyCode: 'ACME' }, replayed: false });
    const onClose = vi.fn();
    wrap(<LifecycleDialog tenant={trial} action="plan" onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByLabelText('Complimentary until')).toBeInTheDocument();
    expect(await within(dialog).findByText(/users 9 of 5/)).toBeInTheDocument();
    expect(within(dialog).getByRole('rowheader', { name: 'Complimentary' })).toBeInTheDocument();
    expect(previewSpy).toHaveBeenCalledWith(CO, 'plan', expect.objectContaining({ complimentaryUntil: expect.any(String) }));
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Pilot customer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(change.mock.calls[0][1]).toMatchObject({ plan: 'PLUS', billingCycle: 'MONTHLY', reason: 'Pilot customer', complimentaryUntil: expect.any(String) });
  });

  it('a complimentary tenant starts from its own plan and end date, and the date can be moved', async () => {
    const dayFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const current = dayFromNow(40);
    const later = dayFromNow(70);
    const comped = { ...tenant, complimentary: true, billingCycle: 'YEARLY' as const, subscriptionEndsAt: `${current}T18:29:59.000Z` };
    const previewSpy = vi.spyOn(lifecycleApi, 'preview').mockImplementation(async (_id, _action, params) =>
      params?.complimentaryUntil
        ? preview({ action: 'plan', change: { before: { subscriptionEndsAt: comped.subscriptionEndsAt }, after: { subscriptionEndsAt: params.complimentaryUntil } } })
        : preview({ action: 'plan', change: null, blocked: { code: 'PLAN_UNCHANGED', message: 'The tenant is already on this plan and cycle.' } }),
    );
    const change = vi.spyOn(lifecycleApi, 'changePlan').mockResolvedValue({ action: 'plan', company: { id: CO, companyCode: 'ACME' }, replayed: false });
    const onClose = vi.fn();
    wrap(<LifecycleDialog tenant={comped} action="plan" onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    const until = within(dialog).getByLabelText('Complimentary until');
    expect(until).toHaveValue(current);
    expect(within(dialog).getByLabelText('Plan')).toHaveAttribute('data-value', 'PLUS');
    expect(within(dialog).getByLabelText('Billing cycle')).toHaveAttribute('data-value', 'YEARLY');
    expect(await within(dialog).findByText('Change the plan, cycle or date to continue.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Extended pilot' } });
    expect(within(dialog).getByRole('button', { name: 'Change plan' })).toBeDisabled();
    expect(previewSpy).toHaveBeenLastCalledWith(CO, 'plan', { plan: 'PLUS', billingCycle: 'YEARLY' });

    fireEvent.change(until, { target: { value: later } });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Change plan' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(change.mock.calls[0][1]).toMatchObject({ plan: 'PLUS', billingCycle: 'YEARLY', complimentaryUntil: `${later}T18:29:59.000Z` });
  });
});

describe('tenant header', () => {
  it('shows a suspended banner with the reason and offers Reactivate instead of Suspend', async () => {
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue({
      id: CO, companyCode: 'ACME', companyName: 'Acme Traders', isActive: true, subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE',
      shops: [], activeConfig: null, draftCount: 0, suspendedAt: '2026-12-04T09:00:00Z', suspendedReason: 'Chargeback dispute',
    });
    vi.spyOn(overviewApi, 'tenant').mockResolvedValue(quietTenantOverview(CO));
    wrap(<Routes><Route path="/tenants/:companyId" element={<TenantLayout />} /></Routes>, `/tenants/${CO}`);
    expect(await screen.findByText(/Reason: Chargeback dispute/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Actions/ }));
    const menu = screen.getByRole('group', { name: 'Tenant actions' });
    expect(within(menu).getByRole('button', { name: 'Reactivate…' })).toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: 'Suspend…' })).not.toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: 'Extend trial…' })).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Billing' })).toHaveAttribute('href', `/tenants/${CO}/billing`);
  });
});

describe('billing and lifecycle pages', () => {
  it('lists invoices and payments and downloads a PDF', async () => {
    vi.spyOn(lifecycleApi, 'billing').mockResolvedValue({
      invoices: [{ id: 'i1', invoiceNumber: 'SINV-202612-0001', plan: 'PLUS', billingCycle: 'YEARLY', totalPaise: 399900, currency: 'INR', issuedAt: '2026-12-01T00:00:00Z' }],
      payments: [{ id: 'p1', plan: 'PLUS', billingCycle: 'YEARLY', amountPaise: 399900, currency: 'INR', status: 'failed', failureReason: 'card_declined', renewalAttempt: 2, razorpayPaymentId: null, invoiceId: null, createdAt: '2026-11-01T00:00:00Z', consumedAt: null }],
    });
    const pdf = vi.spyOn(lifecycleApi, 'invoicePdf').mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'SINV-202612-0001.pdf' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    wrap(<Routes><Route path="/tenants/:companyId/billing" element={<TenantBillingPage />} /></Routes>, `/tenants/${CO}/billing`);
    expect(await screen.findByText('SINV-202612-0001')).toBeInTheDocument();
    expect(screen.getByText('card_declined')).toBeInTheDocument();
    expect(screen.getByText(/renewal try 2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download SINV-202612-0001 as PDF' }));
    await waitFor(() => expect(pdf).toHaveBeenCalledWith(CO, 'i1'));
  });

  it('shows history and adds an admins-only note', async () => {
    const history = vi.spyOn(lifecycleApi, 'history').mockResolvedValue({
      company: { id: CO, companyCode: 'ACME', companyName: 'Acme Traders', suspendedReason: null, ...snapshot },
      actions: [{ id: 'a1', createdAt: '2026-12-03T10:00:00Z', platformAction: 'platform_tenant_plan_change', reason: 'Asked by email', outcome: 'success', oldValues: { subscriptionPlan: 'PLUS', billingCycle: 'YEARLY' }, newValues: { subscriptionPlan: 'PRO', billingCycle: 'MONTHLY' }, adminName: 'Admin One' }],
      notes: [],
      milestones: [{ at: '2026-01-01T00:00:00Z', label: 'Workspace created' }],
    });
    const add = vi.spyOn(lifecycleApi, 'addNote').mockResolvedValue({ id: 'n1', companyId: CO, authorId: 'a', authorName: 'Admin One', body: 'Call on Monday', createdAt: '2026-12-05T00:00:00Z' });
    wrap(<Routes><Route path="/tenants/:companyId/lifecycle" element={<TenantLifecyclePage />} /></Routes>, `/tenants/${CO}/lifecycle`);
    expect(await screen.findByText(/plan Growth \(Plus\) → Starter \(Pro\), cycle yearly → monthly · Reason: Asked by email/)).toBeInTheDocument();
    expect(screen.getByText('Workspace created')).toBeInTheDocument();
    expect(screen.getByText('Admins only, never shown to the tenant')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Add note' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Add a note/), { target: { value: '  Call on Monday ' } });
    fireEvent.click(button);
    await waitFor(() => expect(add).toHaveBeenCalledWith(CO, 'Call on Monday'));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
  });

  it('revenue: a renewal opens the tenant billing from anywhere on its line, as its name link does', async () => {
    vi.spyOn(lifecycleApi, 'revenue').mockRejectedValue(new Error('not needed here'));
    vi.spyOn(overviewApi, 'subscriptions').mockResolvedValue({
      kpis: { totalTrials: 0, activeTrials: 0, expiringTrials: 0, paidSubscribers: 1, conversions30d: 0, conversionRate30d: 0, mrrInr: 0, arrInr: 0, churnExpired: 0 },
      failedPayments: [],
      upcomingRenewals: [{ companyId: CO, companyName: 'Bharat Stores', plan: 'PLUS', renewsAt: '2026-12-20T00:00:00Z' }],
      emailAnalytics: [],
    });
    wrap(<RevenuePage />);
    const href = (await screen.findByRole('link', { name: 'Bharat Stores' })).getAttribute('href');
    fireEvent.click(screen.getByText(/20 Dec 2026/));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('revenue: months table, MRR, complimentary count; backfill needs a reason', async () => {
    vi.spyOn(lifecycleApi, 'revenue').mockResolvedValue({
      generatedAt: '2026-12-05T10:00:00Z',
      months: [
        { month: '2026-11', collectedPaise: 79900, gstPaise: 0, revenuePaise: 79900, creditNotePaise: 0, subscriptionRevenuePaise: 79900, byPlan: { PRO: 79900, PLUS: 0 }, paidCount: 1, failedCount: 1, refundedCount: 0 },
        { month: '2026-12', collectedPaise: 399900, gstPaise: 61000, creditNotePaise: 10000, revenuePaise: 338900, subscriptionRevenuePaise: 328900, byPlan: { PRO: 0, PLUS: 399900 }, paidCount: 1, failedCount: 0, refundedCount: 0 },
      ],
      mrrInr: 15874,
      arrInr: 190488,
      listPriceMrrInr: 17000,
      listPriceArrInr: 204000,
      paidSubscribers: 26,
      notCountedShops: 2,
      complimentary: 3,
      fromPayments: { mrrInr: 15874, arrInr: 190488, notYetEarnedPaise: 2753425, notCountedShops: 2 },
    });
    vi.spyOn(overviewApi, 'subscriptions').mockResolvedValue({
      kpis: { totalTrials: 0, activeTrials: 0, expiringTrials: 0, paidSubscribers: 26, conversions30d: 0, conversionRate30d: 0, mrrInr: 15874, arrInr: 190488, churnExpired: 0 },
      failedPayments: [{ id: 'p1', companyName: 'Acme Traders', plan: 'PRO', amountPaise: 354000, failureReason: 'Card declined', renewalAttempt: 1, createdAt: '2026-12-03T00:00:00Z' }],
      upcomingRenewals: [{ companyId: CO, companyName: 'Bharat Stores', plan: 'PLUS', renewsAt: '2026-12-20T00:00:00Z' }],
      emailAnalytics: [{ templateId: 'platform_trial_ending', sent: 4, opens: 2, clicks: 1 }],
    });
    const backfill = vi.spyOn(lifecycleApi, 'backfillInvoices').mockResolvedValue({ companies: 26, invoices: 2 });
    wrap(<RevenuePage />);
    const table = await screen.findByRole('table', { name: 'Collected per month' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('INR 15,874')).toBeInTheDocument();
    expect(screen.getByText('Complimentary').nextSibling).toHaveTextContent('3');
    // GST is shown apart from revenue; credit notes come off the revenue; MRR from payments is its own figure.
    expect(screen.getByText('GST collected, 12 months').nextSibling).toHaveTextContent('INR 610');
    // MRR is the money actually paid; the list price sits beside it, and paid shops not counted are named.
    expect(screen.getByText('MRR (paid)').nextSibling).toHaveTextContent('INR 15,874');
    expect(screen.getByText('MRR at list price').nextSibling).toHaveTextContent('INR 17,000');
    expect(screen.getByText(/2 paid shops not counted in MRR/)).toBeInTheDocument();
    // Moved from the web app's old platform page.
    expect(await screen.findByText('Bharat Stores')).toBeInTheDocument();
    expect(screen.getByText(/Card declined · renewal attempt 1/)).toBeInTheDocument();
    expect(screen.getByText('trial ending')).toBeInTheDocument();
    expect(screen.getByText('Paid, not yet earned')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Backfill invoices…' }));
    const dialog = screen.getByRole('dialog');
    const run = within(dialog).getByRole('button', { name: 'Run backfill' });
    expect(run).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Missing invoices after outage' } });
    fireEvent.click(run);
    await waitFor(() => expect(backfill).toHaveBeenCalledWith('Missing invoices after outage'));
  });
});
