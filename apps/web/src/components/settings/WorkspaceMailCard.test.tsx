import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { WorkspaceMailAddress, WorkspaceMailOverview } from '@/hooks/use-workspace-mail';
import { WorkspaceMailCard } from './WorkspaceMailCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const BASE = '/settings/email-notifications/workspace-address';
const DOMAIN = 'mail.softdigitconsulting.com';
const overview: WorkspaceMailOverview = {
  available: true, domain: DOMAIN, planAllowed: true, requiredPlan: 'a paid plan', canClaim: true, dailyCap: 200, sentToday: 0,
  suggestion: 'ramrajcotton', defaultForwardTo: 'owner@ramraj.test', address: null,
};
const address: WorkspaceMailAddress = {
  id: 'addr-1', name: 'ramraj', email: `ramraj@${DOMAIN}`, displayName: 'Ramraj Cotton', forwardToEmail: 'owner@ramraj.test',
  status: 'ACTIVE', useForSending: true, suspendedReason: null, createdAt: '2027-02-04T00:00:00Z',
};

function show(data: WorkspaceMailOverview, availability?: (name: string) => { available: boolean; message: string | null }) {
  vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: unknown }) => {
    if (url === BASE) return { data };
    const name = (config?.params as { name?: string } | undefined)?.name ?? '';
    return { data: { name, ...(availability?.(name) ?? { available: true, message: null }) } };
  });
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceMailCard />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('Softdigit address card', () => {
  it('is hidden when the server has no mail domain for workspace addresses', async () => {
    show({ ...overview, available: false, domain: null });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(BASE));
    expect(screen.queryByTestId('workspace-mail')).toBeNull();
  });

  it('offers an upgrade on a plan without it', async () => {
    show({ ...overview, planAllowed: false, suggestion: '' });
    expect(await screen.findByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', '/upgrade');
    expect(screen.queryByLabelText('Address')).toBeNull();
  });

  it('tells a non-owner that the owner chooses the address', async () => {
    show({ ...overview, canClaim: false });
    expect(await screen.findByText('Only the workspace owner can choose the address.')).toBeInTheDocument();
  });

  it('claims the suggested name once it is confirmed available', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: address });
    const user = show(overview);
    expect(await screen.findByLabelText('Address')).toHaveValue('ramrajcotton');
    expect(await screen.findByText(`ramrajcotton@${DOMAIN} is available.`)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Claim this address' }));
    expect(api.post).toHaveBeenCalledWith(BASE, { name: 'ramrajcotton', forwardToEmail: 'owner@ramraj.test' });
  });

  it('does not let a taken or refused name be claimed', async () => {
    const user = show({ ...overview, suggestion: '' }, (name) => (name === 'ramraj' ? { available: false, message: 'This name is already taken.' } : { available: true, message: null }));
    const input = await screen.findByLabelText('Address');
    expect(screen.getByRole('button', { name: 'Claim this address' })).toBeDisabled();
    await user.type(input, 'RamRaj');
    expect(await screen.findByText('This name is already taken.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Claim this address' })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('shows the address, today\'s use, and switches sending off', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: { ...address, useForSending: false } });
    const user = show({ ...overview, suggestion: '', sentToday: 12, address });
    expect(await screen.findByText(`ramraj@${DOMAIN}`)).toBeInTheDocument();
    expect(screen.getByText('Sending')).toBeInTheDocument();
    expect(screen.getByText('Sent today: 12 of 200 emails')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Send workspace mail from this address' }));
    expect(api.patch).toHaveBeenCalledWith(BASE, { useForSending: false });
  });

  it('saves a new sender name and reply inbox, and only when something changed', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: address });
    const user = show({ ...overview, suggestion: '', address });
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.clear(screen.getByLabelText('Replies go to'));
    await user.type(screen.getByLabelText('Replies go to'), 'sales@ramraj.test');
    await user.click(save);
    expect(api.patch).toHaveBeenCalledWith(BASE, { displayName: 'Ramraj Cotton', forwardToEmail: 'sales@ramraj.test' });
  });

  it('explains a paused address and one the plan no longer includes', async () => {
    show({ ...overview, suggestion: '', address: { ...address, status: 'SUSPENDED', suspendedReason: 'too many bounced emails' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('paused: too many bounced emails');
    expect(screen.getByText('Paused')).toBeInTheDocument();
    cleanup();
    show({ ...overview, planAllowed: false, suggestion: '', address });
    expect(await screen.findByRole('alert')).toHaveTextContent('does not include a Softdigit address');
    expect(screen.getByText('Not in use')).toBeInTheDocument();
  });
});
