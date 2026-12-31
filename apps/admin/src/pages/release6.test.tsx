import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiBudgetsDialog, EmergencyStopDialog, TenantAiControlCard } from '@/components/AiControlsDialogs';
import { aiApi, dollarsToCents, type AiControls, type AiReport, type ControlsView } from '@/lib/ai-api';
import { NAV_GROUPS } from '@/lib/navigation';
import { AiCommandCenterPage } from './ai/AiCommandCenterPage';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function wrap(ui: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        {ui}
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const controls: AiControls = {
  assistantStopped: false,
  supportStopped: false,
  globalBudgetCents: 50_000,
  assistantBudgetCents: null,
  supportBudgetCents: null,
  reducedDailyRequests: 20,
  preferBackup: false,
};

const quality = { turns: 120, failed: 6, timedOut: 2, errorRate: 5, timeoutRate: 1.67, latencyMs: { avg: 1800, p50: 1500, p95: 4200, measured: 118 } };
const report: AiReport = {
  generatedAt: '2026-12-05T10:00:00Z',
  range: { from: '2026-11-28T10:00:00Z', to: '2026-12-05T10:00:00Z', days: 7 },
  costBasis: 'estimated',
  totals: { costMicros: 412_500_000, calls: 300, estimatedCalls: 2, estimatedCostMicros: 1_200_000, photosRead: 12, photoCostMicros: 1_500_000, cacheHitRate: 42.5, inputTokens: 900_000, outputTokens: 120_000, cacheReadTokens: 700_000, cacheWriteTokens: 50_000 },
  quality: { ...quality, failoverTurns: 3, byPurpose: [{ purpose: 'ASSISTANT', ...quality }, { purpose: 'WHATSAPP', turns: 0, failed: 0, timedOut: 0, errorRate: null, timeoutRate: null, latencyMs: null }, { purpose: 'SUPPORT', turns: 0, failed: 0, timedOut: 0, errorRate: null, timeoutRate: null, latencyMs: null }] },
  byPurpose: [
    { purpose: 'ASSISTANT', costMicros: 300_000_000, calls: 200, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    { purpose: 'WHATSAPP', costMicros: 62_500_000, calls: 50, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    { purpose: 'SUPPORT', costMicros: 50_000_000, calls: 50, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  ],
  byModel: [{ model: 'deepseek-chat', costMicros: 412_500_000, calls: 300, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }],
  byProvider: [{ provider: 'deepseek', costMicros: 400_000_000, calls: 290 }, { provider: 'anthropic', costMicros: 12_500_000, calls: 10 }],
  topCompanies: [{ companyId: CO, companyName: 'Acme Traders', companyCode: 'ACME', costMicros: 200_000_000, calls: 120, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }],
  daily: ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((date, i) => ({
    date,
    assistantMicros: 10_000_000,
    supportMicros: 1_000_000,
    byPurpose: { ASSISTANT: 8_000_000, WHATSAPP: 2_000_000, SUPPORT: 1_000_000, CRM: 0 },
    turns: 10,
    failed: i === 3 ? 2 : 0,
    timedOut: 0,
    avgLatencyMs: 1500,
  })),
  versions: [{ purpose: 'ASSISTANT', promptVersion: 'in-app-3', model: 'deepseek-chat', costMicros: 300_000_000, calls: 200, turns: 120, failed: 6, errorRate: 5 }],
  feedback: [{ promptVersion: 'in-app-3', model: 'deepseek-chat', up: 9, down: 1, total: 10, positiveRate: 90 }],
  budgets: {
    month: '2026-12',
    timeZone: 'Asia/Kolkata',
    thresholds: [70, 85, 100],
    scopes: [
      { scope: 'global', capMicros: 500_000_000, spentMicros: 440_000_000, percent: 88, remainingMicros: 60_000_000, source: 'platform' },
      { scope: 'assistant', capMicros: null, spentMicros: 390_000_000, percent: null, remainingMicros: null, source: 'none' },
      { scope: 'support', capMicros: 25_000_000, spentMicros: 25_000_000, percent: 100, remainingMicros: 0, source: 'env' },
    ],
    tenants: [{ companyId: CO, companyName: 'Acme Traders', capMicros: 100_000_000, spentMicros: 75_000_000, percent: 75 }],
  },
  controls: { assistantStopped: false, supportStopped: false, preferBackup: false },
  pricing: { version: '2026-12', checkedOn: '2026-12-04', rowsByPricingVersion: [{ pricingVersion: '2026-12', calls: 290, costMicros: 400_000_000 }, { pricingVersion: null, calls: 10, costMicros: 12_500_000 }] },
};

const view = (over: Partial<AiControls> = {}): ControlsView => ({
  controls: { ...controls, ...over },
  updatedAt: '2026-12-05T09:00:00Z',
  updatedBy: 'Platform Admin',
  supportCap: { capMicros: 25_000_000, source: 'env' },
  providers: { main: 'deepseek', mainModel: 'deepseek-chat', backup: 'anthropic', backupModel: 'claude-sonnet-5-5', backupActive: true, configured: true, circuit: { open: false, consecutiveFailures: 0, totalFailures: 4, totalSuccesses: 990 } },
  pricing: { version: '2026-12', checkedOn: '2026-12-04', models: [{ model: 'deepseek-chat', source: 'built_in', price: { input: 280_000, output: 420_000, cacheWrite5m: 280_000, cacheWrite1h: 280_000, cacheRead: 280_000 } }] },
  tenants: [{ companyId: CO, companyName: 'Acme Traders', companyCode: 'ACME', mode: 'reduced', monthlyCostCentsLimit: 10_000, spentMicros: 75_000_000, percent: 75, updatedAt: '2026-12-04T09:00:00Z', updatedBy: 'Platform Admin' }],
});

describe('AI Command Center (release 6)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // The free answers card on the same page (FreeAnswersCard.test.tsx covers it).
    vi.spyOn(aiApi, 'freeAnswerSummary').mockResolvedValue({ free: 0, paid: 0, freePercent: 0, estimatedSavedUsd: 0, answers: [] });
    vi.spyOn(aiApi, 'answerCache').mockResolvedValue({ controls: { enabled: true, learned: null, sharing: true }, defaultLearned: 'shadow', stats: { companyEntries: 0, served: 0, compared: 0, agreement: null }, shared: [] });
  });

  it('is in the AI navigation group', () => {
    expect(NAV_GROUPS.find((g) => g.label === 'AI & features')?.items[0]).toEqual({ to: '/ai', label: 'AI command center' });
  });

  it('shows budgets, estimated cost, quality, purposes, tenants, versions with feedback, providers and pricing', async () => {
    vi.spyOn(aiApi, 'report').mockResolvedValue(report);
    vi.spyOn(aiApi, 'controls').mockResolvedValue(view());
    wrap(<AiCommandCenterPage />);
    const cost = (await screen.findByText('Estimated cost')).parentElement as HTMLElement;
    expect(within(cost).getByText('$412.50')).toBeTruthy();
    expect(screen.getByText(/Costs are estimated from the pricing table/)).toBeTruthy();
    expect(screen.getByText(/2 calls priced at the dearest rate/)).toBeTruthy();
    const tile = (label: string) => (screen.getByText(label, { selector: 'p' }).parentElement as HTMLElement).textContent;
    expect(tile('Error rate')).toContain('5%6 failed of 120');
    expect(tile('Latency, 95th percentile')).toContain('4.2 s');
    expect(tile('Cache hit rate')).toContain('42.5%');
    // Budgets: the support cap comes from the server default and is reached.
    expect(screen.getByText(/of \$500.00 · 88% used · \$60.00 left/)).toBeTruthy();
    expect(screen.getByText('budget reached')).toBeTruthy();
    expect(screen.getByText(/Server default \(SUPPORT_AI_MONTHLY_CAP_CENTS\)/)).toBeTruthy();
    // Purposes include WhatsApp; versions carry feedback.
    expect(within(screen.getByRole('table', { name: 'Cost and quality by purpose' })).getByText('WhatsApp assistant')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Quality by prompt and model version' })).getByText('90% up of 10')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Acme Traders' })[0].getAttribute('href')).toBe(`/tenants/${CO}/ai-allowance`);
    // Providers by name only, and the pricing table's version and date.
    expect(await screen.findByText(/Provider keys stay on the server/)).toBeTruthy();
    expect(screen.getByText(/rates last checked against the providers' price pages on 2026-12-04/)).toBeTruthy();
    expect(screen.getByText(/no version \(10 calls, \$12.50\)/)).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Tenant AI settings' })).getByText('reduced service')).toBeTruthy();
  });

  it.each([
    ['Tenants with a platform cap', '$75.00'],
    ['Top tenants by AI cost', '120'],
    ['Tenant AI settings', 'reduced service'],
  ])('opens the allowance from a plain cell of "%s", as the name link does', async (caption, cell) => {
    vi.spyOn(aiApi, 'report').mockResolvedValue(report);
    vi.spyOn(aiApi, 'controls').mockResolvedValue(view());
    wrap(<AiCommandCenterPage />);
    const table = await screen.findByRole('table', { name: caption });
    const href = within(table).getByRole('link', { name: 'Acme Traders' }).getAttribute('href');
    fireEvent.click(within(table).getByText(cell));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('warns while the emergency stop is on and offers to resume', async () => {
    vi.spyOn(aiApi, 'report').mockResolvedValue(report);
    vi.spyOn(aiApi, 'controls').mockResolvedValue(view({ assistantStopped: true, supportStopped: true }));
    wrap(<AiCommandCenterPage />);
    const alert = await screen.findByText(/Emergency stop is on/);
    expect(alert.closest('[role="alert"]')?.textContent).toContain('Support chats go straight to a person');
    expect(screen.getAllByRole('button', { name: 'Resume AI…' }).length).toBeGreaterThan(0);
  });

  it('stops AI only after STOP is typed with a reason, and keeps one request id across retries', async () => {
    const save = vi.spyOn(aiApi, 'setControls').mockRejectedValueOnce(new Error('Network down')).mockResolvedValue({ controls, replayed: false });
    wrap(<EmergencyStopDialog controls={controls} onClose={() => {}} />);
    const confirm = screen.getByRole('button', { name: 'Stop AI' }) as HTMLButtonElement;
    fireEvent.click(screen.getByLabelText(/Support bot/));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Provider returning nonsense' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /STOP/ }), { target: { value: 'STOP' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Network down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop AI' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    const [first, second] = save.mock.calls.map(([body]) => body);
    expect(first).toMatchObject({ assistantStopped: true, supportStopped: false, reason: 'Provider returning nonsense' });
    expect(second.requestId).toBe(first.requestId);
  });

  it('saves budgets in cents and refuses an amount that is not dollars', async () => {
    const save = vi.spyOn(aiApi, 'setControls').mockResolvedValue({ controls, replayed: false });
    wrap(<AiBudgetsDialog controls={controls} supportEnvMicros={25_000_000} onClose={() => {}} />);
    expect((screen.getByLabelText('All AI') as HTMLInputElement).value).toBe('500');
    expect(screen.getByText('Empty: the server default, $25.00.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Tenant assistant'), { target: { value: 'ten' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Quarterly budget' } });
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Tenant assistant'), { target: { value: '349.50' } });
    fireEvent.change(screen.getByLabelText('All AI'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText(/Answer with the backup provider first/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ globalBudgetCents: null, assistantBudgetCents: 34_950, supportBudgetCents: null, preferBackup: true, assistantStopped: false });
  });

  it('pauses or caps one tenant from its AI allowance page', async () => {
    vi.spyOn(aiApi, 'tenant').mockResolvedValue({ companyId: CO, mode: 'normal', monthlyCostCentsLimit: null, spentMicros: 12_000_000, percent: null });
    const set = vi.spyOn(aiApi, 'setTenant').mockResolvedValue({ companyId: CO, mode: 'paused', monthlyCostCentsLimit: 5000, spentMicros: null, percent: null, replayed: false });
    wrap(<TenantAiControlCard companyId={CO} />);
    const change = (await screen.findByRole('button', { name: 'Change…' })) as HTMLButtonElement;
    await waitFor(() => expect(change.disabled).toBe(false));
    fireEvent.click(change);
    fireEvent.click(screen.getByLabelText(/^Off/));
    fireEvent.change(screen.getByLabelText('Monthly cost cap'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Runaway usage, ticket 77' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith(CO, expect.objectContaining({ mode: 'paused', monthlyCostCentsLimit: 5000, reason: 'Runaway usage, ticket 77' })));
  });

  it('reads typed dollars as cents', () => {
    expect([dollarsToCents(''), dollarsToCents('12'), dollarsToCents('12.5'), dollarsToCents('12.345'), dollarsToCents('-1'), dollarsToCents('2000000')]).toEqual([null, 1200, 1250, undefined, undefined, undefined]);
  });
});
