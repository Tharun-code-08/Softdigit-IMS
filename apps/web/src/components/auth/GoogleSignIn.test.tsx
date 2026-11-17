import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GoogleSignIn } from './GoogleSignIn';
import { confirmGoogleSignup, getGoogleConfigOnce, signInWithCredential, startGoogleOnboarding } from '@/lib/google-onboarding';
import { mountGoogleSignIn } from '@/lib/google-identity';
import { initializeSessionFromAuthResponse } from '@/lib/session';
import { isDesktopApp } from '@/platform/desktop';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/lib/google-onboarding', () => ({ getGoogleConfigOnce: vi.fn(), signInWithCredential: vi.fn(), startGoogleOnboarding: vi.fn(), confirmGoogleSignup: vi.fn() }));
vi.mock('@/lib/google-identity', () => ({ mountGoogleSignIn: vi.fn() }));
vi.mock('@/lib/session', () => ({ initializeSessionFromAuthResponse: vi.fn() }));
vi.mock('@/platform/desktop', () => ({ isDesktopApp: vi.fn(() => false), openExternal: vi.fn(), publicAppOrigin: () => 'https://app.example.test' }));
afterEach(cleanup);

let credential: (token: string) => void = () => undefined;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isDesktopApp).mockReturnValue(false);
  vi.mocked(getGoogleConfigOnce).mockResolvedValue({ available: true, oneTap: { clientId: 'client.apps.googleusercontent.com', nonce: 'n1' } });
  vi.mocked(mountGoogleSignIn).mockImplementation(async (args) => { credential = args.onCredential; return () => undefined; });
  useAuthStore.setState({ user: null });
});

const onMfa = vi.fn();
function setup(mode: 'signin' | 'signup' = 'signin', start?: Record<string, unknown>) {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/login']}><Routes>
    <Route path="/login" element={<GoogleSignIn mode={mode} start={start} onMfa={onMfa} destination={() => '/dashboard'} />} />
    <Route path="/welcome/about" element={<p>About you</p>} />
    <Route path="/dashboard" element={<p>Dashboard</p>} />
    <Route path="/signup/google/continue" element={<p>Continue page</p>} />
  </Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Continue with Google', () => {
  it('mounts One Tap and the button with the server nonce', async () => {
    setup('signup');
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'client.apps.googleusercontent.com', nonce: 'n1', context: 'signup' })));
  });

  it('sends the credential with the purpose and preselection; a new sign-up lands on About you', async () => {
    vi.mocked(signInWithCredential).mockResolvedValue({ kind: 'session', payload: { accessToken: 'a' } });
    vi.mocked(initializeSessionFromAuthResponse).mockImplementation(async () => { useAuthStore.setState({ user: { id: 'u', email: 'e', name: 'n', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PROFILE' } }); return undefined as never; });
    setup('signup', { plan: 'pro', billing: 'yearly' });
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    await act(async () => credential('id-token'));
    expect(signInWithCredential).toHaveBeenCalledWith('id-token', { plan: 'pro', billing: 'yearly', purpose: 'signup' });
    expect(await screen.findByText('About you')).toBeInTheDocument();
  });

  it('an existing finished account goes to the page’s destination', async () => {
    vi.mocked(signInWithCredential).mockResolvedValue({ kind: 'session', payload: {} });
    vi.mocked(initializeSessionFromAuthResponse).mockImplementation(async () => { useAuthStore.setState({ user: { id: 'u', email: 'e', name: 'n', role: 'OWNER', shopId: 's', permissions: [], onboardingStage: 'DONE' } }); return undefined as never; });
    setup();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    await act(async () => credential('id-token'));
    expect(signInWithCredential).toHaveBeenCalledWith('id-token', { purpose: 'login' });
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('2FA accounts continue with the authenticator step', async () => {
    const challenge = { challengeToken: 'c', email: 'e', expiresAt: 'x' };
    vi.mocked(signInWithCredential).mockResolvedValue({ kind: 'mfa', challenge });
    setup();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    await act(async () => credential('id-token'));
    expect(onMfa).toHaveBeenCalledWith(challenge);
    expect(initializeSessionFromAuthResponse).not.toHaveBeenCalled();
  });

  it('signing in with no account offers sign-up and never creates one by itself', async () => {
    vi.mocked(signInWithCredential).mockResolvedValue({ kind: 'next', next: 'signup-offer' });
    vi.mocked(confirmGoogleSignup).mockResolvedValue({ kind: 'session', payload: {} });
    const user = setup();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    await act(async () => credential('id-token'));
    expect(await screen.findByText('No account for this Google account yet.')).toBeInTheDocument();
    expect(confirmGoogleSignup).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(confirmGoogleSignup).toHaveBeenCalledTimes(1);
  });

  it('a matching email goes to the continuation page to prove the existing password', async () => {
    vi.mocked(signInWithCredential).mockResolvedValue({ kind: 'next', next: 'link' });
    setup();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    await act(async () => credential('id-token'));
    expect(await screen.findByText('Continue page')).toBeInTheDocument();
  });

  it('after a failed attempt, sets Google up again with a fresh nonce', async () => {
    vi.mocked(signInWithCredential).mockRejectedValue({ response: { data: { error: { message: 'This Google sign-in was already used. Start again.' } } } });
    setup();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalledTimes(1));
    await act(async () => credential('id-token'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalledTimes(2));
    expect(getGoogleConfigOnce).toHaveBeenCalledTimes(2);
  });

  it('falls back to the redirect flow when Google’s script cannot load', async () => {
    vi.mocked(mountGoogleSignIn).mockRejectedValue(new Error('blocked'));
    vi.mocked(startGoogleOnboarding).mockResolvedValue(undefined);
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Continue with Google' }));
    expect(startGoogleOnboarding).toHaveBeenCalledWith({ purpose: 'login' });
  });

  it('says so when Google sign-in is not configured', async () => {
    vi.mocked(getGoogleConfigOnce).mockResolvedValue({ available: false, oneTap: null });
    setup();
    expect(await screen.findByText(/not available right now/)).toBeInTheDocument();
  });

  it('the desktop app sends new accounts to the website instead', () => {
    vi.mocked(isDesktopApp).mockReturnValue(true);
    setup('signup');
    expect(screen.getByRole('button', { name: 'Open the website' })).toBeInTheDocument();
    expect(getGoogleConfigOnce).not.toHaveBeenCalled();
  });
});
