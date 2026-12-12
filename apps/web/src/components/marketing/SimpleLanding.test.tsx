import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { SimpleLanding } from './SimpleLanding';
import { PLAN_CATALOG, planPrice } from '@/lib/plans';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/api/client';
import { trackEvent } from '@/lib/analytics';
import { mockPublicPlans } from '@/test/public-plans';
import { sendTalkToUsForm, warmTalkToUsDialog } from '@/test/talk-to-us';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
// The scroll-reveal animation needs browser APIs jsdom lacks; render its children directly.
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));

const owner = { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };

const renderLanding = () => render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
const pricingSection = () => document.getElementById('pricing')!;
/** The cards are drawn once the plan catalogue has answered. */
const cardsReady = () => waitFor(() => expect(within(pricingSection()).getByRole('heading', { name: 'Enterprise' })).toBeInTheDocument());

beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
  mockPublicPlans(api, '2027');
  useAuthStore.setState({ user: null, accessToken: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('SimpleLanding', () => {
  it('says what it is in one line, with a free trial start, a demo and sign-in', async () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 1, name: /One platform for stock, sales,\s*purchases and accounts\./ })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    const hero = document.getElementById('hero-heading')!.closest('section')!;
    expect(within(hero).getByRole('button', { name: 'Book a live demo' })).toBeInTheDocument();
    const start = await within(hero).findByRole('link', { name: 'Start 15-day free trial' });
    expect(start).toHaveAttribute('href', '/signup?plan=trial');
    expect(hero).toHaveTextContent('15-day free trial, no card needed');
  });

  it('names no trial length until the plans are known, then the length of the plans that apply', async () => {
    mockPublicPlans(api, 'pending');
    renderLanding();
    const hero = document.getElementById('hero-heading')!.closest('section')!;
    expect(within(hero).getByRole('link', { name: 'Start free trial' })).toBeInTheDocument();
    expect(hero).toHaveTextContent('Free trial, no card needed');
    cleanup();

    mockPublicPlans(api, 'legacy');
    renderLanding();
    expect(await screen.findAllByRole('link', { name: 'Start 7-day free trial' })).not.toHaveLength(0);
  });

  it('runs the sections in order: hero, problems, what it does, GST, flow, who, security, pricing, FAQ, final ask', () => {
    renderLanding();
    const ids = ['hero-heading', 'problems-heading', 'features-heading', 'gst-heading', 'flow-heading', 'who-heading', 'security-heading', 'pricing-heading', 'faq-heading', 'final-heading'];
    const headings = ids.map((id) => document.getElementById(id)!);
    headings.forEach((h) => expect(h).toBeInTheDocument());
    for (let i = 1; i < headings.length; i += 1) {
      expect(headings[i - 1].compareDocumentPosition(headings[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // One h1, and every other section heading is an h2.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    ids.slice(1).forEach((id) => expect(document.getElementById(id)!.tagName).toBe('H2'));
  });

  it('lists the four problems and the eight areas of the product', () => {
    renderLanding();
    const problems = document.getElementById('problems-heading')!.closest('section')!;
    for (const title of ['Stock that does not match', 'The same entry, typed again and again', 'Reports that arrive late', 'Branches that do not talk to each other']) {
      expect(within(problems).getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
    }
    const features = document.getElementById('features')!;
    for (const title of ['Inventory', 'Counter (POS)', 'Purchasing', 'Sales', 'Accounts', 'GST work', 'Reports', 'Integrations']) {
      expect(within(features).getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
    }
  });

  it('names who it is for, and covers manufacturers for stock, purchasing and warehouse work only', () => {
    renderLanding();
    const who = document.getElementById('who')!;
    for (const title of ['Retail chains', 'Wholesalers and distributors', 'Single shops moving off Tally or Excel', 'Warehouses']) {
      expect(within(who).getByRole('heading', { name: title })).toBeInTheDocument();
    }
    expect(who).toHaveTextContent(/Manufacturers: .*stock, purchasing and warehouse side.*does not plan or track production/);
  });

  it('describes each product picture for screen readers', () => {
    renderLanding();
    const pictures = screen.getAllByRole('img').filter((el) => el.tagName === 'FIGURE');
    expect(pictures.length).toBeGreaterThanOrEqual(5);
    for (const picture of pictures) expect(picture).toHaveAccessibleName(/Sample .*made up\./);
  });

  it('switches the GST tab to show that part of GST, and names the plans on the e-way bill tab', async () => {
    renderLanding();
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveTextContent('Save every GSTIN once');
    fireEvent.click(screen.getByRole('tab', { name: /E-way bills/i }));
    expect(screen.getByRole('tab', { name: /E-way bills/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('E-way bills from the invoice');
    await waitFor(() => expect(screen.getByRole('tabpanel')).toHaveTextContent('Included with Starter and Growth'));
  });

  it('under today’s plans the pricing section shows Trial, Pro and Plus by month or year, plus Enterprise, each leading to sign-up', async () => {
    mockPublicPlans(api, 'legacy');
    renderLanding();
    await cardsReady();
    const pricing = pricingSection();
    expect(pricing).toHaveTextContent(`₹${PLAN_CATALOG.pro.monthlyDisplay}`);
    expect(pricing).toHaveTextContent(`₹${PLAN_CATALOG.plus.monthlyDisplay}`);
    expect(within(pricing).getByRole('link', { name: /Choose Pro/ })).toHaveAttribute('href', '/signup?plan=pro&billing=monthly');
    expect(within(pricing).getByRole('link', { name: /Choose Plus/ })).toHaveAttribute('href', '/signup?plan=plus&billing=monthly');
    fireEvent.click(within(pricing).getByRole('radio', { name: /Yearly/ }));
    expect(pricing).toHaveTextContent(`₹${planPrice('pro', 'yearly')}`);
    expect(within(pricing).getByRole('link', { name: /Choose Pro/ })).toHaveAttribute('href', '/signup?plan=pro&billing=yearly');
    expect(pricing).toHaveTextContent('Custom, yearly');
  });

  it('Enterprise: Talk to us opens the form and is sent as enterprise_card', async () => {
    const user = userEvent.setup();
    renderLanding();
    await cardsReady();
    const pricing = pricingSection();
    expect(pricing).toHaveTextContent('A written reply-time agreement');
    await user.click(within(pricing).getByRole('button', { name: 'Talk to us' }));
    expect(await screen.findByRole('dialog', { name: 'Talk to us' })).toBeInTheDocument();
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'enterprise_card' })));
  });

  it('the hero demo button sends the request as demo_button (the API takes no other demo source) and tags the events hero_demo', async () => {
    const user = userEvent.setup();
    renderLanding();
    const hero = document.getElementById('hero-heading')!.closest('section')!;
    await user.click(within(hero).getByRole('button', { name: 'Book a live demo' }));
    expect(trackEvent).toHaveBeenCalledWith('talk_to_us_open', { source: 'hero_demo' });
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'demo_button' })));
    expect(trackEvent).toHaveBeenCalledWith('talk_to_us_submit', { source: 'hero_demo' });
  });

  it('links to the contact page from the footer', () => {
    renderLanding();
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact');
  });

  it('answers the price question with the prices of the plans that apply', async () => {
    mockPublicPlans(api, 'legacy');
    renderLanding();
    const answer = screen.getByText(/How much does it cost\?/).closest('details')!;
    expect(answer).not.toHaveTextContent('₹');
    await waitFor(() => expect(answer).toHaveTextContent(`₹${PLAN_CATALOG.pro.monthlyDisplay} a month`));
    expect(answer).toHaveTextContent(`₹${PLAN_CATALOG.plus.monthlyDisplay} a month`);
    cleanup();

    mockPublicPlans(api, '2027');
    renderLanding();
    const next = screen.getByText(/How much does it cost\?/).closest('details')!;
    await waitFor(() => expect(next).toHaveTextContent('Starter is ₹30,000 a year'));
    expect(next).toHaveTextContent('Growth is ₹60,000 a year');
    expect(next).toHaveTextContent('plus 18% GST');
  });

  it('signed in: one way back into the app instead of sign-in and trial links', async () => {
    useAuthStore.setState({ user: owner as never, accessToken: 'token' });
    renderLanding();
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Go to Dashboard' }).length).toBeGreaterThan(1);
    expect(screen.queryByText(/no card needed/i, { selector: 'p.inline-flex' })).not.toBeInTheDocument();
    const hero = document.getElementById('hero-heading')!.closest('section')!;
    expect(within(hero).queryByRole('button', { name: /Book a live demo/ })).not.toBeInTheDocument();
  });
});
