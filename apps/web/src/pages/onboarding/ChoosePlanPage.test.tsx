import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ChoosePlanPage } from './ChoosePlanPage';
import { api } from '@/api/client';
import { refreshCurrentUser } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { sendTalkToUsForm, warmTalkToUsDialog } from '@/test/talk-to-us';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/session', () => ({ refreshCurrentUser: vi.fn() }));
vi.mock('@/hooks/use-razorpay-checkout', () => ({ useRazorpayCheckout: () => ({ checkout, loading: false }) }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
afterEach(cleanup);

const plan = (overrides: Record<string, unknown> = {}) => ({ data: { data: { stage: 'PLAN', firstName: 'Asha', trial: { available: true, testMode: true, eligible: true }, preselect: null, pendingCheckout: null, ...overrides } } });
beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.get).mockResolvedValue(plan());
  vi.mocked(api.post).mockResolvedValue({ data: { data: { phoneMasked: '+91••••••3210' } } });
  useAuthStore.setState({ user: { id: 'u', email: 'asha@example.com', name: 'Asha Rao', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PLAN' } });
});
function setup() {
  render(<MemoryRouter initialEntries={['/welcome/plan']}><Routes><Route path="/welcome/plan" element={<ChoosePlanPage />} /><Route path="/dashboard" element={<p>Dashboard</p>} /></Routes></MemoryRouter>);
  return userEvent.setup();
}
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('article') as HTMLElement;

describe('Choose a plan', () => {
  it('shows Trial, Pro and Plus with prices and the billing period', async () => {
    const user = setup();
    expect(await screen.findByRole('heading', { name: 'Asha, choose a plan' })).toBeInTheDocument();
    expect(within(card('Pro')).getByText('₹349')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Monthly' }));
    expect(within(card('Pro')).getByText('₹399')).toBeInTheDocument();
    expect(within(card('Plus')).getByText('₹599 today, renews monthly')).toBeInTheDocument();
  });

  it('shows the Enterprise card; Talk to us needs no terms and no plan choice, and is sent as pricing_page', async () => {
    const user = setup();
    await screen.findByRole('heading', { name: 'Asha, choose a plan' });
    const enterprise = card('Enterprise');
    expect(within(enterprise).getByText('Custom, yearly')).toBeInTheDocument();
    expect(within(enterprise).getByText('Dedicated onboarding')).toBeInTheDocument();
    await user.click(within(enterprise).getByRole('button', { name: 'Talk to us' }));
    expect(await screen.findByRole('dialog', { name: 'Talk to us' })).toBeInTheDocument();
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'pricing_page', website: '' })));
    expect(await screen.findByText(/Our team will call you within one working day/)).toBeInTheDocument();
    expect(screen.queryByText(/accept the Terms of Service/)).not.toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();
  });

  it('requires the terms before anything starts', async () => {
    const user = setup();
    await user.click(await within(await screen.findByRole('heading', { name: 'Pro' }).then((h) => h.closest('article') as HTMLElement)).findByRole('button', { name: 'Choose Pro' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Terms of Service');
    expect(checkout).not.toHaveBeenCalled();
  });

  it('trial: phone code, then the workspace opens', async () => {
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(within(card('Free trial')).getByRole('button', { name: 'Start free trial' }));
    expect(screen.getByText('Test mode: no message is sent. Use the code 000000.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mobile number'), '9876543210');
    await user.click(screen.getByRole('button', { name: 'Send code' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/trial/start', { mobile: '9876543210', turnstileToken: undefined }));
    await screen.findByText(/sent to \+91••••••3210/);
    await user.click(screen.getByLabelText('Verification code digit 1 of 6'));
    await user.paste('000000');
    await user.click(screen.getByRole('button', { name: 'Verify and start trial' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/trial/verify', { mobile: '9876543210', code: '000000', agreedToTerms: true, marketingOptIn: false }));
    expect(refreshCurrentUser).toHaveBeenCalled();
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('trial by Google account: no phone step, then the workspace opens', async () => {
    vi.mocked(api.get).mockResolvedValue(plan({ trial: { available: true, method: 'google', testMode: false, eligible: true } }));
    vi.mocked(api.post).mockResolvedValue({ data: { data: { stage: 'DONE', companyId: 'c1' } } });
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(within(card('Free trial')).getByRole('button', { name: 'Start free trial' }));
    expect(screen.queryByLabelText('Mobile number')).not.toBeInTheDocument();
    expect(screen.getByText(/one free trial per Google account/)).toBeInTheDocument();
    await user.click(within(screen.getByRole('region', { name: 'Start your free trial' })).getByRole('button', { name: 'Start free trial' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/trial/google', { agreedToTerms: true, marketingOptIn: false, turnstileToken: undefined }));
    expect(api.post).not.toHaveBeenCalledWith('/welcome/trial/start', expect.anything());
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('trial is shown as coming soon when phone verification is not available', async () => {
    vi.mocked(api.get).mockResolvedValue(plan({ trial: { available: false, testMode: false, eligible: true } }));
    setup();
    expect(await screen.findByText('Free trial coming soon')).toBeInTheDocument();
    expect(within(card('Free trial')).getByRole('button', { name: 'Coming soon' })).toBeDisabled();
    expect(within(card('Pro')).getByRole('button', { name: 'Choose Pro' })).toBeEnabled();
  });

  it('a second trial is not offered', async () => {
    vi.mocked(api.get).mockResolvedValue(plan({ trial: { available: true, testMode: false, eligible: false } }));
    setup();
    expect(await screen.findByText('You have already used your free trial')).toBeInTheDocument();
    expect(within(card('Free trial')).getByRole('button', { name: 'Start free trial' })).toBeDisabled();
  });

  it('Pro/Plus: server-priced checkout with consent, verified on the server', async () => {
    checkout.mockImplementation(async (args: { onSuccess: () => Promise<void> }) => args.onSuccess());
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(screen.getByRole('checkbox', { name: /product tips/ }));
    await user.click(within(card('Plus')).getByRole('button', { name: 'Choose Plus' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'plus', billing: 'yearly', orderEndpoint: '/welcome/checkout', verifyEndpoint: '/welcome/payment/verify',
      orderBody: { plan: 'plus', billing: 'yearly', agreedToTerms: true, marketingOptIn: true },
    })));
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('a closed checkout can be resumed later', async () => {
    checkout.mockRejectedValue(new Error('Payment cancelled'));
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(within(card('Pro')).getByRole('button', { name: 'Choose Pro' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('resume it any time');
  });

  it('an unfinished checkout offers resume, status check and a different plan', async () => {
    vi.mocked(api.get).mockResolvedValueOnce(plan({ pendingCheckout: { plan: 'pro', billing: 'monthly', amountPaise: 39900, status: 'PAYMENT_PENDING', hasOrder: true } }))
      .mockResolvedValue(plan());
    const user = setup();
    expect(await screen.findByText(/unfinished Pro \(monthly\) checkout of ₹399/)).toBeInTheDocument();
    expect(within(card('Free trial')).getByRole('button', { name: 'Start free trial' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Choose a different plan' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/welcome/checkout/cancel'));
    await waitFor(() => expect(screen.queryByText(/unfinished Pro/)).not.toBeInTheDocument());
  });

  it('check payment status opens the workspace once the payment is confirmed', async () => {
    vi.mocked(api.get).mockResolvedValueOnce(plan({ pendingCheckout: { plan: 'pro', billing: 'monthly', amountPaise: 39900, status: 'PAYMENT_PENDING', hasOrder: true } }))
      .mockResolvedValue(plan({ stage: 'DONE' }));
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
  });

  it('a coupon shows the discounted price and goes with the order', async () => {
    checkout.mockImplementation(async (args: { onSuccess: () => Promise<void> }) => args.onSuccess());
    vi.mocked(api.post).mockImplementation(async (url: string, body?: unknown) => {
      const { plan: p } = (body ?? {}) as { plan?: string };
      if (url === '/welcome/coupon-quote' && p === 'pro') {
        return { data: { data: { couponId: 'c1', code: 'LAUNCH50', description: null, baseAmountPaise: 418800, discountPaise: 209400, amountPaise: 209400 } } };
      }
      if (url === '/welcome/coupon-quote') throw { response: { data: { error: { message: 'This coupon does not apply to the Plus plan.' } } } };
      return { data: { data: {} } };
    });
    const user = setup();
    await user.click(await screen.findByRole('checkbox', { name: /I agree/ }));
    await user.click(screen.getByRole('button', { name: 'Have a coupon code?' }));
    await user.type(screen.getByLabelText('Coupon code'), 'launch50');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await within(card('Pro')).findByText(/₹2,094.*today with LAUNCH50/)).toBeInTheDocument();
    expect(screen.getByText(/Plus: This coupon does not apply/)).toBeInTheDocument();
    await user.click(within(card('Pro')).getByRole('button', { name: 'Choose Pro' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      orderBody: { plan: 'pro', billing: 'yearly', agreedToTerms: true, marketingOptIn: false, couponCode: 'LAUNCH50' },
    })));
  });

  it('a code that fits no plan shows why', async () => {
    vi.mocked(api.post).mockRejectedValue({ response: { data: { error: { message: 'This coupon has expired.' } } } });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Have a coupon code?' }));
    await user.type(screen.getByLabelText('Coupon code'), 'OLD');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('This coupon has expired.')).toBeInTheDocument();
  });
});
