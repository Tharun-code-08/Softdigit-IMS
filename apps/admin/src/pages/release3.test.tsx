import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { overviewApi, usd, type AuditRow, type TenantOverview } from '@/lib/overview-api';
import { diffRows, PlatformAuditPage } from './audit/PlatformAuditPage';
import { OverviewPage } from './overview/OverviewPage';
import { TenantDetailPage } from './TenantDetailPage';
import { TenantLayout } from '@/components/TenantLayout';
import { choose } from '@/test/choose';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const ok = (body: unknown) => ({ data: { success: true, data: body } });

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/audit" element={<PlatformAuditPage />} />
          <Route path="/tenants/:companyId" element={<TenantLayout />}>
            <Route index element={<TenantDetailPage />} />
          </Route>
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const tenants = {
  generatedAt: new Date().toISOString(),
  rangeDays: 30,
  total: 12,
  active: 7,
  dormant: 3,
  suspended: 2,
  newInRange: 4,
  trials: { running: 3, endingIn7Days: 1 },
  conversion: { ended: 2, converted: 1, rate: null },
};
const ai = {
  generatedAt: new Date().toISOString(),
  rangeDays: 30,
  totals: { costMicros: 4_250_000, calls: 310, inputTokens: 1, outputTokens: 1 },
  byPurpose: [
    { purpose: 'ASSISTANT', costMicros: 4_000_000, calls: 300 },
    { purpose: 'SUPPORT', costMicros: 250_000, calls: 10 },
  ],
  byModel: [],
  topCompanies: [{ companyId: CO, companyName: 'Acme Traders', companyCode: 'ACME', costMicros: 3_000_000 }],
  daily: [{ date: '2026-12-05', assistantMicros: 4_000_000, supportMicros: 250_000 }],
};
const counts = { queues: { attention: 2, bot: 1, unassigned: 1, mine: 0, pending: 0, resolved: 5 }, overdue: 1, sweepLastRunAt: new Date().toISOString() };
const health = {
  timestamp: new Date().toISOString(),
  database: { sizeBytes: 1, limitBytes: 10, usagePct: 12.5 },
  disk: [{ path: '/data', freePct: 40, freeBytes: 1 }],
  queues: { email: { waiting: 3, active: 1, failed: 2, delayed: 0 } },
  cpuLoadPct: 20,
  memoryUsagePct: 50,
  httpErrorsDelta5m: 0,
};

const today = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  total: 2,
  trialsEnding: [{ companyId: CO, companyName: 'Acme Traders', trialEndsAt: '2026-12-08T00:00:00.000Z' }],
  renewals: [],
  failedPayments: [{ id: 'p1', companyId: CO, companyName: 'Acme Traders', plan: 'PRO', amountPaise: 354000, reason: 'Card declined', at: '2026-12-03T00:00:00.000Z' }],
  leadFollowUps: [],
  numberRequests: [],
  accountDeletions: [],
  overdueSupport: [],
  newlyAtRisk: [],
};

const trends = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  rangeDays: 30,
  bucketDays: 1,
  points: [
    { start: '2026-12-03', newShops: 0, signedInShops: 2, collectedPaise: 0 },
    { start: '2026-12-04', newShops: 1, signedInShops: 3, collectedPaise: 354_000 },
  ],
};

