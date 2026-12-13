import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ChoosePlanPage } from './ChoosePlanPage';
import { SignupCheckoutPage } from '@/pages/checkout/SignupCheckoutPage';
import { quoteFor } from '@/test/plans-2027';
import { api } from '@/api/client';
import { resetPublicPlans } from '@/hooks/use-plan-catalogue';
import { GENERATED_CATALOGUE_2027 } from '@/lib/plan-catalogue';
import { useAuthStore } from '@/store/authStore';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/session', () => ({ refreshCurrentUser: vi.fn() }));
vi.mock('@/hooks/use-razorpay-checkout', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/use-razorpay-checkout')>()), useRazorpayCheckout: () => ({ checkout, loading: false }) }));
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
  vi.mocked(api.post).mockImplementation(async (url: string, body?: unknown) => ({ data: { data: url === '/welcome/quote' ? quoteFor(body as Parameters<typeof quoteFor>[0]) : {} } }));
  useAuthStore.setState({ user: { id: 'u', email: 'asha@example.com', name: 'Asha Rao', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PLAN' } });
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/welcome/plan']}><Routes><Route path="/welcome/plan" element={<ChoosePlanPage />} /><Route path="/welcome/checkout" element={<SignupCheckoutPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}
/** Accepts the terms on the plan step and follows "Choose …" to the payment page. */
async function toPayment(plan: 'Starter' | 'Growth') {
  const user = setup();
  await screen.findByRole('heading', { name: plan });
  await user.click(screen.getByRole('checkbox', { name: /I agree/ }));
  await user.click(within(card(plan)).getByRole('button', { name: `Choose ${plan}` }));
  return user;
}
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;
const plansRequested = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === '/public/plans').length;

describe('Choose a plan under the 2027 plans', () => {
  it('shows Trial, Starter and Growth with the yearly price and what the catalogue lists, and no monthly choice', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Growth' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pro' })).not.toBeInTheDocument();
    expect(card('Starter')).toHaveTextContent('₹2,500a month');
    expect(card('Starter')).toHaveTextContent('Paid yearly: ₹30,000 + 18% GST = ₹35,400');
    expect(card('Growth')).toHaveTextContent('Paid yearly: ₹60,000 + 18% GST = ₹70,800');
    expect(card('Starter')).toHaveTextContent('3users3shops10,000products');
    expect(card('Free trial')).toHaveTextContent('2users1shop500products');
    expect(within(card('Starter')).getByText('$5 of AI credits per user, every month')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('$10 of AI credits per user, every month')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('First reply in 4 working hours')).toBeInTheDocument();
    expect(card('Growth')).toHaveTextContent('Most complete');
    expect(within(card('Free trial')).getByRole('button', { name: 'Start my free trial' })).toBeEnabled();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Billing period' })).not.toBeInTheDocument();
    expect(screen.getByText('Start free for 15 days, or go straight to Starter or Growth. Change or cancel any time.')).toBeInTheDocument();
    expect(card('Free trial')).toHaveTextContent('for 15 days');
    expect(document.body).not.toHaveTextContent(/priority support/i);
  });

  it('opens the full comparison only when asked for', async () => {
    const user = setup();
    await screen.findByRole('heading', { name: 'Starter' });
    const toggle = screen.getByRole('button', { name: 'Compare everything' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Feature', 'Free trial', 'Starter', 'Growth']);
    expect(within(table).getByRole('row', { name: /AI credits per user/ })).toHaveTextContent('$1$5$10');
    const dispatch = within(table).getByRole('row', { name: /Dispatch/ });
    expect(within(dispatch).getAllByText('Not included')).toHaveLength(2);
    expect(within(dispatch).getByText('Included')).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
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

  it('asks for the terms before leaving for the payment page', async () => {
    const user = setup();
    await screen.findByRole('heading', { name: 'Starter' });
    await user.click(within(card('Starter')).getByRole('button', { name: 'Choose Starter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please accept the Terms of Service');
    expect(screen.queryByRole('region', { name: 'Choose Starter' })).not.toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();
  });

  it('opens the payment page for the yearly plan, shows the server’s price, and pays for it', async () => {
    answer({ plan: snapshot({ preselect: { plan: 'pro', billing: 'monthly' } }) });
    checkout.mockResolvedValue(undefined);
    const user = await toPayment('Starter');
    const page = await screen.findByRole('region', { name: 'Choose Starter' });
    await user.click(await within(page).findByRole('button', { name: 'Pay ₹35,400' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'pro', billing: 'yearly', method: 'card', expectedAmountPaise: 3_540_000,
      orderEndpoint: '/welcome/checkout', verifyEndpoint: '/welcome/payment/verify',
      orderBody: { plan: 'pro', billing: 'yearly', agreedToTerms: true, marketingOptIn: false },
    })));
    expect(api.post).toHaveBeenCalledWith('/welcome/quote', { plan: 'pro', billing: 'yearly' });
    expect(within(page).queryByLabelText('Billing email (optional)')).not.toBeInTheDocument();
  });

  it('sends the details for the GST invoice and a coupon with the order, and nothing without the terms', async () => {
    checkout.mockResolvedValue(undefined);
    const user = await toPayment('Growth');
    const page = await screen.findByRole('region', { name: 'Choose Growth' });
    await within(page).findByRole('button', { name: /^Pay ₹/ });
    // Pasted rather than typed: typing each letter is slow enough to time the test out on a busy machine.
    const paste = async (label: string, value: string) => {
      await user.click(within(page).getByLabelText(label));
      await user.paste(value);
    };
    await paste('Legal name', 'Rao Traders');
    await paste('GSTIN (optional)', '29abcde1234f1z5');
    await paste('Address', '12 Church Street');
    await paste('Coupon code', 'launch50');
    await user.click(within(page).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/quote', { plan: 'plus', billing: 'yearly', couponCode: 'LAUNCH50' }));
    await user.click(within(page).getByRole('checkbox', { name: /I agree/ }));
    expect(await within(page).findByRole('button', { name: /^Pay/ })).toBeDisabled();
    await user.click(within(page).getByRole('checkbox', { name: /I agree/ }));
    await user.click(await within(page).findByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'plus',
      orderBody: {
        plan: 'plus', billing: 'yearly', agreedToTerms: true, marketingOptIn: false, couponCode: 'LAUNCH50',
        billingDetails: { legalName: 'Rao Traders', gstin: '29ABCDE1234F1Z5', stateCode: '29', address: '12 Church Street' },
      },
    })));
  });

  it('stops a GSTIN that is plainly wrong before the order, and shows the server’s message when it refuses one', async () => {
    const user = await toPayment('Starter');
    const page = await screen.findByRole('region', { name: 'Choose Starter' });
    await within(page).findByRole('button', { name: /^Pay ₹/ });
    await user.click(within(page).getByLabelText('GSTIN (optional)'));
    await user.paste('29ABC');
    await user.click(within(page).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(page).findByText('A GSTIN has 15 characters.')).toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();

    await user.clear(within(page).getByLabelText('GSTIN (optional)'));
    await user.paste('29ABCDE1234F1Z6');
    checkout.mockRejectedValue(new Error('That GSTIN is not valid. Check it and try again.'));
    await user.click(within(page).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(page).findByText('That GSTIN is not valid. Check it and try again.')).toBeInTheDocument();
  });

  it('"Resume payment" opens the payment page with the coupon of the unfinished checkout, without asking for the terms again', async () => {
    answer({ plan: snapshot({ pendingCheckout: { plan: 'plus', billing: 'yearly', amountPaise: 3_540_000, status: 'PAYMENT_PENDING', hasOrder: true, couponCode: 'LAUNCH50' } }) });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Resume payment' }));
    const page = await screen.findByRole('region', { name: 'Choose Growth' });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/quote', { plan: 'plus', billing: 'yearly', couponCode: 'LAUNCH50' }));
    expect(within(page).getByRole('checkbox', { name: /I agree/ })).toBeChecked();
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
