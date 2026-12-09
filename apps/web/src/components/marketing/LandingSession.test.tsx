import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MarketingHeader } from './MarketingHeader';
import { MarketingFooter } from './MarketingFooter';
import { useAuthStore } from '@/store/authStore';

const env = vi.hoisted(() => ({ marketing: false, hint: false }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/lib/marketing-links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketing-links')>()),
  isMarketingOnlyHost: () => env.marketing,
  appOrigin: () => 'https://app.softdigitconsulting.com',
}));
vi.mock('@/lib/signed-in-hint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/signed-in-hint')>()),
  hasSignedInHint: () => env.hint,
}));

const owner = { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };

// The header and footer the policy pages share. The landing page has its own (see SimpleLanding.test).
function renderLanding() {
  return render(<MemoryRouter><MarketingHeader /><MarketingFooter /></MemoryRouter>);
}

beforeEach(() => {
  env.marketing = false;
  env.hint = false;
  useAuthStore.setState({ user: null, accessToken: null });
});
afterEach(cleanup);

describe('landing page for a signed-in visitor', () => {
  it('signed out: sign-in and trial links as before', () => {
    renderLanding();
    const header = screen.getByRole('banner');
    expect(within(header).getAllByRole('link', { name: 'Sign in to SoftdigitIMS' }).length).toBeGreaterThan(0);
    expect(within(header).getAllByRole('link', { name: 'Try now for Free' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Go to Dashboard' })).not.toBeInTheDocument();
  });

  it("signed in on this host: Go to Dashboard to the person's home page, no trial link in the header", () => {
    useAuthStore.setState({ user: owner as never, accessToken: 'token' });
    renderLanding();
    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('link', { name: 'Try now for Free' })).not.toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'Sign in to SoftdigitIMS' })).not.toBeInTheDocument();
    const dashboards = screen.getAllByRole('link', { name: 'Go to Dashboard' });
    // Header (desktop and mobile menu) and footer.
    expect(dashboards).toHaveLength(3);
    for (const link of dashboards) expect(link).toHaveAttribute('href', '/dashboard');
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it("on the marketing domain the app's hint cookie decides, and the link opens the app", () => {
    env.marketing = true;
    env.hint = true;
    renderLanding();
    const dashboards = screen.getAllByRole('link', { name: 'Go to Dashboard' });
    expect(dashboards).toHaveLength(3);
    for (const link of dashboards) expect(link).toHaveAttribute('href', 'https://app.softdigitconsulting.com/');
  });

  it('on the marketing domain without the hint the visitor is treated as signed out', () => {
    env.marketing = true;
    useAuthStore.setState({ user: owner as never, accessToken: 'token' });
    renderLanding();
    expect(screen.queryByRole('link', { name: 'Go to Dashboard' })).not.toBeInTheDocument();
  });
});