describe('Overview', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('loads each card on its own: a failing source shows an error on its card only, with a retry', async () => {
    let revenueFails = true;
    const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/platform/subscriptions/dashboard') {
        if (revenueFails) throw new Error('Network Error');
        return ok({ kpis: { mrrInr: 79800, arrInr: 957600, paidSubscribers: 2, churnExpired: 0, totalTrials: 0, activeTrials: 0, expiringTrials: 0, conversions30d: 0, conversionRate30d: 0 }, failedPayments: [] });
      }
      if (url === '/platform/overview/tenants') return ok(tenants);
      if (url === '/platform/ai-usage') return ok(ai);
      if (url === '/platform/support/counts') return ok(counts);
      if (url === '/platform/health') return ok(health);
      if (url === '/platform/overview/today') return ok(today);
      if (url === '/platform/overview/trends') return ok(trends);
      throw new Error(`unexpected ${url}`);
    });
    renderAt('/overview');

    const todayCard = await screen.findByRole('article', { name: 'Today' });
    expect(await within(todayCard).findByText('Card declined')).toBeTruthy();
    expect(within(todayCard).getByRole('region', { name: 'Trials ending in 7 days' })).toBeTruthy();
    expect(within(todayCard).queryByRole('region', { name: 'Lead follow-ups overdue' })).toBeNull();

    const tenantsCard = await screen.findByRole('article', { name: 'Tenants' });
    expect(await within(tenantsCard).findByText('7')).toBeTruthy();
    expect(within(tenantsCard).getByText(/not enough data \(2 ended, 5 needed\)/)).toBeTruthy();
    expect(within(tenantsCard).getByText(/Companies and sign-ins · Last 30 days/)).toBeTruthy();

    const aiCard = screen.getByRole('article', { name: 'AI cost' });
    expect(await within(aiCard).findByText('$4.25')).toBeTruthy();
    expect(within(aiCard).getByRole('link', { name: 'Acme Traders' })).toHaveAttribute('href', `/tenants/${CO}`);

    const supportCard = screen.getByRole('article', { name: 'Support' });
    expect(within(supportCard).getByRole('link', { name: 'Open the inbox' })).toHaveAttribute('href', '/support');

    const queues = await screen.findByRole('table', { name: 'Queue job counts' });
    expect(within(queues).getByText('email')).toBeTruthy();

    const revenue = screen.getByRole('article', { name: 'Revenue' });
    const alert = await within(revenue).findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeTruthy();
    revenueFails = false;
    fireEvent.click(within(revenue).getByRole('button', { name: 'Try again' }));
    expect(await within(revenue).findByText('INR 79,800')).toBeTruthy();

    // Small charts: sums only where adding the days makes sense, and the figures are readable without the bars.
    expect(within(revenue).getByText('4 Dec: INR\u00a03,540', { normalizer: (t) => t })).toBeTruthy();
    expect(within(tenantsCard).getByText('Shops that signed in, per day')).toBeTruthy();
    expect(within(tenantsCard).getByText('4 Dec: 3')).toBeTruthy();

    // The range applies to tenants, AI cost and the charts.
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/ai-usage', { params: { days: 7 } }));
    expect(get).toHaveBeenCalledWith('/platform/overview/tenants', { params: { days: 7 } });
    expect(get).toHaveBeenCalledWith('/platform/overview/trends', { params: { days: 7 } });
  });

  it('shows tiny spend honestly', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(500)).toBe('< $0.01');
    expect(usd(1_234_567)).toBe('$1.23');
  });
});

const overview = (extra: Partial<TenantOverview> = {}): TenantOverview => ({
  generatedAt: new Date().toISOString(),
  company: {
    id: CO,
    companyName: 'Acme Traders',
    companyCode: 'ACME',
    createdAt: '2026-01-01T00:00:00.000Z',
    isActive: true,
    subscriptionPlan: 'PRO',
    subscriptionStatus: 'ACTIVE',
    billingCycle: 'MONTHLY',
    trialStartsAt: null,
    trialEndsAt: null,
    subscriptionEndsAt: null,
    paidActivatedAt: '2026-02-01T00:00:00.000Z',
    mrrInr: 399,
  },
  users: { active: 4, signedIn30d: 2, lastSignInAt: new Date(Date.now() - 3 * 3_600_000).toISOString() },
  recentSignIns: [{ at: new Date().toISOString(), userId: 'u1', name: 'Asha Rao' }],
  shops: { total: 2, active: 1 },
  config: { version: 3, publishedAt: '2026-11-01T00:00:00.000Z' },
  flags: [
    { feature: 'support-chat', enabled: true, source: 'tenant' },
    { feature: 'other', enabled: false, source: 'default' },
  ],
  ai: { monthStart: '2026-12-01T00:00:00.000Z', assistantMicros: 1_500_000, supportMicros: 20_000 },
  support: { open: 1, overdue: 1, total: 3, recent: [{ id: 'conv-1', subject: 'Charged twice', status: 'WAITING_HUMAN', priority: 'HIGH', lastMessageAt: new Date().toISOString(), createdAt: new Date().toISOString() }] },
  payments: { failed30d: 1, recent: [{ id: 'p1', plan: 'PRO', amountPaise: 39900, status: 'failed', createdAt: new Date().toISOString() }] },
  platformActions: [{ id: 'a1', platformAction: 'platform_feature_flag_set', adminEmail: 'x@platform.invalid', reason: 'Pilot', outcome: 'success', createdAt: new Date().toISOString() }],
  signals: [
    { key: 'failed_payment', tone: 'warning', label: '1 failed payment in 30 days' },
    { key: 'support_overdue', tone: 'danger', label: '1 support chat overdue' },
  ],
  timeline: [{ at: new Date().toISOString(), kind: 'support', text: 'Support chat started: Charged twice', link: '/support/conv-1' }],
  ...extra,
});

