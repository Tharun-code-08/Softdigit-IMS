import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_GROUPS, TENANT_GROUPS } from '@/lib/navigation';
import { commsApi, configCenterApi, opsApi, type FlagRegistry, type HealthNow, type QueueRow, type RulesView, type TenantLimits } from '@/lib/ops-api';
import { adminLink } from '@/lib/safe-redirect';
import { monitoringApi } from '@/lib/monitoring-api';
import { api } from '@/lib/api';
import { DeliveriesPage, SuppressionsPage, WorkspaceMailPage } from './communications/CommunicationsPages';
import { FeatureRegistryPage } from './config/FeatureRegistryPage';
import { TenantLimitsPage } from './config/TenantLimitsPage';
import { TenantWorkflowsPage } from './config/TenantWorkflowsPage';
import { AlertsPage } from './operations/AlertsPage';
import { QueuesPage } from './operations/QueuesPage';
import { SystemHealthPage } from './operations/SystemHealthPage';
import { TracePage } from './operations/TracePage';
import { choose } from '@/test/choose';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const REQ = '0b5a3c2e-1111-4111-8111-111111111111';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function wrap(ui: React.ReactNode, path = '/', route = '*') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const health = (over: Partial<HealthNow> = {}): HealthNow => ({
  checkedAt: '2026-12-05T10:00:00Z',
  live: true,
  ready: true,
  components: [
    { component: 'database', label: 'Database', status: 'ok', durationMs: 3, detail: 'Answered a query.', checkedAt: '2026-12-05T10:00:00Z' },
    { component: 'redis', label: 'Cache and queue store (Redis)', status: 'ok', durationMs: 1, detail: 'Answered a ping.', checkedAt: '2026-12-05T10:00:00Z' },
    { component: 'web', label: 'Web app', status: 'not_checked', durationMs: null, detail: 'A static site with no health endpoint.', checkedAt: '2026-12-05T10:00:00Z' },
  ],
  server: { cpuLoadPct: 12, memoryUsagePct: 40, database: { sizeBytes: 1_000_000, limitBytes: 10_000_000, usagePct: 10 }, disk: [{ path: '/', freePct: 55 }] },
  ...over,
});

const queue = (over: Partial<QueueRow> = {}): QueueRow => ({
  name: 'exports', waiting: 2, active: 0, delayed: 0, failedKept: 1, failedLastHour: 1, oldestWaitMinutes: 3, paused: false, workers: 1, retry: { allowed: true, why: 'Builds a file from current data.' }, ...over,
});

const rulesView: RulesView = {
  rules: { sustainChecks: 2, cooldownMinutes: 30, rules: { cpu_pct: { enabled: true, threshold: 80 }, component_down: { enabled: true, threshold: 1 } } },
  catalogue: {
    cpu_pct: { label: 'Server CPU load', unit: '%', severity: 'WARNING', threshold: 80, min: 10, max: 100 },
    component_down: { label: 'A dependency check fails', unit: 'check', severity: 'CRITICAL', threshold: 1, min: 1, max: 1, fixed: true },
  },
  updatedAt: null,
  custom: false,
};

describe('Control Center release 7: navigation and links', () => {
  it('adds Operations, Configuration and Communications screens, and tenant Limits and Workflows', () => {
    const items = (label: string) => NAV_GROUPS.find((g) => g.label === label)?.items.map((i) => i.to);
    expect(items('Operations')).toEqual(['/operations', '/operations/queues', '/operations/alerts', '/operations/schedules', '/operations/releases', '/usage', '/incidents', '/maintenance']);
    expect(items('AI & features')).toContain('/feature-flags');
    expect(items('Communications')).toEqual(['/communications/no-reply', '/communications/people', '/communications/deliveries', '/communications/suppressions', '/communications/workspace-mail', '/communications/campaigns', '/communications/automated', '/emails']);
    const tenantPaths = TENANT_GROUPS.flatMap((g) => g.items.map((i) => i.path));
    expect(tenantPaths).toEqual(expect.arrayContaining(['limits', 'workflows']));
  });

  it('links only to pages of this admin', () => {
    expect(adminLink('/operations/queues?queue=exports')).toBe('/operations/queues?queue=exports');
    expect(adminLink('/operations')).toBe('/operations');
    expect(adminLink('/platform/subscriptions')).toBeNull();
    expect(adminLink('//evil.example/operations')).toBeNull();
    expect(adminLink('https://evil.example/operations')).toBeNull();
    expect(adminLink('/operationsX')).toBeNull();
    expect(adminLink(null)).toBeNull();
  });
});

