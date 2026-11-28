import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { LandingOneTap } from './LandingOneTap';
import { getGoogleConfigOnce, signInForAppHandoff } from '@/lib/google-onboarding';
import { mountGoogleSignIn } from '@/lib/google-identity';
import { isDesktopApp } from '@/platform/desktop';
import { useAuthStore } from '@/store/authStore';

const env = vi.hoisted(() => ({ marketing: false, hint: false }));
vi.mock('@/lib/google-onboarding', () => ({ getGoogleConfigOnce: vi.fn(), signInForAppHandoff: vi.fn(), GOOGLE_HANDOFF_PATH: '/signup/google/continue?handoff=1' }));
vi.mock('@/lib/google-identity', () => ({ mountGoogleSignIn: vi.fn() }));
vi.mock('@/platform/desktop', () => ({ isDesktopApp: vi.fn(() => false) }));
vi.mock('@/lib/marketing-links', () => ({ isMarketingOnlyHost: () => env.marketing, appOrigin: () => 'https://app.example.test' }));
vi.mock('@/lib/signed-in-hint', () => ({ hasSignedInHint: () => env.hint }));
afterEach(cleanup);

let credential: (token: string) => void = () => undefined;
const assign = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  env.marketing = true;
  env.hint = false;
  useAuthStore.setState({ user: null, accessToken: null });
  vi.mocked(isDesktopApp).mockReturnValue(false);
  vi.mocked(getGoogleConfigOnce).mockResolvedValue({ available: true, oneTap: { clientId: 'client.apps.googleusercontent.com', nonce: 'n1' } });
  vi.mocked(mountGoogleSignIn).mockImplementation(async (args) => { credential = args.onCredential; return () => undefined; });
  vi.mocked(signInForAppHandoff).mockResolvedValue(undefined);
  vi.stubGlobal('location', { ...window.location, assign });
});
afterEach(() => vi.unstubAllGlobals());

describe('One Tap on the landing page', () => {
  it('shows only Google\'s prompt (no button) to a signed-out visitor', async () => {
    render(<LandingOneTap />);
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalledTimes(1));
    const args = vi.mocked(mountGoogleSignIn).mock.calls[0][0];
    expect(args).toMatchObject({ clientId: 'client.apps.googleusercontent.com', nonce: 'n1', context: 'signin' });
    expect(args.button).toBeUndefined();
  });

  it('after a tap, hands the sign-in to the app domain and goes to its continuation page', async () => {
    render(<LandingOneTap />);
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    credential('google-id-token');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://app.example.test/signup/google/continue?handoff=1'));
    expect(signInForAppHandoff).toHaveBeenCalledWith('google-id-token');
  });

  it('stays on the page quietly when the handoff fails', async () => {
    vi.mocked(signInForAppHandoff).mockRejectedValue(new Error('nope'));
    render(<LandingOneTap />);
    await waitFor(() => expect(mountGoogleSignIn).toHaveBeenCalled());
    credential('google-id-token');
    await waitFor(() => expect(signInForAppHandoff).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    ['already signed in', () => { env.hint = true; }],
    ['in the desktop app', () => { vi.mocked(isDesktopApp).mockReturnValue(true); }],
  ])('does nothing when %s', async (_label, arrange) => {
    arrange();
    render(<LandingOneTap />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getGoogleConfigOnce).not.toHaveBeenCalled();
    expect(mountGoogleSignIn).not.toHaveBeenCalled();
  });

  it('does nothing when the server offers no One Tap', async () => {
    vi.mocked(getGoogleConfigOnce).mockResolvedValue({ available: false, oneTap: null });
    render(<LandingOneTap />);
    await waitFor(() => expect(getGoogleConfigOnce).toHaveBeenCalled());
    expect(mountGoogleSignIn).not.toHaveBeenCalled();
  });
});
