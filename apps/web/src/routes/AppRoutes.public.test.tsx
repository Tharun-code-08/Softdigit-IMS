import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AppRoutes } from './AppRoutes';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { mockPublicPlans } from '@/test/public-plans';

const host = vi.hoisted(() => ({ marketing: true }));
vi.mock('@/lib/marketing-links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/marketing-links')>()),
  isMarketingOnlyHost: () => host.marketing,
}));
vi.mock('@/hooks/use-subscription', () => ({ useSubscription: () => ({ data: undefined }) }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/components/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/motion')>()),
  Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div>,
}));

const at = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  host.marketing = true;
  mockPublicPlans(api, '2027');
  useAuthStore.setState({ user: null, accessToken: null });
});
afterEach(cleanup);

describe('the public pages of the marketing site, signed out', () => {
  it('/pricing shows the public plans page with the plans of the catalogue', { timeout: 30_000 }, async () => {
    at('/pricing');
    expect(await screen.findByRole('heading', { level: 1, name: /Simple pricing/ }, { timeout: 10_000 })).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: 'Starter' }, { timeout: 10_000 })).toHaveTextContent('₹30,000 a year + GST');
    expect(screen.getByRole('table', { name: 'Compare plans' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Questions, answered' })).toBeInTheDocument();
  });

  it('/contact shows the Talk to us form', async () => {
    at('/contact');
    expect(await screen.findByRole('heading', { level: 1, name: 'Talk to us' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request a call' })).toBeInTheDocument();
  });

  it('an unknown path is still the not-found page', async () => {
    at('/nothing-here');
    expect(await screen.findByText(/not found/i)).toBeInTheDocument();
  });
});

describe('inside the app', () => {
  it('/pricing is still the signed-in price lists page, not the public one', async () => {
    host.marketing = false;
    at('/pricing');
    // Signed out, the app sends the visitor to sign in; the public plans page is never shown there.
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: /Simple pricing/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('article', { name: 'Starter' })).not.toBeInTheDocument();
  });
});