describe('System health', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('shows each dependency with its status, live apart from ready, and the history summary', async () => {
    vi.spyOn(opsApi, 'health').mockResolvedValue(health({ ready: false, components: [{ component: 'database', label: 'Database', status: 'down', durationMs: 3000, detail: 'Query failed: no answer within 3s.', checkedAt: '2026-12-05T10:00:00Z' }] }));
    vi.spyOn(opsApi, 'history').mockResolvedValue({ hours: 24, since: '', keptDays: 14, components: { database: [{ at: '2026-12-05T09:55:00Z', status: 'ok', durationMs: 2, detail: null }, { at: '2026-12-05T10:00:00Z', status: 'down', durationMs: 3000, detail: null }] } });
    vi.spyOn(opsApi, 'resources').mockRejectedValue(new Error('Resources unavailable'));
    wrap(<SystemHealthPage />);
    expect(await screen.findByText('Query failed: no answer within 3s.')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Dependency checks' });
    expect(within(table).getByText('down')).toBeTruthy();
    expect(await within(table).findByText('1 of 2 checks down or slow')).toBeTruthy();
    expect(screen.getByText(/Database is down\. An alert opens/)).toBeTruthy();
    // One failing source does not blank the page.
    expect(await screen.findByText('Resources unavailable')).toBeTruthy();
  });

  it('opens a refused tenant from a plain cell of its row, and leaves an unknown one alone', async () => {
    vi.spyOn(opsApi, 'health').mockResolvedValue(health());
    vi.spyOn(opsApi, 'history').mockResolvedValue({ hours: 24, since: '', keptDays: 14, components: {} });
    vi.spyOn(opsApi, 'resources').mockResolvedValue({
      api: { scope: '', uptimeSeconds: 1, requests: 0, serverErrors: 0, errorRatePct: null, averageMs: null, p50Ms: null, p95Ms: null },
      database: { sizeBytes: 1, limitBytes: 10, usagePct: 10, connections: null, longRunningQueries: null, queries: 0, slowQueries: null, slowQueryScope: 'This server' },
      storage: { disk: [], tenantFilesBytes: null, failedUploads: null, failedUploadsNote: '' },
      rateLimits: { scope: '', refused: 12, topTenants: [{ companyId: CO, name: 'Acme Traders', refused: 9 }, { companyId: null, name: null, refused: 3 }] },
      email: { scope: '', deliveries: [], suppressions: [] },
    });
    wrap(<SystemHealthPage />);
    const table = await screen.findByRole('table', { name: 'Tenants refused most by rate limits' });
    expect(within(table).getByRole('row', { name: /Unknown/ })).not.toHaveAttribute('tabindex');
    const href = within(table).getByRole('link', { name: 'Acme Traders' }).getAttribute('href');
    fireEvent.click(within(table).getByRole('cell', { name: '9' }));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });
});

