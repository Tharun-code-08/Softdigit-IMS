import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AccountSecurityBanner } from './AccountSecurityBanner';
import { SettingsGoogleCard } from './settings/SettingsGoogleCard';
import { startGoogleLink, useAccountSecurity, type AccountSecurity } from '@/lib/account-security';
import { isDesktopApp } from '@/platform/desktop';
import { useAuthStore } from '@/store/authStore';

const { invalidate } = vi.hoisted(() => ({ invalidate: vi.fn() }));
vi.mock('@/lib/account-security', () => ({ useAccountSecurity: vi.fn(), startGoogleLink: vi.fn(), ACCOUNT_SECURITY_KEY: ['account-security'] }));
vi.mock('@/platform/desktop', () => ({ isDesktopApp: vi.fn(() => false) }));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQueryClient: () => ({ invalidateQueries: invalidate }) }));
afterEach(cleanup);

const security = (overrides: Partial<AccountSecurity> = {}) => ({ data: { mfaEnabled: false, mfaRecommended: true, googleConnected: false, googleEmail: null, ...overrides }, isLoading: false }) as never;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(isDesktopApp).mockReturnValue(false);
  useAuthStore.setState({ user: { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: 's', permissions: [], onboardingStage: 'DONE' } });
});
const banner = () => render(<MemoryRouter><AccountSecurityBanner /></MemoryRouter>);

describe('Account security banner', () => {
  it('recommends two-step verification first to owners without it', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security());
    banner();
    expect(screen.getByText(/two-step verification/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn it on' })).toHaveAttribute('href', '/settings?tab=profile');
  });

  it('then suggests connecting Google to password-only accounts', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security({ mfaEnabled: true }));
    banner();
    expect(screen.getByRole('link', { name: 'Connect Google' })).toBeInTheDocument();
  });

  it('shows nothing when both are done', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security({ mfaEnabled: true, googleConnected: true }));
    const { container } = banner();
    expect(container).toBeEmptyDOMElement();
  });

  it('dismissing hides it and keeps it hidden for this user', async () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security({ mfaRecommended: false }));
    const user = userEvent.setup();
    banner();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Sign in faster with Google/)).not.toBeInTheDocument();
    cleanup();
    banner();
    expect(screen.queryByText(/Sign in faster with Google/)).not.toBeInTheDocument();
  });

  it('does not suggest Google on the desktop app', () => {
    vi.mocked(isDesktopApp).mockReturnValue(true);
    vi.mocked(useAccountSecurity).mockReturnValue(security({ mfaRecommended: false }));
    const { container } = banner();
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Settings: Google sign-in card', () => {
  const card = (path = '/settings?tab=profile') => render(<MemoryRouter initialEntries={[path]}><SettingsGoogleCard /></MemoryRouter>);

  it('starts connecting Google', async () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security());
    vi.mocked(startGoogleLink).mockResolvedValue(undefined);
    const user = userEvent.setup();
    card();
    await user.click(screen.getByRole('button', { name: 'Connect Google' }));
    expect(startGoogleLink).toHaveBeenCalledTimes(1);
  });

  it('shows the connected account', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security({ googleConnected: true, googleEmail: 'o@gmail.com' }));
    card();
    expect(screen.getByText('o@gmail.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect Google' })).not.toBeInTheDocument();
  });

  it('reports the result when Google sends the person back', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security({ googleConnected: true, googleEmail: 'o@gmail.com' }));
    card('/settings?tab=profile&google=linked');
    expect(screen.getByRole('status')).toHaveTextContent('Google is connected');
    expect(invalidate).toHaveBeenCalled();
  });

  it('explains a Google account that belongs to someone else', () => {
    vi.mocked(useAccountSecurity).mockReturnValue(security());
    card('/settings?tab=profile&error=subject-taken');
    expect(screen.getByRole('alert')).toHaveTextContent('already connected to another user');
  });
});