const panel = {
  generatedAt: '2026-12-04T10:00:00.000Z',
  stage: 'AT_RISK',
  stageReason: '20 days since sign-in; 2 features used',
  snapshotDate: '2026-12-04',
  checklist: [
    { key: 'login', done: true },
    { key: 'product_created', done: false },
  ],
  failedJobs7d: { total: 3, byQueue: [{ queue: 'email', count: 3 }] },
  usage: [{ key: 'users', label: 'Users', used: 3, limit: 3 }],
  nextRenewal: '2027-01-01T00:00:00.000Z',
  trialEndsAt: null,
  coupon: { code: 'DIWALI', description: null, discountPaise: 0, bonusMonths: 1 },
  revenue: { mrrInr: 2500, listPriceMrrInr: 2500, notCounted: false },
};

describe('Tenant 360', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('shows each signal on its own, the lifecycle, people, AI, support, payments, actions and timeline', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/overview')) return ok(overview());
      if (url.endsWith('/health')) return ok(panel);
      if (url.endsWith('/whatsapp-sender')) return ok({ choice: null, current: null, options: [], platformMissing: false });
      if (url.endsWith('/business-template')) return ok({ template: null, options: [], behaviour: {} });
      return ok({ id: CO, companyName: 'Acme Traders', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', companyCode: 'ACME', shops: [{ id: 's1', shopName: 'Main', shopNumber: 'HQ-1', isActive: true }], activeConfig: null, draftCount: 0 });
    });
    renderAt(`/tenants/${CO}`);
    expect(await screen.findByText('1 failed payment in 30 days')).toBeTruthy();
    expect(screen.getByText('1 support chat overdue')).toBeTruthy();
    expect(screen.queryByText(/score/i)).toBeNull();
    expect(screen.getByText('INR 399')).toBeTruthy();
    expect(screen.getByText('v3 · 1 Nov 2026')).toBeTruthy();
    expect(screen.getByText('On: support-chat')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'AI this month' })).getByText('$1.50')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Support' })).getByRole('link', { name: 'Charged twice' })).toHaveAttribute('href', '/support/conv-1');
    expect(within(screen.getByRole('region', { name: 'Recent admin actions' })).getByRole('link', { name: 'Audit trail' })).toHaveAttribute('href', `/audit?companyId=${CO}`);
    expect(screen.getByText('Asha Rao')).toBeTruthy();
    expect(await screen.findByText('Main')).toBeTruthy();
    // The health panel: stage with its reason, checklist, usage at the limit, failed jobs and the coupon.
    const health = await screen.findByRole('region', { name: 'Health' });
    expect(within(health).getByText(/20 days since sign-in/)).toBeTruthy();
    expect(within(health).getByText('3 / 3')).toBeTruthy();
    expect(within(health).getByText('DIWALI')).toBeTruthy();
    expect(within(health).getByText('email: 3')).toBeTruthy();
  });

  it('opens a support chat from anywhere on its line, as its subject link does', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/overview')) return ok(overview());
      if (url.endsWith('/health')) return ok(panel);
      if (url.endsWith('/whatsapp-sender')) return ok({ choice: null, current: null, options: [], platformMissing: false });
      if (url.endsWith('/business-template')) return ok({ template: null, options: [], behaviour: {} });
      return ok({ id: CO, companyName: 'Acme Traders', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', shops: [], activeConfig: null, draftCount: 0 });
    });
    renderAt(`/tenants/${CO}`);
    const link = await screen.findByRole('link', { name: 'Charged twice' });
    const href = link.getAttribute('href');
    // The status badge beside the subject.
    fireEvent.click(link.nextElementSibling!);
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('says a paid shop is not counted rather than showing MRR 0', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/overview')) return ok(overview({ company: { ...overview().company, mrrInr: 0, listPriceMrrInr: 349, mrrNotCounted: true } }));
      if (url.endsWith('/health')) return ok(panel);
      if (url.endsWith('/whatsapp-sender')) return ok({ choice: null, current: null, options: [], platformMissing: false });
      if (url.endsWith('/business-template')) return ok({ template: null, options: [], behaviour: {} });
      return ok({ id: CO, companyName: 'Acme Traders', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', shops: [], activeConfig: null, draftCount: 0 });
    });
    renderAt(`/tenants/${CO}`);
    expect(await screen.findByText('Not counted')).toBeTruthy();
    expect(screen.getByText('List price INR 349')).toBeTruthy();
  });

  it('keeps the plants list when the overview fails, and offers a retry', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/overview')) throw new Error('Network Error');
      if (url.endsWith('/health')) return ok(panel);
      if (url.endsWith('/whatsapp-sender')) return ok({ choice: null, current: null, options: [], platformMissing: false });
      if (url.endsWith('/business-template')) return ok({ template: null, options: [], behaviour: {} });
      return ok({ id: CO, companyName: 'Acme Traders', subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', shops: [{ id: 's1', shopName: 'Main', shopNumber: 'HQ-1', isActive: true }], activeConfig: null, draftCount: 0 });
    });
    renderAt(`/tenants/${CO}`);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload summary' })).toBeTruthy();
    expect(await screen.findByText('Main')).toBeTruthy();
  });
});

