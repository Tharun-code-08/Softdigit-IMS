import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GoogleOnboardingPage, callbackFailureMessage } from './GoogleOnboardingPage';
import { api } from '@/api/client';
import { claimGoogleHandoff, confirmGoogleSignup, finishGoogleSignIn, startGoogleOnboarding } from '@/lib/google-onboarding';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/google-onboarding', () => ({ startGoogleOnboarding: vi.fn(), finishGoogleSignIn: vi.fn(), confirmGoogleSignup: vi.fn(), claimGoogleHandoff: vi.fn() }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, accessToken: null });
});

const snapshot = (next: string) => ({ data: { data: { purpose: 'SIGNUP', next, user: { name: 'Asha Rao', email: 'asha@example.com', picture: null } } } });
function Where() { const l = useLocation(); return <p>at {l.pathname}{l.state ? ' with state' : ''}</p>; }
function setup(path = '/signup/google/continue') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/signup/google" element={<GoogleOnboardingPage />} />
    <Route path="/signup/google/continue" element={<GoogleOnboardingPage />} />
    <Route path="*" element={<Where />} />
  </Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Google continuation page', () => {
  it.each([
    ['/signup/google?plan=plus&billing=yearly', { purpose: 'signup', plan: 'plus', billing: 'yearly', inviteToken: undefined }],
    ['/signup/google?mode=login', { purpose: 'login', plan: undefined, billing: undefined, inviteToken: undefined }],
    ['/signup/google?invite=tok123', { purpose: 'invite', plan: undefined, billing: undefined, inviteToken: 'tok123' }],
  ])('%s starts the redirect flow once with the right purpose', async (path, args) => {
    vi.mocked(startGoogleOnboarding).mockResolvedValue(undefined);
    setup(path);
    await waitFor(() => expect(startGoogleOnboarding).toHaveBeenCalledWith(args));
    expect(startGoogleOnboarding).toHaveBeenCalledTimes(1);
  });

  it('a resolved identity opens the session and goes to the onboarding step', async () => {
    vi.mocked(api.get).mockResolvedValue(snapshot('finish'));
    vi.mocked(finishGoogleSignIn).mockResolvedValue({ kind: 'session', payload: { accessToken: 'a' } });
    vi.mocked(initializeSessionFromAuthResponse).mockImplementation(async () => { useAuthStore.setState({ user: { id: 'u', email: 'e', name: 'n', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PROFILE' } }); return undefined as never; });
    setup();
    // The first navigation in this file also loads the router chunk: allow for a busy machine.
    expect(await screen.findByText('at /welcome/about', {}, { timeout: 5000 })).toBeInTheDocument();
  });

  it('takes over a landing page One Tap first, then continues as usual', async () => {
    const order: string[] = [];
    vi.mocked(claimGoogleHandoff).mockImplementation(async () => { order.push('claim'); });
    vi.mocked(api.get).mockImplementation(async () => { order.push('snapshot'); return snapshot('signup-offer'); });
    setup('/signup/google/continue?handoff=1');
    expect(await screen.findByText('No account yet', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(order).toEqual(['claim', 'snapshot']);
    expect(confirmGoogleSignup).not.toHaveBeenCalled();
  });

  it('a normal continuation (redirect flow) claims nothing', async () => {
    vi.mocked(api.get).mockResolvedValue(snapshot('signup-offer'));
    setup();
    expect(await screen.findByText('No account yet', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(claimGoogleHandoff).not.toHaveBeenCalled();
  });

  it('an account with 2FA on is handed to the authenticator step on the sign-in page', async () => {
    vi.mocked(api.get).mockResolvedValue(snapshot('finish'));
    vi.mocked(finishGoogleSignIn).mockResolvedValue({ kind: 'mfa', challenge: { challengeToken: 'c', email: 'e', expiresAt: new Date().toISOString() } });
    setup();
    expect(await screen.findByText('at /login with state', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
  });

  it('a matching email needs the existing password before Google is linked', async () => {
    vi.mocked(api.get).mockResolvedValue(snapshot('link'));
    vi.mocked(api.post).mockResolvedValue({ data: { ok: true } });
    vi.mocked(finishGoogleSignIn).mockResolvedValue({ kind: 'session', payload: {} });
    const user = setup();
    await user.type(await screen.findByLabelText('Existing account password'), 'existing-pass');
    await user.click(screen.getByRole('button', { name: 'Verify and link' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/onboarding/link', { password: 'existing-pass' }));
    expect(finishGoogleSignIn).toHaveBeenCalled();
  });

  it('a sign-in that found no account offers sign-up instead of creating one', async () => {
    vi.mocked(api.get).mockResolvedValue(snapshot('signup-offer'));
    vi.mocked(confirmGoogleSignup).mockResolvedValue({ kind: 'session', payload: {} });
    const user = setup();
    expect(await screen.findByText(/no account for this Google account yet/i)).toBeInTheDocument();
    expect(confirmGoogleSignup).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(confirmGoogleSignup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['invite-email', 'different email'],
    ['already-member', 'already belongs to a workspace'],
    ['signup-disabled', 'paused'],
    ['whatever', 'invalid, expired or was already used'],
  ])('explains the %s callback error without calling the API', async (code, text) => {
    setup(`/signup/google/continue?error=${code}`);
    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(callbackFailureMessage(code)).toContain(text);
    expect(api.get).not.toHaveBeenCalled();
  });
});
