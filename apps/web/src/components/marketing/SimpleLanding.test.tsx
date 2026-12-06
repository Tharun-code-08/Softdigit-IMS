import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { SimpleLanding } from './SimpleLanding';
import { PLAN_CATALOG, planPrice } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
// The scroll-reveal animation needs browser APIs jsdom lacks; render its children directly.
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));

const owner = { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };

const renderLanding = () => render(<MemoryRouter><SimpleLanding /></MemoryRouter>);

beforeEach(() => useAuthStore.setState({ user: null, accessToken: null }));
afterEach(cleanup);

describe('SimpleLanding', () => {
  it('says what it is in one line and offers a free start and sign-in', () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 1, name: /Stock, billing and GST\.\s*One simple app\./ })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    const starts = screen.getAllByRole('link', { name: /^Start free$/ });
    expect(starts.length).toBeGreaterThan(0);
    starts.forEach((link) => expect(link).toHaveAttribute('href', '/signup?plan=trial'));
  });

  it('runs the sections in order: hero, GST, flow, features, pricing, FAQ, final ask', () => {
    renderLanding();
    const ids = ['hero-heading', 'gst-heading', 'flow-heading', 'features-heading', 'pricing-heading', 'faq-heading', 'final-heading'];
    const headings = ids.map((id) => document.getElementById(id)!);
    headings.forEach((h) => expect(h).toBeInTheDocument());
    for (let i = 1; i < headings.length; i += 1) {
      expect(headings[i - 1].compareDocumentPosition(headings[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('switches the GST tab to show that part of GST', () => {
    renderLanding();
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Save every GSTIN once');
    fireEvent.click(screen.getByRole('tab', { name: /E-way bills/i }));
    expect(screen.getByRole('tab', { name: /E-way bills/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('E-way bills from the invoice');
  });

  it('shows the three plans with prices from the plan list, each leading to sign-up', () => {
    renderLanding();
    const pricing = document.getElementById('pricing')!;
    expect(pricing).toHaveTextContent(`₹${PLAN_CATALOG.pro.monthlyDisplay}`);
    expect(pricing).toHaveTextContent(`₹${PLAN_CATALOG.plus.monthlyDisplay}`);
    expect(within(pricing).getByRole('link', { name: /Choose Pro/ })).toHaveAttribute('href', '/signup?plan=pro&billing=monthly');
    expect(within(pricing).getByRole('link', { name: /Choose Plus/ })).toHaveAttribute('href', '/signup?plan=plus&billing=monthly');
    fireEvent.click(within(pricing).getByRole('radio', { name: /Yearly/ }));
    expect(pricing).toHaveTextContent(`₹${planPrice('pro', 'yearly')}`);
    expect(within(pricing).getByRole('link', { name: /Choose Pro/ })).toHaveAttribute('href', '/signup?plan=pro&billing=yearly');
  });

  it('answers the price question with the prices from the plan list', () => {
    renderLanding();
    const answer = screen.getByText(/How much does it cost\?/).closest('details')!;
    expect(answer).toHaveTextContent(`₹${PLAN_CATALOG.pro.monthlyDisplay} a month`);
    expect(answer).toHaveTextContent(`₹${PLAN_CATALOG.plus.monthlyDisplay} a month`);
  });

  it('signed in: one way back into the app instead of sign-in and trial links', () => {
    useAuthStore.setState({ user: owner as never, accessToken: 'token' });
    renderLanding();
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Go to Dashboard' }).length).toBeGreaterThan(1);
    expect(screen.queryByText(/No card needed/)).not.toBeInTheDocument();
  });
});
