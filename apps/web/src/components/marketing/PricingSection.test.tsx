import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { PricingSection } from './PricingSection';
import { api } from '@/api/client';
import { trackEvent } from '@/lib/analytics';
import { GENERATED_CATALOGUE_2027, type Catalogue } from '@/lib/plan-catalogue';
import { PLAN_CATALOG } from '@/lib/plans';
import { LAUNCH_OFFER_ENDS_AT, activeLaunchOffer, launchOfferText } from '@/lib/launch-offer';
import { mockPublicPlans } from '@/test/public-plans';
import { warmTalkToUsDialog } from '@/test/talk-to-us';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));

const signedOut = { signedIn: false, dashboardHref: null } as const;
const renderPricing = (location: 'landing_pricing' | 'pricing_page' = 'landing_pricing') =>
  render(
    <MemoryRouter>
      <PricingSection session={signedOut} location={location} />
    </MemoryRouter>,
  );
const section = () => document.getElementById('pricing')!;
const card = (name: string) => within(section()).getByRole('article', { name });

beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('which plans the pricing section shows', () => {
  it('shows a skeleton while the catalogue loads: no price, no plan name, no card', () => {
    mockPublicPlans(api, 'pending');
    renderPricing();
    expect(within(section()).getByRole('status')).toHaveTextContent('Loading plans');
    expect(section().textContent).not.toMatch(/₹|Starter|Growth|Pro\b|Plus\b/);
    expect(within(section()).queryByRole('article')).not.toBeInTheDocument();
    expect(within(section()).queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the 2027 plans when the catalogue says its default is 2027', async () => {
    mockPublicPlans(api, '2027');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(within(section()).queryByRole('status')).not.toBeInTheDocument();
    expect(within(section()).queryByRole('radio')).not.toBeInTheDocument();
    expect(card('Starter')).toHaveTextContent('₹2,500 a month, billed annually');
    expect(card('Starter')).toHaveTextContent('₹30,000 a year + GST');
    expect(card('Growth')).toHaveTextContent('₹5,000 a month, billed annually');
    expect(card('Growth')).toHaveTextContent('₹60,000 a year + GST');
    expect(card('Trial')).toHaveTextContent('free for 15 days');
    expect(section()).toHaveTextContent('Prices are in rupees and before GST. 18% GST is added at checkout.');
    expect(section().textContent).not.toMatch(/₹399|₹599/);
  });

  it('shows today’s plans when the catalogue says its default is legacy, whatever the build var says', async () => {
    vi.stubEnv('VITE_LANDING_PRICING', '2027');
    mockPublicPlans(api, 'legacy');
    renderPricing();
    await screen.findByRole('article', { name: 'Pro' });
    expect(card('Pro')).toHaveTextContent(`₹${PLAN_CATALOG.pro.monthlyDisplay}`);
    expect(card('Plus')).toHaveTextContent(`₹${PLAN_CATALOG.plus.monthlyDisplay}`);
    expect(section().textContent).not.toMatch(/₹30,000|₹60,000|Starter|Growth/);
    expect(within(section()).getByRole('radio', { name: /Monthly/ })).toBeInTheDocument();
  });

  it('falls back to today’s plans when the request fails and the build var is not set', async () => {
    mockPublicPlans(api, 'fail');
    renderPricing();
    await screen.findByRole('article', { name: 'Pro' });
    expect(section().textContent).not.toMatch(/Starter|Growth|₹30,000/);
  });

  it('falls back to the 2027 plans when the request fails and the build var says 2027', async () => {
    vi.stubEnv('VITE_LANDING_PRICING', '2027');
    mockPublicPlans(api, 'fail');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(card('Starter')).toHaveTextContent('₹30,000 a year + GST');
  });

  it('treats any other build var value as today’s plans', async () => {
    vi.stubEnv('VITE_LANDING_PRICING', 'yes');
    mockPublicPlans(api, 'fail');
    renderPricing();
    await screen.findByRole('article', { name: 'Pro' });
  });

  it('follows the server’s catalogue, not the checked-in copy, when it answers', async () => {
    const changed: Catalogue = { ...GENERATED_CATALOGUE_2027, plans: GENERATED_CATALOGUE_2027.plans.map((p) => (p.id === 'PRO' ? { ...p, yearlyPaise: 3_600_000, perMonthRupees: 3000 } : p)) };
    mockPublicPlans(api, '2027', changed);
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(card('Starter')).toHaveTextContent('₹3,000 a month, billed annually');
    expect(card('Starter')).toHaveTextContent('₹36,000 a year + GST');
  });
});

describe('the 2027 cards', () => {
  beforeEach(() => mockPublicPlans(api, '2027'));

  it('show limits, what is included and the support promises, and an Enterprise card', async () => {
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(card('Starter')).toHaveTextContent('3 users');
    expect(card('Starter')).toHaveTextContent('10,000 products');
    expect(card('Starter')).toHaveTextContent('Counter billing (POS), e-way bills, GSTR-2B, bank reconciliation and TDS');
    expect(card('Starter')).toHaveTextContent('First reply within 1 working day');
    expect(card('Growth')).toHaveTextContent('50,000 products');
    expect(card('Growth')).toHaveTextContent('First reply within 4 working hours');
    expect(card('Growth')).toHaveTextContent('2 remote training sessions');
    expect(card('Enterprise')).toHaveTextContent('Custom price');
    expect(card('Enterprise')).toHaveTextContent('A written reply-time agreement');
  });

  it('offer Book a demo on every plan, and Talk to us on Enterprise', async () => {
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    for (const name of ['Trial', 'Starter', 'Growth']) {
      expect(within(card(name)).getByRole('button', { name: 'Book a demo' })).toBeInTheDocument();
    }
    expect(within(card('Enterprise')).getByRole('button', { name: 'Talk to us' })).toBeInTheDocument();
  });

  it('lead to sign-up with the plan', async () => {
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(within(card('Trial')).getByRole('link', { name: 'Start 15-day free trial' })).toHaveAttribute('href', '/signup?plan=trial');
    expect(within(card('Starter')).getByRole('link', { name: 'Get Starter' })).toHaveAttribute('href', '/signup?plan=pro&billing=yearly');
    expect(within(card('Growth')).getByRole('link', { name: 'Get Growth' })).toHaveAttribute('href', '/signup?plan=plus&billing=yearly');
  });
});

describe('comparison and support tables', () => {
  it('build their rows from the catalogue: limits, price and the included lists', async () => {
    mockPublicPlans(api, '2027');
    renderPricing();
    const table = await screen.findByRole('table', { name: 'Compare plans' });
    const rows = (label: string) => within(within(table).getByRole('row', { name: new RegExp(`^${label}`) })).getAllByRole('cell');
    const plans = GENERATED_CATALOGUE_2027.plans;
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent).slice(1)).toEqual(plans.map((p) => p.name));
    expect(rows('Users').map((c) => c.textContent)).toEqual(['2', '3', '6']);
    expect(rows('Shops').map((c) => c.textContent)).toEqual(['1', '3', '10']);
    expect(rows('Products').map((c) => c.textContent)).toEqual(['500', '10,000', '50,000']);
    expect(rows('Integrations').map((c) => c.textContent)).toEqual(['1', '1', '3']);
    expect(rows('Price')[1]).toHaveTextContent('₹2,500 a month, billed annually');
    expect(rows('Price')[2]).toHaveTextContent('₹60,000 a year + GST');
    plans.forEach((plan, i) => {
      for (const line of plan.included) expect(rows('Included')[i]).toHaveTextContent(line);
    });
  });

  it('change when the catalogue changes', async () => {
    const changed: Catalogue = { ...GENERATED_CATALOGUE_2027, plans: GENERATED_CATALOGUE_2027.plans.map((p) => (p.id === 'PLUS' ? { ...p, limits: { ...p.limits, maxUsers: 8 } } : p)) };
    mockPublicPlans(api, '2027', changed);
    renderPricing();
    const table = await screen.findByRole('table', { name: 'Compare plans' });
    expect(within(within(table).getByRole('row', { name: /^Users/ })).getAllByRole('cell').map((c) => c.textContent)).toEqual(['2', '3', '8']);
  });

  it('scroll inside their own box on a phone, keep the first column in view and can be reached by keyboard', async () => {
    mockPublicPlans(api, '2027');
    renderPricing();
    const table = await screen.findByRole('table', { name: 'Compare plans' });
    const box = table.closest('[role="region"]')!;
    expect(box).toHaveClass('overflow-x-auto');
    expect(box).toHaveAttribute('tabindex', '0');
    expect(within(table).getByRole('rowheader', { name: 'Users' })).toHaveClass('sticky', 'left-0');
  });

  it('show the support table of the paid plans: hours, first reply, setup, training, migration', async () => {
    mockPublicPlans(api, '2027');
    renderPricing();
    const table = await screen.findByRole('table', { name: 'Support by plan' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent).slice(1)).toEqual(['Starter', 'Growth']);
    expect(table).toHaveTextContent('Monday to Saturday, 10 am to 7 pm, by email and WhatsApp');
    expect(table).toHaveTextContent('First reply within 1 working day');
    expect(table).toHaveTextContent('First reply within 4 working hours');
    expect(table).toHaveTextContent('Data migration as a paid service');
  });

  it('under today’s plans compare Trial, Pro and Plus from the plan list, without the "Priority support" line', async () => {
    mockPublicPlans(api, 'legacy');
    renderPricing();
    const table = await screen.findByRole('table', { name: 'Compare plans' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent).slice(1)).toEqual(['Trial', 'Pro', 'Plus']);
    expect(table).toHaveTextContent('Audit logs + RBAC');
    expect(section().textContent).not.toMatch(/priority support/i);
    expect(within(section()).queryByRole('table', { name: 'Support by plan' })).not.toBeInTheDocument();
  });
});

