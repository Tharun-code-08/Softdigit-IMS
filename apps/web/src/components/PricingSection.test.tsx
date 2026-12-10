import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { PricingSection } from './PricingSection';
import { api } from '@/api/client';
import { PLAN_CATALOG } from '@/lib/plans';
import { sendTalkToUsForm, warmTalkToUsDialog } from '@/test/talk-to-us';

vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));
vi.mock('@/hooks/use-razorpay-checkout', () => ({ useRazorpayCheckout: () => ({ checkout: vi.fn(), loading: false }) }));
vi.mock('@/hooks/use-coupon-quotes', () => ({ useCouponQuotes: () => ({ quotes: {}, applied: null, codeFor: () => undefined }) }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));

beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
});
afterEach(cleanup);

const enterprise = () => screen.getByRole('region', { name: 'Enterprise' });

describe('Pricing section: Enterprise', () => {
  it('shows an Enterprise card with a custom yearly price and what is on offer', () => {
    render(<MemoryRouter><PricingSection /></MemoryRouter>);
    const card = enterprise();
    expect(within(card).getByText('Custom, yearly')).toBeInTheDocument();
    for (const line of ['Custom users, shops and SKUs', 'Dedicated onboarding', 'Training and data migration (quoted)', 'A written reply-time agreement', 'Custom integrations, scoped and quoted']) {
      expect(within(card).getByText(line)).toBeInTheDocument();
    }
    expect(within(card).getByRole('button', { name: 'Talk to us' })).toBeInTheDocument();
  });

  it('leaves the Pro and Plus cards as they were', () => {
    render(<MemoryRouter><PricingSection /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: PLAN_CATALOG.pro.name })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: PLAN_CATALOG.plus.name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: PLAN_CATALOG.pro.cta })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: PLAN_CATALOG.plus.cta })).toBeInTheDocument();
  });

  it('on the public pricing, Talk to us opens the form and the request is sent as enterprise_card', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><PricingSection /></MemoryRouter>);
    await user.click(within(enterprise()).getByRole('button', { name: 'Talk to us' }));
    expect(await screen.findByRole('dialog', { name: 'Talk to us' })).toBeInTheDocument();
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'enterprise_card' })));
  });

  it('on the signed-in plan page, the button still works for a customer on the top plan, as pricing_page', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><PricingSection variant="upgrade" currentPlan="PLUS" onPaidUpgrade={vi.fn()} /></MemoryRouter>);
    const button = within(enterprise()).getByRole('button', { name: 'Talk to us' });
    expect(button).toBeEnabled();
    await user.click(button);
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'pricing_page' })));
    expect(await screen.findByText(/Our team will call you within one working day/)).toBeInTheDocument();
  });
});
