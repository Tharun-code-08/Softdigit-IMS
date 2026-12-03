import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InviteAcceptPage } from './InviteAcceptPage';
import { toast } from 'sonner';
import { portalGet, portalPost } from '@/lib/portal-api';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';

const { googleProps } = vi.hoisted(() => ({ googleProps: vi.fn() }));
vi.mock('@/lib/portal-api', () => ({ portalGet: vi.fn(), portalPost: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/api/client', () => ({ api: { post: vi.fn() }, applyAccessToken: vi.fn() }));
vi.mock('@/lib/reset-session-state', () => ({ resetClientSessionState: vi.fn() }));
vi.mock('@/components/auth/GoogleSignIn', () => ({ GoogleSignIn: (props: Record<string, unknown>) => { googleProps(props); return <div>Google sign-in</div>; } }));
afterEach(() => { cleanup(); useAuthStore.setState({ accessToken: null, user: null } as never); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(portalGet).mockResolvedValue({ email: 'ravi@example.com', roleName: 'SALES', companyName: 'Asha Traders', expiresAt: new Date().toISOString() });
});
function setup() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/invite/accept?token=invite-token-123']}><Routes><Route path="/invite/accept" element={<InviteAcceptPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Accept an invitation', () => {
  it('offers Google first, for the invited email, carrying the invitation', async () => {
    setup();
    expect(await screen.findByText('Google sign-in')).toBeInTheDocument();
    expect(screen.getByText('ravi@example.com', { selector: 'strong' })).toBeInTheDocument();
    expect(googleProps).toHaveBeenCalledWith(expect.objectContaining({ mode: 'signup', start: { purpose: 'invite', inviteToken: 'invite-token-123' } }));
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('keeps setting a password available', async () => {
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Set a password instead' }));
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept and continue' })).toBeInTheDocument();
  });

  it("shows the server's reason when it refuses a common password", async () => {
    const message = 'Password is too common and easy to guess. Choose a longer passphrase that is not a well-known password.';
    vi.mocked(portalPost).mockRejectedValue({ response: { status: 400, data: { error: { code: 'BAD_REQUEST', message } } } });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Set a password instead' }));
    expect(screen.getByText(/common passwords are not allowed/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'qwertyuiop');
    await user.type(screen.getByLabelText('Confirm password'), 'qwertyuiop');
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(portalPost).toHaveBeenCalledWith('/auth/invite/accept', expect.objectContaining({ password: 'qwertyuiop' }));
    expect(toast.error).toHaveBeenCalledWith(message);
  });

  it('signed in as the invited email: one button joins the workspace', async () => {
    useAuthStore.setState({ accessToken: 'tok', user: { id: 'u1', email: 'Ravi@Example.com', role: 'OWNER' } } as never);
    vi.mocked(api.post).mockResolvedValue({ data: { accessToken: 'new', user: {} } });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Join Asha Traders as sales' }));
    expect(api.post).toHaveBeenCalledWith('/auth/invite/join', { token: 'invite-token-123' });
    expect(assign).toHaveBeenCalled();
    expect(screen.queryByText('Google sign-in')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('signed in as someone else: says so and offers no way to accept', async () => {
    useAuthStore.setState({ accessToken: 'tok', user: { id: 'u2', email: 'other@example.com', role: 'OWNER' } } as never);
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('signed in as other@example.com');
    expect(screen.queryByRole('button', { name: /Join/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Google sign-in')).not.toBeInTheDocument();
  });

  it('signing out from the wrong account stays on the invitation', async () => {
    useAuthStore.setState({ accessToken: 'tok', user: { id: 'u2', email: 'other@example.com', role: 'OWNER' } } as never);
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(api.post).toHaveBeenCalledWith('/auth/logout');
    expect(await screen.findByText('Google sign-in')).toBeInTheDocument();
  });

  it('an existing account, signed out: sign in to join, with Google or a password that returns here', async () => {
    vi.mocked(portalGet).mockResolvedValue({ accountExists: true, email: 'ravi@example.com', roleName: 'SALES', companyName: 'Asha Traders', expiresAt: new Date().toISOString() });
    setup();
    expect(await screen.findByText('Google sign-in')).toBeInTheDocument();
    expect(googleProps).toHaveBeenCalledWith(expect.objectContaining({ mode: 'signin', start: { purpose: 'invite', inviteToken: 'invite-token-123' } }));
    expect(screen.getByRole('link', { name: 'Sign in with email and password' })).toHaveAttribute('href', `/login?returnTo=${encodeURIComponent('/invite/accept?token=invite-token-123')}`);
    expect(screen.queryByRole('button', { name: 'Set a password instead' })).not.toBeInTheDocument();
  });

  it('on an Android phone: offers to open the invitation in the app, addressed to that app only', async () => {
    const agent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile');
    setup();
    const link = await screen.findByRole('link', { name: 'Open in the app' });
    const href = link.getAttribute('href') ?? '';
    expect(href.startsWith('intent://invite?token=invite-token-123#Intent;scheme=retailims;package=com.softdigit.retailims;')).toBe(true);
    expect(href).toContain('S.browser_fallback_url=');
    expect(href.endsWith(';end')).toBe(true);
    agent.mockRestore();
  });

  it('elsewhere: no app button', async () => {
    const agent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    setup();
    await screen.findByText('Google sign-in');
    expect(screen.queryByRole('link', { name: 'Open in the app' })).not.toBeInTheDocument();
    agent.mockRestore();
  });
});
