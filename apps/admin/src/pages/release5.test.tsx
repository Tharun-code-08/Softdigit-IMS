import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SupportAccessBanner } from '@/components/SupportAccessBanner';
import { RequestSupportDialog } from '@/components/SupportAccessDialogs';
import { UserActionDialog } from '@/components/UserActionDialog';
import { platformApi } from '@/lib/platform-api';
import { supportAccessApi, usersApi, type SupportSession, type UserDetail } from '@/lib/users-api';
import { webAppUrl } from '@/lib/web-app';
import { SupportAccessPage } from './support-access/SupportAccessPage';
import { SupportSessionPage } from './support-access/SupportSessionPage';
import { UserDetailPage } from './users/UserDetailPage';
import { UsersPage } from './users/UsersPage';
import { choose } from '@/test/choose';

const U = '7a1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const S = '9b1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';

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

const detail = (over: Partial<UserDetail['user']> = {}): UserDetail => ({
  user: {
    id: U,
    name: 'Priya Shah',
    email: 'priya@example.com',
    phoneVerified: true,
    isActive: true,
    deletedAt: null,
    createdAt: '2026-01-02T00:00:00Z',
    lastLoginAt: '2026-12-04T09:00:00Z',
    passwordChangedAt: null,
    failedLoginCount: 6,
    locked: true,
    lockedUntil: '2026-12-05T12:00:00Z',
    onboardingStage: 'DONE',
    sessionsEndedAt: null,
    isPlatformAdmin: false,
    isSelf: false,
    mfa: { enabled: true, method: 'TOTP', enrolledAt: '2026-02-01T00:00:00Z', backupCodesLeft: 7, trustedDevices: 1 },
    ...over,
  },
  memberships: [{ companyId: CO, companyCode: 'ACME', companyName: 'Acme Traders', companyState: 'working', role: 'OWNER', status: 'ACTIVE', joinedAt: '2026-01-02T00:00:00Z', removedAt: null, lastUsedAt: '2026-12-04T09:00:00Z' }],
  sessions: [{ id: 's1', device: 'Chrome on Windows', client: 'Website or desktop', signInMethod: 'password', ipHint: '203.0.113.x', companyName: 'Acme Traders', createdAt: '2026-12-04T09:00:00Z', lastSeenAt: '2026-12-04T10:00:00Z', expiresAt: null }],
  actions: [],
});

const session = (over: Partial<SupportSession> = {}): SupportSession => ({
  id: S,
  companyId: CO,
  companyCode: 'ACME',
  companyName: 'Acme Traders',
  status: 'ACTIVE',
  purpose: 'Check stock counts',
  justification: 'Ticket 5121',
  requestedPermissions: ['product:read'],
  grantedPermissions: ['product:read'],
  startsAt: '2026-12-05T09:00:00Z',
  expiresAt: '2026-12-05T10:00:00Z',
  createdAt: '2026-12-05T09:00:00Z',
  approvedAt: '2026-12-05T09:01:00Z',
  activatedAt: '2026-12-05T09:02:00Z',
  revokedAt: null,
  revocationReason: null,
  rejectedAt: null,
  rejectionReason: null,
  operatorName: 'Admin One',
  mine: true,
  approvedByName: 'Priya Shah',
  revokedByName: null,
  actionCount: 2,
  ...over,
});
const page = <T,>(items: T[]) => ({ items, meta: { nextCursor: null, limit: 25, hasMore: false } });

