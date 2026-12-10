import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '@/api/client';
import type { BackupStatus } from '@/hooks/use-backups';
import type { WhatsAppBusinessOverview } from '@/hooks/use-whatsapp-business';
import { setExportAllowed, checkExportAllowed } from '@/lib/export-gate';
import type { SubscriptionSnapshot } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';
import { usePricingStore } from '@/store/pricingStore';
import { subscription } from '@/test/plans-2027';
import { BackupScheduleCard } from './settings/BackupScheduleCard';
import { WhatsAppBusinessCard } from './settings/WhatsAppBusinessCard';
import { FeatureGate, UpgradeRequired } from './FeatureGate';

// The sentences that name a plan follow the workspace's pricing version: Pro and Plus today, Starter and Growth from 2027.

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn(), message: vi.fn() } }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  setExportAllowed(true);
});

const page = <p>Module page</p>;
const gate = (sub: SubscriptionSnapshot, feature: 'accountingAdvanced' | 'pos') => render(<MemoryRouter><FeatureGate subscription={sub} feature={feature}>{page}</FeatureGate></MemoryRouter>);

describe('the upgrade prompt', () => {
  it('names the plans by version', () => {
    const view = render(<MemoryRouter><UpgradeRequired requiredPlan="PLUS" /><UpgradeRequired requiredPlan="PRO" /></MemoryRouter>);
    expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
    expect(screen.getByText(/starts at the Pro plan/)).toBeInTheDocument();
    view.unmount();
    render(<MemoryRouter><UpgradeRequired requiredPlan="PLUS" version="2027" /><UpgradeRequired requiredPlan="PRO" version="2027" /></MemoryRouter>);
    expect(screen.getByText(/part of the Growth plan/)).toBeInTheDocument();
    expect(screen.getByText(/starts at the Starter plan/)).toBeInTheDocument();
  });

  it('a gated page reads the version from the workspace’s subscription', () => {
    const starter = subscription({ plan: 'PRO', features: { ...subscription().features, accountingAdvanced: false } as SubscriptionSnapshot['features'] });
    gate(starter, 'accountingAdvanced');
    expect(screen.getByText(/part of the Growth plan/)).toBeInTheDocument();
    cleanup();
    const { pricing: _pricing, ...legacyWorkspace } = starter;
    gate(legacyWorkspace as SubscriptionSnapshot, 'accountingAdvanced');
    expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
  });
});

describe('the backup schedule card', () => {
  const status = { schedule: { frequency: 'off', keep: 7 } } as unknown as BackupStatus;
  const show = (version?: '2027') => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BackupScheduleCard status={status} automationAllowed={false} version={version} /></MemoryRouter></QueryClientProvider>);

  it('offers Plus today and Growth from 2027', () => {
    show();
    expect(screen.getByRole('link', { name: 'Upgrade to Plus' })).toHaveAttribute('href', '/upgrade');
    cleanup();
    show('2027');
    expect(screen.getByText(/part of the Growth plan/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upgrade to Growth' })).toHaveAttribute('href', '/upgrade');
  });
});

describe('the WhatsApp card', () => {
  const overview = { available: true, planAllowed: false, requiredPlan: 'a paid plan', appId: '1', configId: '2', connection: null, templates: [], documentKinds: [], documentOptions: [] } as unknown as WhatsAppBusinessOverview;
  const show = () => {
    vi.mocked(api.get).mockResolvedValue({ data: overview });
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WhatsAppBusinessCard canManage /></QueryClientProvider></MemoryRouter>);
  };
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' } });
  });

  it('names the plans the signed-in workspace is on', async () => {
    usePricingStore.setState({ userId: 'u', version: 'legacy' });
    show();
    expect(await screen.findByText(/part of the Pro and Plus plans/)).toBeInTheDocument();
    cleanup();
    usePricingStore.setState({ userId: 'u', version: '2027' });
    show();
    expect(await screen.findByText(/part of the Starter and Growth plans/)).toBeInTheDocument();
  });

  it('reads another user’s remembered version as today’s', async () => {
    usePricingStore.setState({ userId: 'someone-else', version: '2027' });
    show();
    expect(await screen.findByText(/part of the Pro and Plus plans/)).toBeInTheDocument();
    await waitFor(() => expect(api.get).toHaveBeenCalled());
  });
});

describe('the report download refusal', () => {
  it('keeps today’s message on today’s plans', () => {
    setExportAllowed(false);
    expect(checkExportAllowed()).toBe(false);
    expect(toastError).toHaveBeenCalledWith('Downloading reports starts at the Pro plan', expect.anything());
  });

  it('does not say "Pro" on the 2027 plans, where only an ended plan cannot download', () => {
    setExportAllowed(false, '2027');
    expect(checkExportAllowed()).toBe(false);
    expect(toastError).toHaveBeenCalledWith('Downloading reports needs an active plan', expect.objectContaining({ id: 'export-not-in-plan' }));
  });
});
