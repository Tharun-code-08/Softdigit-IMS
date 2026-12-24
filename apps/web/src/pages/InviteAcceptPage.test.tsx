import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InviteAcceptPage } from './InviteAcceptPage';
import { portalGet, portalPost } from '@/lib/portal-api';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';

const { googleProps } = vi.hoisted(() => ({ googleProps: vi.fn() }));
vi.mock('@/lib/portal-api', () => ({ portalGet: vi.fn(), portalPost: vi.fn() }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/api/client', () => ({ api: { post: vi.fn() }, applyAccessToken: vi.fn() }));
vi.mock('@/lib/reset-session-state', () => ({ resetClientSessionState: vi.fn() }));
vi.mock('@/components/auth/GoogleSignIn', () => ({ GoogleSignIn: (props: Record<string, unknown>) => { googleProps(props); return <div>Google sign-in</div>; } }));
afterEach(() => { cleanup(); useAuthStore.setState({ accessToken: null, user: null } as never); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(initializeSessionFromAuthResponse).mockResolvedValue({} as never);
  vi.mocked(portalGet).mockResolvedValue({ email: 'ravi@example.com', roleName: 'SALES', companyName: 'Asha Traders', expiresAt: new Date().toISOString() });
});
const invitation = (roleName: string, accountExists = true) => ({ accountExists, email: 'ravi@example.com', roleName, companyName: 'Asha Traders', expiresAt: new Date().toISOString() });
const signIn = () => useAuthStore.setState({ accessToken: 'tok', user: { id: 'u1', email: 'ravi@example.com', role: 'SALES' } } as never);
/** As the real one: the person is in the store before the server has said who they are. Returns what lets it end. */
function slowSignIn() {
  let finish: () => void = () => undefined;
  vi.mocked(initializeSessionFromAuthResponse).mockImplementation(async () => {
    signIn();
    await new Promise<void>((resolve) => { finish = resolve; });
    return {} as never;
  });
  return () => act(async () => finish());
}
function Elsewhere() {
  const { pathname, search, state } = useLocation();
  return <output data-testid="elsewhere">{pathname + search} {JSON.stringify(state)}</output>;
}
function setup() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/invite/accept?token=invite-token-123']}><Routes><Route path="/invite/accept" element={<InviteAcceptPage />} /><Route path="*" element={<Elsewhere />} /></Routes></MemoryRouter></QueryClientProvider>);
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

  it('a new account: the form stays until the next page opens', async () => {
    vi.mocked(portalPost).mockResolvedValue({ accessToken: 'new', user: {} });
    const finish = slowSignIn();
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Set a password instead' }));
    await user.type(screen.getByLabelText('Password'), 'a long password 1!');
    await user.type(screen.getByLabelText('Confirm password'), 'a long password 1!');
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('tok'));
    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Join/ })).not.toBeInTheDocument();
    await finish();
    expect(await screen.findByTestId('elsewhere')).toHaveTextContent('/products');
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
    expect(screen.getByRole('link', { name: 'Other ways to sign in' })).toHaveAttribute('href', `/login?returnTo=${encodeURIComponent('/invite/accept?token=invite-token-123')}`);
    expect(screen.queryByRole('button', { name: 'Set a password instead' })).not.toBeInTheDocument();
  });

  describe('an existing account that joins with its password', () => {
    const start = async (roleName = 'HR') => {
      vi.mocked(portalGet).mockResolvedValue(invitation(roleName));
      const user = setup();
      await user.click(await screen.findByRole('button', { name: 'Sign in with your password to join' }));
      await user.type(screen.getByLabelText('Password of ravi@example.com'), 'a long password');
      await user.click(screen.getByRole('button', { name: 'Sign in and join' }));
    };

    it('joins first and signs in afterwards', async () => {
      vi.mocked(portalPost).mockResolvedValue({ joined: true });
      vi.mocked(api.post).mockResolvedValue({ data: { data: { accessToken: 'new', user: {} } } });
      vi.mocked(initializeSessionFromAuthResponse).mockImplementation(async () => { useAuthStore.setState({ user: { id: 'u1', email: 'ravi@example.com', role: 'SALES' } } as never); return {} as never; });
      await start();
      expect(await screen.findByTestId('elsewhere')).toHaveTextContent('/sales');
      expect(vi.mocked(portalPost).mock.calls).toEqual([['/auth/invite/join-with-password', { token: 'invite-token-123', password: 'a long password' }]]);
      expect(vi.mocked(api.post).mock.calls).toEqual([['/auth/login', { email: 'ravi@example.com', password: 'a long password' }]]);
      expect(vi.mocked(portalPost).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.post).mock.invocationCallOrder[0]);
    });

    it('hands two-step over to the sign-in page', async () => {
      vi.mocked(portalPost).mockResolvedValue({ joined: true });
      vi.mocked(api.post).mockResolvedValue({ data: { data: { mfaRequired: true, challengeToken: 'c1' } } });
      await start();
      expect(await screen.findByTestId('elsewhere')).toHaveTextContent('/login {"mfaChallenge":{"mfaRequired":true,"challengeToken":"c1"}}');
      expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
    });

    it('stays on the page after a wrong password, and does not sign in', async () => {
      vi.mocked(portalPost).mockRejectedValue(new Error('The email or password is wrong.'));
      await start();
      expect(await screen.findByRole('alert')).toHaveTextContent('The email or password is wrong.');
      expect(api.post).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Sign in and join' })).toBeEnabled();
    });

    it('keeps the form until the next page opens, and offers no second way to join', async () => {
      vi.mocked(portalPost).mockResolvedValue({ joined: true });
      vi.mocked(api.post).mockResolvedValue({ data: { data: { accessToken: 'new', user: {} } } });
      const finish = slowSignIn();
      await start();
      await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('tok'));
      expect(screen.getByRole('button', { name: 'Sign in and join' })).toBeDisabled();
      expect(screen.queryByRole('button', { name: /^Join/ })).not.toBeInTheDocument();
      await finish();
      expect(await screen.findByTestId('elsewhere')).toHaveTextContent('/sales');
    });

    it('says how to go on after choosing a new password', async () => {
      vi.mocked(portalPost).mockRejectedValue(new Error('The email or password is wrong.'));
      await start();
      expect(screen.getByRole('link', { name: 'Forgot password?' }).parentElement).toHaveTextContent('open this invitation from your email again');
    });

    it('goes to the sign-in page when they have joined but the sign-in did not go through', async () => {
      vi.mocked(portalPost).mockResolvedValue({ joined: true });
      vi.mocked(api.post).mockRejectedValue(new Error('no answer'));
      await start();
      expect(await screen.findByTestId('elsewhere')).toHaveTextContent('/login?reason=joined');
      expect(portalPost).toHaveBeenCalledTimes(1);
    });
  });

  describe('somebody who has a login in the company already', () => {
    const refused = { error: { code: 'ALREADY_MEMBER', message: 'This person already has a login in the company.' } };

    it.each([
      ['HR', /^You already have a login in Asha Traders\. .*If you do not have the HR role yet, the Owner can give it to you\.$/],
      ['SALES', /^You already have a login in Asha Traders\. .*The Owner can change your role\.$/],
    ])('is told to use it after typing the password, and led to the sign-in: invited as %s', async (roleName, text) => {
      vi.mocked(portalGet).mockResolvedValue(invitation(roleName));
      vi.mocked(portalPost).mockRejectedValue(Object.assign(new Error(refused.error.message), { data: refused }));
      const user = setup();
      await user.click(await screen.findByRole('button', { name: 'Sign in with your password to join' }));
      await user.type(screen.getByLabelText('Password of ravi@example.com'), 'a long password');
      await user.click(screen.getByRole('button', { name: 'Sign in and join' }));
      const alert = within(await screen.findByRole('alert'));
      expect(alert.getByText(text)).toBeInTheDocument();
      // Not back to the invitation, which would refuse them again.
      expect(alert.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    });

    it('reads the same when they are signed in', async () => {
      signIn();
      vi.mocked(portalGet).mockResolvedValue(invitation('HR'));
      vi.mocked(api.post).mockRejectedValue({ response: { status: 409, data: refused } });
      const user = setup();
      await user.click(await screen.findByRole('button', { name: 'Join Asha Traders as HR' }));
      expect(await screen.findByText(/^You already have a login in Asha Traders\./)).toBeInTheDocument();
    });
  });

  it('names the shop, but not for HR, who works for all of them', async () => {
    vi.mocked(portalGet).mockResolvedValue({ ...invitation('SALES'), shopName: 'Anna Nagar' });
    setup();
    expect(await screen.findByText('Shop: Anna Nagar')).toBeInTheDocument();
    cleanup();
    vi.mocked(portalGet).mockResolvedValue({ ...invitation('HR'), shopName: 'Anna Nagar' });
    setup();
    expect(await screen.findByText('Role: HR')).toBeInTheDocument();
    expect(screen.queryByText(/^Shop:/)).not.toBeInTheDocument();
  });

  it('on an Android phone: an invitation to HR stays on the website', async () => {
    const agent = vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile');
    vi.mocked(portalGet).mockResolvedValue(invitation('HR'));
    setup();
    expect(await screen.findByRole('button', { name: 'Sign in with your password to join' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in the app' })).not.toBeInTheDocument();
    agent.mockRestore();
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