beforeEach(() => {
  vi.restoreAllMocks();
  let n = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-00000000000${++n}` as `${string}-${string}-${string}-${string}-${string}`);
});

describe('user directory', () => {
  it('searches by name or email and filters by state, kept in the address', async () => {
    const list = vi.spyOn(usersApi, 'list').mockResolvedValue(
      page([{ id: U, name: 'Priya Shah', email: 'priya@example.com', isActive: true, deletedAt: null, locked: true, lockedUntil: '2026-12-05T12:00:00Z', mfaEnabled: false, lastLoginAt: null, createdAt: '2026-01-01T00:00:00Z', isPlatformAdmin: false, companies: [{ id: CO, companyName: 'Acme Traders', companyCode: 'ACME' }], companyCount: 2 }]),
    );
    wrap(<Routes><Route path="/users" element={<UsersPage />} /></Routes>, '/users?state=locked');
    expect(await screen.findByText('sign-in locked')).toBeInTheDocument();
    expect(screen.getByText('two-step off')).toBeInTheDocument();
    expect(screen.getByText(/and 1 more/)).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'locked' }));

    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'priya' } });
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'priya', state: 'locked' })));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('q=priya'));
  });

  it('opens a person from a plain cell of their row, as their name link does', async () => {
    vi.spyOn(usersApi, 'list').mockResolvedValue(
      page([{ id: U, name: 'Priya Shah', email: 'priya@example.com', isActive: true, deletedAt: null, locked: false, lockedUntil: null, mfaEnabled: false, lastLoginAt: null, createdAt: '2026-01-01T00:00:00Z', isPlatformAdmin: false, companies: [], companyCount: 0 }]),
    );
    wrap(<Routes><Route path="/users" element={<UsersPage />} /></Routes>, '/users');
    const href = (await screen.findByRole('link', { name: 'Priya Shah' })).getAttribute('href');
    fireEvent.click(screen.getByText('two-step off'));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('inside a tenant lists only its people', async () => {
    const list = vi.spyOn(usersApi, 'list').mockResolvedValue(page([]));
    wrap(<Routes><Route path="/tenants/:companyId/people" element={<UsersPage />} /></Routes>, `/tenants/${CO}/people`);
    expect(await screen.findByText('No people yet.')).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: CO }));
  });
});

describe('user detail and actions', () => {
  it('shows memberships with the role, sessions with a shortened address, and only the actions that apply', async () => {
    vi.spyOn(usersApi, 'detail').mockResolvedValue(detail());
    wrap(<Routes><Route path="/users/:userId" element={<UserDetailPage />} /></Routes>, `/users/${U}`);
    expect(await screen.findByRole('heading', { name: 'Priya Shah', level: 1 })).toBeInTheDocument();
    const workspaces = screen.getByRole('table', { name: 'Workspaces and roles' });
    expect(within(workspaces).getByRole('link', { name: 'Acme Traders' })).toHaveAttribute('href', `/tenants/${CO}`);
    expect(within(workspaces).getByText('owner')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.x')).toBeInTheDocument();
    expect(screen.getByText(/Signing in is locked/)).toBeInTheDocument();
    const actions = screen.getByRole('group', { name: 'Account actions' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Unlock sign-in…', 'Reset two-step…', 'End all sessions…']);
  });

  it('opens a workspace from a plain cell of its row, as its name link does', async () => {
    vi.spyOn(usersApi, 'detail').mockResolvedValue(detail());
    wrap(<Routes><Route path="/users/:userId" element={<UserDetailPage />} /></Routes>, `/users/${U}`);
    const workspaces = await screen.findByRole('table', { name: 'Workspaces and roles' });
    const href = within(workspaces).getByRole('link', { name: 'Acme Traders' }).getAttribute('href');
    fireEvent.click(within(workspaces).getByText('owner'));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('offers no actions on your own account', async () => {
    vi.spyOn(usersApi, 'detail').mockResolvedValue(detail({ isSelf: true, isPlatformAdmin: true }));
    wrap(<Routes><Route path="/users/:userId" element={<UserDetailPage />} /></Routes>, `/users/${U}`);
    expect(await screen.findByText(/This is your own account/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Account actions' })).not.toBeInTheDocument();
    expect(screen.getByText('platform admin')).toBeInTheDocument();
  });

  it('MFA reset needs the typed email and a reason, and a retry reuses the request id', async () => {
    const reset = vi
      .spyOn(usersApi, 'resetMfa')
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true }))
      .mockResolvedValueOnce({ action: 'mfa_reset', userId: U, sessionsEnded: 1, replayed: false });
    const onClose = vi.fn();
    wrap(<UserActionDialog detail={detail()} action="mfa_reset" onClose={onClose} />);
    expect(screen.getByText(/Acme Traders \(ACME, owner\)/)).toBeInTheDocument();
    expect(screen.getByText(/7 unused backup codes/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Reset two-step sign-in' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Lost phone, ticket 5120' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Type priya@example.com to confirm/), { target: { value: 'priya@example.com' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(confirm);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(reset).toHaveBeenCalledTimes(2);
    const ids = reset.mock.calls.map(([, body]) => body.requestId);
    expect(ids[0]).toBe(ids[1]);
    expect(reset.mock.calls[0][1]).toMatchObject({ reason: 'Lost phone, ticket 5120', confirmEmail: 'priya@example.com' });
  });
});

describe('support access', () => {
  it('lists open access across tenants and links to the session', async () => {
    const list = vi.spyOn(supportAccessApi, 'list').mockResolvedValue(page([session()]));
    wrap(<Routes><Route path="/support-access" element={<SupportAccessPage />} /></Routes>, '/support-access');
    expect(await screen.findByRole('link', { name: 'Check stock counts' })).toHaveAttribute('href', `/support-access/${S}`);
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'active' }));
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for approval' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'pending' })));
  });

  it('opens a session from a plain cell of its row, as its purpose link does', async () => {
    vi.spyOn(supportAccessApi, 'list').mockResolvedValue(page([session()]));
    wrap(<Routes><Route path="/support-access" element={<SupportAccessPage />} /></Routes>, '/support-access');
    const href = (await screen.findByRole('link', { name: 'Check stock counts' })).getAttribute('href');
    fireEvent.click(screen.getByRole('cell', { name: 'You' }));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('requests access from a tenant with a purpose, a short duration and a justification', async () => {
    const request = vi.spyOn(supportAccessApi, 'request').mockResolvedValue(session({ status: 'PENDING_APPROVAL' }));
    const onClose = vi.fn();
    wrap(<RequestSupportDialog tenant={{ id: CO, companyName: 'Acme Traders', companyCode: 'ACME' }} onClose={onClose} />);
    expect(screen.getByText('Read products only. No changes are possible.')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send request' });
    fireEvent.change(screen.getByLabelText(/Justification/), { target: { value: 'Ticket 5121' } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Purpose/), { target: { value: 'Check stock counts' } });
    await choose(screen.getByLabelText(/How long/), '30');
    fireEvent.click(send);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(request).toHaveBeenCalledWith({ companyId: CO, purpose: 'Check stock counts', justification: 'Ticket 5121', durationMinutes: 30, requestId: '00000000-0000-4000-8000-000000000001' });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/support-access/${S}`));
  });

  it('shows every recorded read and ends an open session with a reason', async () => {
    vi.spyOn(supportAccessApi, 'detail').mockResolvedValue({
      session: session(),
      actions: [{ id: 'a1', createdAt: '2026-12-05T09:05:00Z', action: 'GET /api/v1/products', resourceType: 'Product', resourceId: null, actorName: 'Admin One' }],
    });
    const end = vi.spyOn(supportAccessApi, 'end').mockResolvedValue({ id: S, status: 'REVOKED' });
    wrap(<Routes><Route path="/support-access/:id" element={<SupportSessionPage />} /></Routes>, `/support-access/${S}`);
    expect(await screen.findByText('GET /api/v1/products')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'End now…' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Done checking' } });
    fireEvent.click(screen.getByRole('button', { name: 'End now' }));
    await waitFor(() => expect(end).toHaveBeenCalledWith(S, 'Done checking'));
  });

  it('a banner shows on every page while your own access is open', async () => {
    const list = vi.spyOn(supportAccessApi, 'list').mockResolvedValue(page([session()]));
    wrap(<SupportAccessBanner />);
    const banner = await screen.findByRole('region', { name: 'Support access active' });
    expect(within(banner).getByText(/Acme Traders, read only/)).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'End now' })).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', mine: true }));
  });

  it('no banner when nothing is open', async () => {
    const list = vi.spyOn(supportAccessApi, 'list').mockResolvedValue(page([]));
    wrap(<SupportAccessBanner />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: 'Support access active' })).not.toBeInTheDocument();
  });

  it('the tenant page offers to request access', async () => {
    vi.spyOn(supportAccessApi, 'list').mockResolvedValue(page([]));
    vi.spyOn(platformApi, 'getTenant').mockResolvedValue({ id: CO, companyCode: 'ACME', companyName: 'Acme Traders' } as Awaited<ReturnType<typeof platformApi.getTenant>>);
    wrap(<Routes><Route path="/tenants/:companyId/support-access" element={<SupportAccessPage />} /></Routes>, `/tenants/${CO}/support-access`);
    fireEvent.click(await screen.findByRole('button', { name: 'Request access…' }));
    expect(screen.getByRole('heading', { name: 'Request support access' })).toBeInTheDocument();
  });
});

describe('webAppUrl', () => {
  it('uses only an http or https address', () => {
    expect(webAppUrl('/settings/support-access', 'https://app.example.com')).toBe('https://app.example.com/settings/support-access');
    expect(webAppUrl('/x', 'javascript:alert(1)')).toBeNull();
    expect(webAppUrl('/x', 'not a url')).toBeNull();
    expect(webAppUrl('/x', undefined)).toBeNull();
  });
});