describe('the launch offer', () => {
  const text = 'Launch offer: pay for 12 months, get 14. First 20 customers, until 31 January 2027. Use code LAUNCH2 at checkout.';

  it('is written as the owner worded it', () => {
    expect(launchOfferText('LAUNCH2')).toBe(text);
  });

  it('shows on the page only when the build has the code and 31 January 2027 (India time) has not passed', async () => {
    mockPublicPlans(api, '2027');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-31T18:00:00Z')); // 23:30 on 31 January in India
    vi.stubEnv('VITE_LAUNCH_OFFER_CODE', 'LAUNCH2');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(section()).toHaveTextContent(text);
  });

  it('is gone from the first moment of 1 February in India', async () => {
    mockPublicPlans(api, '2027');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-31T18:30:00Z')); // 00:00 on 1 February in India
    vi.stubEnv('VITE_LAUNCH_OFFER_CODE', 'LAUNCH2');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(section().textContent).not.toMatch(/Launch offer/);
  });

  it('does not show without a code in the build, even in time', async () => {
    mockPublicPlans(api, '2027');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(section().textContent).not.toMatch(/Launch offer/);
  });

  it('decides on the code and the date alone (a code that is not a coupon code never prints)', () => {
    const before = new Date('2026-12-20T10:00:00Z');
    expect(activeLaunchOffer(before, 'LAUNCH2')).toEqual({ code: 'LAUNCH2' });
    expect(activeLaunchOffer(before, '  LAUNCH2 ')).toEqual({ code: 'LAUNCH2' });
    expect(activeLaunchOffer(before, '')).toBeNull();
    expect(activeLaunchOffer(before, undefined)).toBeNull();
    expect(activeLaunchOffer(before, '<b>x</b>')).toBeNull();
    expect(activeLaunchOffer(new Date(LAUNCH_OFFER_ENDS_AT), 'LAUNCH2')).not.toBeNull();
    expect(activeLaunchOffer(new Date(LAUNCH_OFFER_ENDS_AT + 1), 'LAUNCH2')).toBeNull();
  });

  it('never says places are left', async () => {
    mockPublicPlans(api, '2027');
    vi.stubEnv('VITE_LAUNCH_OFFER_CODE', 'LAUNCH2');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(section().textContent).not.toMatch(/left|remaining|hurry|only \d+ /i);
  });
});