const row = (extra: Partial<AuditRow> = {}): AuditRow => ({
  id: 'r1',
  createdAt: '2026-12-04T10:00:00.000Z',
  userId: 'admin-1',
  adminEmail: 'one@platform.invalid',
  platformAction: 'platform_feature_flag_set',
  action: 'UPDATE',
  companyId: CO,
  entityType: 'FeatureFlag',
  entityId: 'support-chat',
  recordCode: null,
  reason: 'Pilot tenant',
  outcome: 'success',
  oldValues: { enabled: false, source: 'default' },
  newValues: { enabled: true, source: 'default' },
  requestId: 'req-1',
  ipAddress: '10.0.0.1',
  user: { name: 'Admin One' },
  company: { id: CO, companyName: 'Acme Traders', companyCode: 'ACME' },
  ...extra,
});

describe('Platform audit trail', () => {
  beforeEach(() => vi.restoreAllMocks());

  const mock = () =>
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/platform/audit/meta')
        return ok({ earliestAt: '2026-01-10T00:00:00.000Z', completeFrom: '2026-12-01T00:00:00.000Z', actions: [{ platformAction: 'platform_feature_flag_set', count: 4 }], admins: [{ id: 'admin-1', name: 'Admin One' }] });
      return ok({ items: [row()], nextCursor: 'r1' });
    });

  it('filters through the address, shows when the trail is complete, and pages with a cursor', async () => {
    const get = mock();
    renderAt(`/audit?companyId=${CO}`);
    expect(await screen.findByRole('link', { name: 'Acme Traders' })).toBeTruthy();
    expect(screen.getByText(/from 1 Dec 2026/)).toBeTruthy();
    expect(get).toHaveBeenCalledWith('/platform/audit', { params: { companyId: CO } });

    await choose(await screen.findByLabelText('Outcome'), 'denied');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/audit', { params: { companyId: CO, outcome: 'denied' } }));
    expect(screen.getByTestId('where').textContent).toContain('outcome=denied');

    const next = screen.getByRole('button', { name: /next/i }) as HTMLButtonElement;
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/audit', { params: { companyId: CO, outcome: 'denied', cursor: 'r1' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Show all tenants' }));
    expect(screen.getByTestId('where').textContent).not.toContain('companyId');
  });

  it('shows what changed in a record', async () => {
    mock();
    renderAt('/audit');
    fireEvent.click(await screen.findByRole('button', { name: /^Details of feature flag set/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Pilot tenant')).toBeTruthy();
    const changed = within(dialog).getByRole('rowheader', { name: /enabled\s*\(changed\)/ });
    expect(within(changed.closest('tr')!).getByText('false')).toBeTruthy();
    expect(within(changed.closest('tr')!).getByText('true')).toBeTruthy();
    expect(within(dialog).getByRole('rowheader', { name: 'source' })).toBeTruthy();
  });

  it('opens the same details from a plain cell of an entry', async () => {
    mock();
    renderAt('/audit');
    fireEvent.click(await screen.findByText('Pilot tenant'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('rowheader', { name: /enabled\s*\(changed\)/ })).toBeTruthy();
  });

  it('exports with the current filters', async () => {
    mock();
    const exp = vi.spyOn(overviewApi, 'auditExport').mockResolvedValue({ blob: new Blob(['x']), rows: 1, truncated: false, filename: 'platform-audit.csv' });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    renderAt('/audit?outcome=failed');
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(exp).toHaveBeenCalledWith({ outcome: 'failed' }));
  });

  it('diffs top-level values', () => {
    expect(diffRows({ a: 1, b: { x: 1 } }, { a: 2, b: { x: 1 }, c: 'new' })).toEqual([
      { key: 'a', before: '1', after: '2', changed: true },
      { key: 'b', before: '{"x":1}', after: '{"x":1}', changed: false },
      { key: 'c', before: '', after: 'new', changed: true },
    ]);
    expect(diffRows(null, 'plain')).toEqual([{ key: 'value', before: '', after: 'plain', changed: true }]);
  });
});