describe('Queues and jobs', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('pauses a queue only after its name is typed with a reason, keeping one request id across retries', async () => {
    vi.spyOn(opsApi, 'queues').mockResolvedValue({ at: '', queues: [queue()] });
    vi.spyOn(opsApi, 'jobFailures').mockResolvedValue({ since: '', byQueue: [], failures: [], nextCursor: null });
    const pause = vi.spyOn(opsApi, 'pause').mockRejectedValueOnce(new Error('Network down')).mockResolvedValue({ paused: true, changed: true });
    wrap(<QueuesPage />, '/operations/queues');
    fireEvent.click(await screen.findByRole('button', { name: 'Pause…' }));
    const confirm = screen.getByRole('button', { name: 'Pause queue' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Provider outage' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /exports/ }), { target: { value: 'exports' } });
    fireEvent.click(confirm);
    expect(await screen.findByText('Network down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause queue' }));
    await waitFor(() => expect(pause).toHaveBeenCalledTimes(2));
    expect(pause.mock.calls[0]).toEqual(['exports', expect.objectContaining({ confirm: 'exports', reason: 'Provider outage' })]);
    expect(pause.mock.calls[1][1].requestId).toBe(pause.mock.calls[0][1].requestId);
  });

  it('offers retry only on a queue where a repeat is safe, and shows redacted errors with a link to the request', async () => {
    vi.spyOn(opsApi, 'queues').mockResolvedValue({ at: '', queues: [queue(), queue({ name: 'notifications', retry: { allowed: false, why: 'Sends messages.' } })] });
    vi.spyOn(opsApi, 'jobFailures').mockResolvedValue({ since: '', byQueue: [], failures: [], nextCursor: null });
    vi.spyOn(opsApi, 'failed').mockImplementation(async (name) => ({
      queue: name,
      retry: name === 'exports' ? { allowed: true, why: 'ok' } : { allowed: false, why: 'Sends messages: a repeat can reach people twice.' },
      jobs: [{ id: '7', name: 'job', attemptsMade: 3, attempts: 3, failedReason: 'connect [REDACTED]', queuedAt: null, finishedAt: null, correlationId: REQ, companyId: null }],
    }));
    const retry = vi.spyOn(opsApi, 'retry').mockResolvedValue({ queue: 'exports', jobId: '7', replayed: false });

    wrap(<QueuesPage />, '/operations/queues?queue=notifications');
    expect(await screen.findByText('Sends messages: a repeat can reach people twice.')).toBeTruthy();
    expect(await screen.findByText('connect [REDACTED]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run again…' })).toBeNull();
    expect(screen.getByRole('link', { name: /0b5a3c2e/ }).getAttribute('href')).toBe(`/operations/trace?id=${REQ}`);

    fireEvent.click(screen.getAllByRole('button', { name: 'Failed jobs' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Run again…' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Storage back' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(retry).toHaveBeenCalledWith('exports', '7', expect.objectContaining({ reason: 'Storage back' })));
  });

  it('shows the failed jobs of a queue from a plain cell of its row, as its button does', async () => {
    vi.spyOn(opsApi, 'queues').mockResolvedValue({ at: '', queues: [queue()] });
    vi.spyOn(opsApi, 'jobFailures').mockResolvedValue({ since: '', byQueue: [], failures: [], nextCursor: null });
    const failed = vi.spyOn(opsApi, 'failed').mockResolvedValue({ queue: 'exports', retry: { allowed: true, why: 'ok' }, jobs: [] });
    wrap(<QueuesPage />, '/operations/queues');
    fireEvent.click(await screen.findByText('Allowed'));
    expect(await screen.findByRole('table', { name: 'Failed jobs in exports' })).toBeTruthy();
    expect(failed).toHaveBeenCalledWith('exports');
    expect(screen.getByRole('button', { name: 'Failed jobs' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens a recorded failure from a plain cell of its row, as its Details button does', async () => {
    const failure = { id: 'f1', queue: 'exports', jobName: 'build', jobId: '7', errorName: null, errorMsg: 'disk full', attempts: 3, failedAt: '2026-12-05T10:00:00Z', companyId: null, correlationId: null };
    vi.spyOn(opsApi, 'queues').mockResolvedValue({ at: '', queues: [] });
    vi.spyOn(opsApi, 'jobFailures').mockResolvedValue({ since: '', byQueue: [], failures: [{ ...failure, canRetry: false }], nextCursor: null });
    const open = vi.spyOn(opsApi, 'jobFailure').mockResolvedValue({ ...failure, stack: null, retry: { allowed: false, why: 'Sends messages.' } });
    wrap(<QueuesPage />, '/operations/queues');
    fireEvent.click(await screen.findByText('disk full'));
    expect(screen.getByRole('dialog', { name: 'Failed job' })).toBeTruthy();
    await waitFor(() => expect(open).toHaveBeenCalledWith('f1'));
    expect(await screen.findByText('Sends messages.')).toBeTruthy();
  });

  it('finds a request by id and says logs are not stored', async () => {
    const trace = vi.spyOn(opsApi, 'trace').mockResolvedValue({
      requestId: REQ, logsStored: false, note: 'Application logs are not stored by the product.',
      platformAudit: [{ id: 'a', platformAction: 'platform_job_retry', companyId: null, entityType: 'BackgroundJob', outcome: 'success', createdAt: '2026-12-05T10:00:00Z' }],
      tenantAudit: [], operations: [], jobFailures: [],
    });
    wrap(<TracePage />, '/operations/trace');
    fireEvent.change(screen.getByLabelText('Request id'), { target: { value: 'bad id!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert').textContent).toContain('8 to 100');
    expect(trace).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Request id'), { target: { value: REQ } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('platform_job_retry')).toBeTruthy();
    expect(screen.getByText('Application logs are not stored by the product.')).toBeTruthy();
  });
});

describe('Alerts', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // The On call section (release 12) on the same page.
    vi.spyOn(monitoringApi, 'pager').mockResolvedValue({ settings: { emails: [], whatsappNumbers: [], repeatMinutes: 15 }, updatedAt: null, channels: { email: { ready: true }, whatsapp: { ready: false, template: null, why: null }, sms: { ready: false, why: '' } } });
  });

  it('acknowledges an open alert with a note and links to the diagnostic screen', async () => {
    vi.spyOn(opsApi, 'rules').mockResolvedValue(rulesView);
    vi.spyOn(opsApi, 'alerts').mockResolvedValue([
      { id: 'al1', key: 'queue_waiting:exports', rule: 'queue_waiting', ruleLabel: 'Jobs waiting in a queue', subject: 'exports', severity: 'WARNING', status: 'OPEN', title: 'Queue backlog: exports', observed: '60 jobs waiting', actionUrl: '/operations/queues?queue=exports', occurrences: 3, firstSeenAt: '2026-12-05T09:50:00Z', lastSeenAt: '2026-12-05T10:00:00Z', acknowledgedAt: null, acknowledgedBy: null, acknowledgeNote: null, resolvedAt: null },
    ]);
    const ack = vi.spyOn(opsApi, 'acknowledge').mockResolvedValue({ id: 'al1', status: 'ACKNOWLEDGED', changed: true });
    wrap(<AlertsPage />, '/operations/alerts');
    expect(await screen.findByText(/An alert opens after 2 check\(s\) in a row \(10 minutes\)/)).toBeTruthy();
    expect((await screen.findByRole('link', { name: 'Look into it' })).getAttribute('href')).toBe('/operations/queues?queue=exports');
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge…' }));
    fireEvent.change(screen.getByLabelText(/What you are doing about it/), { target: { value: 'Scaling workers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(ack).toHaveBeenCalledWith('al1', 'Scaling workers'));
  });

  it('will not save a rule outside its range, and sends the whole set with a reason', async () => {
    vi.spyOn(opsApi, 'rules').mockResolvedValue(rulesView);
    vi.spyOn(opsApi, 'alerts').mockResolvedValue([]);
    const save = vi.spyOn(opsApi, 'setRules').mockResolvedValue({ rules: rulesView.rules, replayed: false });
    wrap(<AlertsPage />, '/operations/alerts');
    const edit = (await screen.findByRole('button', { name: 'Edit rules…' })) as HTMLButtonElement;
    await waitFor(() => expect(edit.disabled).toBe(false));
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Quieter at night' } });
    fireEvent.change(screen.getByLabelText(/Server CPU load threshold/), { target: { value: '150' } });
    expect((screen.getByRole('button', { name: 'Save rules' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('10 to 100')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Server CPU load threshold/), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save rules' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ sustainChecks: 2, cooldownMinutes: 30, reason: 'Quieter at night', rules: { cpu_pct: { enabled: true, threshold: 90 } } });
  });
});

describe('Feature flag registry', () => {
  beforeEach(() => vi.restoreAllMocks());
  const registry: FlagRegistry = {
    activeCompanies: 12,
    checkedOn: '2026-12-05',
    flags: [
      { feature: 'support-chat', description: 'The in-app support chat.', owner: 'Platform team', kind: 'rollout', addedOn: '2026-12-05', reviewBy: '2027-03-05', control: 'platform', defaults: { builtIn: false, env: null, effective: false }, overridesOn: 3, overridesOff: 0, tenantsOn: 3, killed: null, stale: [] },
      { feature: 'optimizer', description: 'Suggestions to optimise workflows.', owner: 'Platform team', kind: 'rollout', addedOn: null, reviewBy: null, control: 'platform', defaults: { builtIn: false, env: null, effective: false }, overridesOn: 0, overridesOff: 0, tenantsOn: 0, killed: { at: '2026-12-05T09:00:00Z', reason: 'Bad suggestions' }, stale: ['A rollout flag with no review date.', 'On for no tenant.'] },
    ],
  };

  it('shows owner, dates, tenant counts, kills and the stale report, and turns a flag off for everyone only after typing it', async () => {
    vi.spyOn(configCenterApi, 'flags').mockResolvedValue(registry);
    const kill = vi.spyOn(configCenterApi, 'setKilled').mockResolvedValue({ feature: 'support-chat', killed: true, changed: true, replayed: false });
    wrap(<FeatureRegistryPage />, '/feature-flags');
    expect(await screen.findByText(/Since .*: Bad suggestions/)).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Stale flags' })).getByText('On for no tenant.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restore…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Off for everyone…' }));
    expect(screen.getByText(/3 tenants lose/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Chat is down' } });
    const confirm = screen.getByRole('button', { name: 'Turn off for everyone' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /support-chat/ }), { target: { value: 'support-chat' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(kill).toHaveBeenCalledWith('support-chat', expect.objectContaining({ killed: true, reason: 'Chat is down' })));
  });
});

describe('Communications', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('removes a bounce with a reason, and never offers to remove a complaint', async () => {
    vi.spyOn(commsApi, 'suppressions').mockResolvedValue({
      counts: { BOUNCE: 1, COMPLAINT: 1 },
      items: [
        { email: 'gone@example.com', reason: 'BOUNCE', detail: 'Permanent', source: 'Amazon SES event', createdAt: '2026-12-01T00:00:00Z', updatedAt: '', removable: true, why: 'The mailbox bounced.' },
        { email: 'angry@example.com', reason: 'COMPLAINT', detail: null, source: 'Amazon SES event', createdAt: '2026-12-01T00:00:00Z', updatedAt: '', removable: false, why: 'Reported as spam.' },
      ],
    });
    const remove = vi.spyOn(commsApi, 'removeSuppression').mockResolvedValue({ removed: true, replayed: false });
    wrap(<SuppressionsPage />);
    expect(await screen.findByText('Cannot remove')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Remove…' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Owner confirmed mailbox' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('gone@example.com', expect.objectContaining({ reason: 'Owner confirmed mailbox' })));
  });

  it('pauses a workspace address with a reason the owner will see', async () => {
    vi.spyOn(commsApi, 'workspaceMail').mockResolvedValue([
      { id: 'w1', name: 'acme', email: 'acme@mail.example', displayName: 'Acme', status: 'ACTIVE', useForSending: true, suspendedReason: null, createdAt: '', companyId: CO, companyName: 'Acme Traders', companyCode: 'ACME', plan: 'PRO', last7Days: { sent: 400, delivered: 300, bounced: 90, complained: 4 } },
    ]);
    const pause = vi.spyOn(commsApi, 'pauseMail').mockResolvedValue({ status: 'SUSPENDED', replayed: false });
    wrap(<WorkspaceMailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause…' }));
    expect(screen.getByText(/not your name/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/the workspace owner sees it/), { target: { value: 'High bounce rate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pause mail' }));
    await waitFor(() => expect(pause).toHaveBeenCalledWith(CO, expect.objectContaining({ reason: 'High bounce rate' })));
  });

  it('shows a workspace paused on the SoftdigitIMS address, and resumes it with a reason', async () => {
    vi.spyOn(commsApi, 'workspaceMail').mockResolvedValue([
      { kind: 'relay', id: `relay:${CO}`, name: '', email: null, displayName: '', status: 'SUSPENDED', useForSending: false, suspendedReason: '5 of 20 went to addresses that do not exist', createdAt: '', companyId: CO, companyName: 'Other Traders', companyCode: 'OTH', plan: 'TRIAL', relayPausedReason: '5 of 20 went to addresses that do not exist', last7Days: { sent: 20, delivered: 15, bounced: 5, complained: 0 } },
    ]);
    const resume = vi.spyOn(commsApi, 'resumeMail').mockResolvedValue({ status: 'ACTIVE', replayed: false });
    wrap(<WorkspaceMailPage />);
    expect(await screen.findByText(/SoftdigitIMS address \(no address of its own\)/)).toBeTruthy();
    expect(screen.getByText('5 of 20 went to addresses that do not exist')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Resume…' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Owner cleaned the list' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resume mail' }));
    await waitFor(() => expect(resume).toHaveBeenCalledWith(CO, expect.objectContaining({ reason: 'Owner cleaned the list' })));
  });

  it('opens a workspace from a plain cell of its mail row, as its name link does', async () => {
    vi.spyOn(commsApi, 'workspaceMail').mockResolvedValue([
      { id: 'w1', name: 'acme', email: 'acme@mail.example', displayName: 'Acme', status: 'ACTIVE', useForSending: true, suspendedReason: null, createdAt: '', companyId: CO, companyName: 'Acme Traders', companyCode: 'ACME', plan: 'PRO', last7Days: { sent: 400, delivered: 300, bounced: 90, complained: 4 } },
    ]);
    wrap(<WorkspaceMailPage />);
    const href = (await screen.findByRole('link', { name: 'Acme Traders' })).getAttribute('href');
    fireEvent.click(screen.getByRole('cell', { name: '400' }));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('lists deliveries with masked recipients and redacted provider errors, and filters by status', async () => {
    const list = vi.spyOn(commsApi, 'deliveries').mockResolvedValue({
      scope: 'business', days: 7, since: '', byStatus: { DELIVERED: 8, BOUNCED: 2 },
      items: [
        { id: 'd1', createdAt: '2026-12-05T10:00:00Z', updatedAt: '', status: 'BOUNCED', trigger: 'MANUAL', templateId: null, entityType: 'INVOICE', documentNumber: 'INV-1', companyId: CO, companyName: 'Acme Traders', recipient: 'r***@example.com', attempts: 1, lastError: 'mailbox r***@example.com full', failureCode: null, sentVia: 'relay', sentAt: null, deliveredAt: null },
        { id: 'd2', createdAt: '2026-12-05T11:00:00Z', updatedAt: '', status: 'FAILED', trigger: 'AUTO', templateId: null, entityType: 'rfq', documentNumber: 'RFQ-1', companyId: CO, companyName: 'Acme Traders', recipient: 's***@example.com', attempts: 1, lastError: 'Sending from the SoftdigitIMS address is paused for your workspace.', failureCode: 'PAUSED', sentVia: null, sentAt: null, deliveredAt: null },
      ],
      nextCursor: null,
    });
    wrap(<DeliveriesPage />);
    expect(await screen.findByText('r***@example.com')).toBeTruthy();
    expect(screen.getByText('mailbox r***@example.com full')).toBeTruthy();
    // How it went out, and why a failure failed, in words.
    expect(screen.getByText(/via SoftdigitIMS/)).toBeTruthy();
    expect(screen.getByText('paused', { selector: 'span.rounded' })).toBeTruthy();
    await choose(screen.getByLabelText('Status'), 'BOUNCED');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'BOUNCED', days: 7 })));
  });

  it("shows the platform's own mail on the System tab, with code mail as a masked subject and no text", async () => {
    vi.spyOn(commsApi, 'deliveries').mockResolvedValue({ scope: 'business', days: 7, since: '', byStatus: {}, items: [], nextCursor: null });
    const system = vi.spyOn(commsApi, 'systemDeliveries').mockResolvedValue({
      scope: 'system', days: 7, since: '', byStatus: { DELIVERED: 3, FAILED: 1, SUPPRESSED: 1 },
      items: [
        { id: 's1', createdAt: '2026-12-05T10:00:00Z', kind: 'platform', subject: 'Your code is ••••', sensitive: true, companyId: null, companyName: null, recipient: 'p***@example.com', status: 'DELIVERED', attempts: 1, lastError: null, failureCode: null, sentAt: '2026-12-05T10:00:01Z', deliveredAt: '2026-12-05T10:00:05Z' },
        { id: 's2', createdAt: '2026-12-05T10:05:00Z', kind: 'notice', subject: 'Mail resumed', sensitive: false, companyId: CO, companyName: 'Acme Traders', recipient: 'o***@example.com', status: 'FAILED', attempts: 5, lastError: 'connect ECONNRESET', failureCode: 'TRANSIENT', sentAt: null, deliveredAt: null },
      ],
      nextCursor: null,
    });
    wrap(<DeliveriesPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'System mail' }));
    expect(await screen.findByText('Your code is ••••')).toBeTruthy();
    expect(screen.getByText('code or link: no text kept')).toBeTruthy();
    expect(screen.getByText('mail server down', { selector: 'span.rounded' })).toBeTruthy();
    expect(screen.getByText('5 attempts')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Acme Traders' })).toBeTruthy();
    await choose(screen.getByLabelText('Status'), 'SUPPRESSED');
    await waitFor(() => expect(system).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'SUPPRESSED', days: 7 })));
  });
});

describe('Tenant limits and workflow versions', () => {
  beforeEach(() => vi.restoreAllMocks());

  const limits: TenantLimits = {
    plan: 'PRO',
    planSource: 'Server configuration.',
    resources: [
      { resource: 'user_seats', planDefault: { limit: 10, period: 'lifetime', mode: 'hard', warningPercent: 80 }, override: null, effective: { limit: 10, period: 'lifetime', mode: 'hard', warningPercent: 80 }, source: 'plan', usage: { used: '8', periodStart: null, periodEnd: null }, overNow: false },
    ],
    rate: { planDefault: { limit: 600, windowSeconds: 60 }, override: null, effective: { limit: 600, windowSeconds: 60 }, source: 'plan' },
  };

  it('shows each limit with its source and use, previews a change, then saves it with a reason and the version read', async () => {
    vi.spyOn(configCenterApi, 'limits').mockResolvedValue({ ...limits, versions: { quotas: '2027-06-01T00:00:00.000Z', rate: null, alerts: null } });
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: { rules: {}, version: null } } });
    const save = vi.spyOn(configCenterApi, 'saveQuotas').mockResolvedValue({ policies: {}, version: '2027-06-02T00:00:00.000Z' });
    const preview = vi.spyOn(configCenterApi, 'previewLimits').mockResolvedValue({
      ...limits,
      resources: [{ ...limits.resources[0], proposed: { limit: 5, period: 'lifetime', mode: 'hard', warningPercent: 80 }, overAfter: true, blocksAfter: true, changes: true }],
    });
    wrap(<TenantLimitsPage />, `/tenants/${CO}/limits`, '/tenants/:companyId/limits');
    expect(await screen.findByText('Plan default', { selector: 'td' })).toBeTruthy();
    expect(screen.getByText('600 requests per 60 s · Plan default')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New User seats limit'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview the change' }));
    await waitFor(() => expect(preview).toHaveBeenCalledWith(CO, { user_seats: { limit: 5, period: 'lifetime', mode: 'hard', warningPercent: 80 } }));
    expect(await screen.findByText(/new work would be refused/)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/refused at once/)).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Shop shrank' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save limits' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(CO, { value: { user_seats: { limit: 5, period: 'lifetime', mode: 'hard', warningPercent: 80 } }, reason: 'Shop shrank', requestId: expect.any(String), expectedVersion: '2027-06-01T00:00:00.000Z' }),
    );
  });

  it('shows the versions of a workflow from a plain cell of its row, as its button does', async () => {
    vi.spyOn(configCenterApi, 'workflows').mockResolvedValue([{ id: 'g1', key: 'dunning', name: 'Dunning', enabled: true, isSystem: false, latestVersion: 3 }]);
    const versions = vi.spyOn(configCenterApi, 'workflowVersions').mockResolvedValue({ id: 'g1', key: 'dunning', latestVersion: 3, enabled: true, versions: [] });
    wrap(<TenantWorkflowsPage />, `/tenants/${CO}/workflows`, '/tenants/:companyId/workflows');
    fireEvent.click(await screen.findByText('enabled'));
    expect(await screen.findByRole('table', { name: 'Workflow versions' })).toBeTruthy();
    expect(versions).toHaveBeenCalledWith(CO, 'g1');
    expect(screen.getByRole('button', { name: 'Versions' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('restores an older workflow version against the version on screen', async () => {
    vi.spyOn(configCenterApi, 'workflows').mockResolvedValue([{ id: 'g1', key: 'dunning', name: 'Dunning', enabled: true, isSystem: false, latestVersion: 3 }]);
    vi.spyOn(configCenterApi, 'workflowVersions').mockResolvedValue({
      id: 'g1', key: 'dunning', latestVersion: 3, enabled: true,
      versions: [3, 2, 1].map((version) => ({ version, status: version === 3 ? 'PUBLISHED' : 'ARCHIVED', publishedAt: '2026-12-0' + version + 'T00:00:00Z', createdAt: '', nodes: version + 1 })),
    });
    const rollback = vi.spyOn(configCenterApi, 'rollback').mockResolvedValue({ latestVersion: 4, restoredFrom: 2, warnings: [] });
    wrap(<TenantWorkflowsPage />, `/tenants/${CO}/workflows`, '/tenants/:companyId/workflows');
    fireEvent.click(await screen.findByRole('button', { name: 'Versions' }));
    const restore = await screen.findAllByRole('button', { name: 'Restore…' });
    expect(restore).toHaveLength(2);
    fireEvent.click(restore[0]);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Version 3 broke reminders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish as version 4' }));
    await waitFor(() => expect(rollback).toHaveBeenCalledWith(CO, 'g1', { version: 2, expectedLatest: 3, reason: 'Version 3 broke reminders' }));
  });
});