describe('analytics', () => {
  it('sends plan_click with the plan and where it was clicked, and nothing else', async () => {
    const user = userEvent.setup();
    mockPublicPlans(api, '2027');
    renderPricing('pricing_page');
    await screen.findByRole('article', { name: 'Starter' });
    await user.click(within(card('Starter')).getByRole('link', { name: 'Get Starter' }));
    expect(trackEvent).toHaveBeenCalledWith('plan_click', { plan: 'pro', location: 'pricing_page' });
    await user.click(within(card('Trial')).getByRole('link', { name: /Start 15-day free trial/ }));
    expect(trackEvent).toHaveBeenCalledWith('plan_click', { plan: 'trial', location: 'pricing_page' });
  });

  it('sends talk_to_us_open with where the button is when a demo is asked for', async () => {
    const user = userEvent.setup();
    mockPublicPlans(api, '2027');
    renderPricing();
    await screen.findByRole('article', { name: 'Growth' });
    await user.click(within(card('Growth')).getByRole('button', { name: 'Book a demo' }));
    expect(trackEvent).toHaveBeenCalledWith('talk_to_us_open', { source: 'landing_pricing_plus' });
  });

  it('sends whatsapp_click with where the button is, and shows the button only when the number is set', async () => {
    const user = userEvent.setup();
    mockPublicPlans(api, '2027');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    expect(within(section()).queryByRole('link', { name: 'Chat on WhatsApp' })).not.toBeInTheDocument();
    cleanup();

    vi.stubEnv('VITE_SALES_WHATSAPP', '919876543210');
    renderPricing();
    await screen.findByRole('article', { name: 'Starter' });
    const link = within(section()).getByRole('link', { name: 'Chat on WhatsApp' });
    link.addEventListener('click', (event) => event.preventDefault());
    await user.click(link);
    expect(trackEvent).toHaveBeenCalledWith('whatsapp_click', { location: 'landing_pricing' });
  });

  it('does not wait for the catalogue to ask for a demo: the help button is there at once', () => {
    mockPublicPlans(api, 'pending');
    renderPricing();
    expect(within(section()).getByRole('button', { name: 'Book a live demo' })).toBeInTheDocument();
  });
});
