import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { SimpleLanding } from './SimpleLanding';
import { PLAN_CATALOG, planPrice } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/api/client';
import { sendTalkToUsForm, warmTalkToUsDialog } from '@/test/talk-to-us';

vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
// The scroll-reveal animation needs browser APIs jsdom lacks; render its children directly.
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));

const owner = { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };

const renderLanding = () => render(<MemoryRouter><SimpleLanding /></MemoryRouter>);

beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
  useAuthStore.setState({ user: null, accessToken: null });
});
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

  it('shows an Enterprise card under the plans; Talk to us opens the form and is sent as enterprise_card', async () => {
    const user = userEvent.setup();
    renderLanding();
    const pricing = document.getElementById('pricing')!;
    expect(within(pricing).getByRole('heading', { name: 'Enterprise' })).toBeInTheDocument();
    expect(pricing).toHaveTextContent('Custom, yearly');
    expect(pricing).toHaveTextContent('A written reply-time agreement');
    await user.click(within(pricing).getByRole('button', { name: 'Talk to us' }));
    expect(await screen.findByRole('dialog', { name: 'Talk to us' })).toBeInTheDocument();
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'enterprise_card' })));
  });

  it('offers a Book a demo button next to the hero buttons, sent as demo_button', async () => {
    const user = userEvent.setup();
    renderLanding();
    const hero = document.getElementById('hero-heading')!.closest('section')!;
    await user.click(within(hero).getByRole('button', { name: 'Book a demo' }));
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'demo_button' })));
  });

  it('links to the contact page from the footer', () => {
    renderLanding();
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact');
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
    expect(screen.queryByRole('button', { name: 'Book a demo' })).not.toBeInTheDocument();
  });
});
