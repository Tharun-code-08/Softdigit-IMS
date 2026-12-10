import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ChoosePlanPage } from './ChoosePlanPage';
import { api } from '@/api/client';
import { resetPublicPlans } from '@/hooks/use-plan-catalogue';
import { GENERATED_CATALOGUE_2027 } from '@/lib/plan-catalogue';
import { useAuthStore } from '@/store/authStore';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/session', () => ({ refreshCurrentUser: vi.fn() }));
vi.mock('@/hooks/use-razorpay-checkout', () => ({ useRazorpayCheckout: () => ({ checkout, loading: false }) }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
afterEach(cleanup);

const snapshot = (overrides: Record<string, unknown> = {}) => ({ data: { data: { stage: 'PLAN', firstName: 'Asha', trial: { available: true, testMode: true, eligible: true }, preselect: null, pendingCheckout: null, ...overrides } } });
const publicPlans = (defaultVersion: 'legacy' | '2027') => ({ data: { data: { defaultVersion, catalogues: { legacy: { ...GENERATED_CATALOGUE_2027, version: 'legacy', trialDays: 7 }, '2027': GENERATED_CATALOGUE_2027 } } } });

function answer(options: { plans?: 'legacy' | '2027' | 'fail'; plan?: ReturnType<typeof snapshot> } = {}) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/public/plans') {
      if (options.plans === 'fail') throw new Error('offline');
      return publicPlans(options.plans ?? '2027');
    }
    return options.plan ?? snapshot();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetPublicPlans();
  answer();
  vi.mocked(api.post).mockResolvedValue({ data: { data: {} } });
  useAuthStore.setState({ user: { id: 'u', email: 'asha@example.com', name: 'Asha Rao', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PLAN' } });
});

function setup() {
  render(<MemoryRouter initialEntries={['/welcome/plan']}><Routes><Route path="/welcome/plan" element={<ChoosePlanPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} /></Routes></MemoryRouter>);
  return userEvent.setup();
}
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;
const plansRequested = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === '/public/plans').length;

describe('Choose a plan under the 2027 plans', () => {
  it('shows Trial, Starter and Growth with the yearly price and what the catalogue lists, and no monthly choice', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Growth' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pro' })).not.toBeInTheDocument();
    expect(card('Starter')).toHaveTextContent('₹2,500 a month, billed annually');
    expect(within(card('Starter')).getByText('₹30,000 a year + GST (18% GST)')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('₹60,000 a year + GST (18% GST)')).toBeInTheDocument();
    expect(within(card('Starter')).getByText('3 users, 3 shops, 10,000 products')).toBeInTheDocument();
    expect(within(card('Starter')).getByText('First reply within 1 working day')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('First reply within 4 working hours')).toBeInTheDocument();
    expect(within(card('Free trial')).getByText('2 users, 1 shop, 500 products, 1 integration')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Billing period' })).not.toBeInTheDocument();
    expect(screen.getByText('Start free for 15 days, or go straight to Starter or Growth. Change or cancel any time.')).toBeInTheDocument();
    expect(card('Free trial')).toHaveTextContent('for 15 days');
    expect(document.body).not.toHaveTextContent(/priority support/i);
  });

  it('keeps the Enterprise card', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Starter' });
    expect(within(card('Enterprise')).getByText('Custom, yearly')).toBeInTheDocument();
    expect(within(card('Enterprise')).getByRole('button', { name: 'Talk to us' })).toBeInTheDocument();
  });

  it('asks the plan step first and the public catalogue after it', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Starter' });
    const urls = vi.mocked(api.get).mock.calls.map(([url]) => url);
    expect(urls.indexOf('/welcome/plan')).toBeLessThan(urls.indexOf('/public/plans'));
    expect(plansRequested()).toBe(1);
  });

  it('buys the yearly plan with no billingDetails when none were filled in, even when a monthly plan was preselected', async () => {
    answer({ plan: snapshot({ preselect: { plan: 'pro', billing: 'monthly' } }) });
    checkout.mockResolvedValue(undefined);
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(within(card('Starter')).getByRole('button', { name: 'Choose Starter' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'pro', billing: 'yearly', orderEndpoint: '/welcome/checkout',
      orderBody: { plan: 'pro', billing: 'yearly', agreedToTerms: true, marketingOptIn: false },
    })));
  });

  it('sends the details for the GST invoice and a typed coupon with the order, and never asks for a coupon preview', async () => {
    checkout.mockResolvedValue(undefined);
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    const details = screen.getByRole('region', { name: 'Details for your GST invoice' });
    await user.type(within(details).getByLabelText('Legal name'), 'Rao Traders');
    await user.type(within(details).getByLabelText('GSTIN (optional)'), '29abcde1234f1z5');
    await user.type(within(details).getByLabelText('Address'), '12 Church Street');
    expect(within(details).queryByLabelText('Billing email (optional)')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Coupon code (optional)'), 'launch50');
    await user.click(within(card('Growth')).getByRole('button', { name: 'Choose Growth' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'plus', billing: 'yearly',
      orderBody: {
        plan: 'plus', billing: 'yearly', agreedToTerms: true, marketingOptIn: false, couponCode: 'LAUNCH50',
        billingDetails: { legalName: 'Rao Traders', gstin: '29ABCDE1234F1Z5', stateCode: '29', address: '12 Church Street' },
      },
    })));
    expect(api.post).not.toHaveBeenCalledWith('/welcome/coupon-quote', expect.anything());
  });

  it('stops a GSTIN that is plainly wrong before the order, and shows the server’s message when it refuses one', async () => {
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.type(screen.getByLabelText('GSTIN (optional)'), '29ABC');
    await user.click(within(card('Starter')).getByRole('button', { name: 'Choose Starter' }));
    expect(await screen.findByText('A GSTIN has 15 characters.')).toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText('GSTIN (optional)'));
    await user.type(screen.getByLabelText('GSTIN (optional)'), '29ABCDE1234F1Z6');
    checkout.mockRejectedValue(new Error('That GSTIN is not valid. Check it and try again.'));
    await user.click(within(card('Starter')).getByRole('button', { name: 'Choose Starter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That GSTIN is not valid. Check it and try again.');
  });

  it('names the plan in an unfinished checkout by its 2027 name', async () => {
    answer({ plan: snapshot({ pendingCheckout: { plan: 'plus', billing: 'yearly', amountPaise: 7080000, status: 'PAYMENT_PENDING', hasOrder: true } }) });
    setup();
    expect(await screen.findByText(/unfinished Growth \(yearly\) checkout of ₹70,800/)).toBeInTheDocument();
  });

  it('says prices are before GST', async () => {
    setup();
    await screen.findByRole('heading', { name: 'Starter' });
    expect(screen.getByText(/Prices are before GST, which is added when you pay/)).toBeInTheDocument();
  });
});

describe('Choose a plan while the platform is on today’s plans', () => {
  it.each([['legacy' as const], ['fail' as const]])('with the public catalogue %s: today’s names, toggle, 7 days and no GST form', async (plans) => {
    answer({ plans });
    setup();
    expect(await screen.findByRole('heading', { name: 'Asha, choose a plan' })).toBeInTheDocument();
    await waitFor(() => expect(plansRequested()).toBe(1));
    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Starter' })).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Billing period' })).toBeInTheDocument();
    expect(screen.getByText(/Start free for 7 days, or go straight to Pro or Plus/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Details for your GST invoice' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Coupon code (optional)')).not.toBeInTheDocument();
  });

  it('shows today’s plans until the public catalogue has answered, then switches when it says 2027', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Asha, choose a plan' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
  });
});
