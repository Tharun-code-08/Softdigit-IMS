import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { passwordProblem } from '@/lib/password-policy';
import { SecuritySessionsPage, deviceLabel } from './SecuritySessionsPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), delete: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(cleanup);

const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

function setup() {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/auth/sessions') return { data: { sessions: [{ id: 's-own', ip: '1.1.1.1', userAgent: chrome, createdAt: '', lastSeenAt: '', expiresAt: null, current: true }] } };
    return {
      data: {
        policy: { idleTimeoutHours: 12, maxSessionsPerUser: 0 },
        soleOperator: { userId: 'u1', name: 'Owner One', journals: 40, approvals: 6 },
        users: [
          { id: 'u1', name: 'Owner One', email: 'o@x.in', role: 'OWNER', mfaEnabled: true, mfaRequired: true, lastLoginAt: null, sessions: [{ id: 's-own', ip: '1.1.1.1', userAgent: chrome, createdAt: '', lastSeenAt: '', expiresAt: null }] },
          { id: 'u2', name: 'Asha Accounts', email: 'a@x.in', role: 'ACCOUNTANT', mfaEnabled: false, mfaRequired: true, lastLoginAt: null, sessions: [{ id: 's-asha', ip: '2.2.2.2', userAgent: null, createdAt: '', lastSeenAt: '', expiresAt: null }] },
        ],
      },
    };
  });
  vi.mocked(api.delete).mockResolvedValue({ data: { ok: true } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><SecuritySessionsPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Sessions and security', () => {
  it('flags people who must use two-step verification but have not set it up', async () => {
    setup();
    expect(await screen.findByTestId('mfa-missing')).toHaveTextContent('Asha Accounts');
    expect(within(screen.getByRole('region', { name: 'Asha Accounts' })).getByText('Two-step required, not set up')).toBeInTheDocument();
  });

  it("marks this browser and signs out a colleague's session", async () => {
    const user = setup();
    const own = await screen.findByRole('region', { name: 'Owner One' });
    expect(within(own).getByText('This browser')).toBeInTheDocument();
    expect(within(own).queryByRole('button', { name: /Sign out/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sign out Asha Accounts on Unknown device' }));
    expect(api.delete).toHaveBeenCalledWith('/auth/sessions/s-asha');
  });

  it('warns when one person posts and approves everything', async () => {
    setup();
    expect(await screen.findByTestId('separation-of-duties')).toHaveTextContent('Owner One posted every journal entry (40) and decided every approval (6)');
  });

  it('saves the idle timeout and session limit', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    const user = setup();
    const idle = await screen.findByLabelText('Sign out after this many hours without activity');
    await vi.waitFor(() => expect(idle).toHaveValue(12));
    await user.clear(idle);
    await user.type(idle, '8');
    const max = screen.getByLabelText('Devices one person may use at once');
    await user.clear(max);
    await user.type(max, '2');
    await user.click(screen.getByRole('button', { name: 'Save rules' }));
    expect(api.put).toHaveBeenCalledWith('/auth/session-policy', { idleTimeoutHours: 8, maxSessionsPerUser: 2 });
  });

  it('names devices from their user agent', () => {
    expect(deviceLabel(chrome)).toBe('Chrome on Windows');
    expect(deviceLabel(null)).toBe('Unknown device');
  });
});

describe('password rule', () => {
  it('needs 10 characters and no particular mix (ASVS 5.0 V6.2.5)', () => {
    expect(passwordProblem('Ab1!')).toMatch(/10 characters/);
    expect(passwordProblem('Abcdefgh12')).toBeNull();
    expect(passwordProblem('correct horse battery staple')).toBeNull();
    expect(passwordProblem('Ledger#2026')).toBeNull();
  });

  it('counts characters, not UTF-16 units, and caps at 72 bytes', () => {
    expect(passwordProblem('😀😀😀😀😀')).toMatch(/10 characters/);
    expect(passwordProblem('a'.repeat(72))).toBeNull();
    expect(passwordProblem('a'.repeat(73))).toMatch(/72 bytes/);
    expect(passwordProblem('क'.repeat(24))).toBeNull();
    expect(passwordProblem('क'.repeat(30))).toMatch(/72 bytes/);
  });
});
