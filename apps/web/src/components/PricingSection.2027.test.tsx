import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PricingSection } from './PricingSection';
import { BillingCheckoutPage } from '@/pages/checkout/BillingCheckoutPage';
import { api } from '@/api/client';
import { PaymentFailedError, PaymentNotFinishedError, PaymentUnconfirmedError } from '@/hooks/use-razorpay-checkout';
import { resetPublicPlans } from '@/hooks/use-plan-catalogue';
import { GENERATED_CATALOGUE_2027 } from '@/lib/plan-catalogue';
import { formatRegionalDate } from '@/lib/format-money';
import { apiError, quoteFor, routeBillingApi, subscription } from '@/test/plans-2027';
import { warmTalkToUsDialog } from '@/test/talk-to-us';

const { checkout } = vi.hoisted(() => ({ checkout: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));
vi.mock('@/hooks/use-razorpay-checkout', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/use-razorpay-checkout')>()), useRazorpayCheckout: () => ({ checkout, loading: false }) }));
vi.mock('@/lib/marketing-links', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/marketing-links')>()), resolveAuthHref: (path: string) => path }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);
// The workspace the payment page reads; upgradeOf sets it to the one the billing page was drawn with.
let latest = subscription();
const billingApi = (options: Parameters<typeof routeBillingApi>[1] = {}) => routeBillingApi({ get, post }, { current: () => latest, ...options });

beforeAll(warmTalkToUsDialog);
beforeEach(() => {
  vi.clearAllMocks();
  resetPublicPlans();
  latest = subscription();
  billingApi();
});
afterEach(cleanup);

function renderSection(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Routes><Route path="*" element={ui} /><Route path="/upgrade/checkout" element={<BillingCheckoutPage />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

const card = (name: string) => screen.getByRole('article', { name });
const quoteCalls = () => post.mock.calls.filter(([url]) => url === '/billing/quote').map(([, body]) => body);
const lastQuote = () => quoteCalls().at(-1);
const upgradeOf = (current: Parameters<typeof subscription>[0]) => {
  latest = subscription(current);
  return <PricingSection variant="upgrade" version="2027" subscription={latest} currentPlan={latest.plan} onPaidUpgrade={vi.fn()} />;
};

describe('2027 plans on the pricing section', () => {
  it('shows Trial, Starter and Growth from the catalogue, with the monthly equivalent beside the yearly price', () => {
    renderSection(upgradeOf({ plan: 'TRIAL' }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(expect.arrayContaining(['Trial', 'Starter', 'Growth']));
    expect(card('Starter')).toHaveTextContent('₹2,500 a month, billed annually');
    expect(within(card('Starter')).getByText('₹30,000 a year + GST')).toBeInTheDocument();
    expect(card('Growth')).toHaveTextContent('₹5,000 a month, billed annually');
    expect(within(card('Growth')).getByText('₹60,000 a year + GST')).toBeInTheDocument();
    expect(card('Trial')).toHaveTextContent('free for 15 days');
  });

  it('lists the limits, what is included and the support promises, and promises no priority support or SLA', () => {
    renderSection(upgradeOf({ plan: 'TRIAL' }));
    expect(within(card('Starter')).getByText('3 users, 3 shops, 10,000 products')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('6 users, 10 shops, 50,000 products')).toBeInTheDocument();
    expect(within(card('Trial')).getByText('2 users, 1 shop, 500 products, 1 integration')).toBeInTheDocument();
    for (const line of ['Setup guidance included', '1 remote training session', 'Monday to Saturday, 10 am to 7 pm, by email and WhatsApp', 'First reply within 1 working day', 'Data migration as a paid service']) {
      expect(within(card('Starter')).getByText(line)).toBeInTheDocument();
    }
    expect(within(card('Growth')).getByText('2 remote training sessions')).toBeInTheDocument();
    expect(within(card('Growth')).getByText('First reply within 4 working hours')).toBeInTheDocument();
    expect(within(card('Trial')).queryByText('Support')).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/priority support|uptime|\bSLA\b/i);
  });

  it('offers no monthly option anywhere and never asks the server for one', async () => {
    const user = renderSection(upgradeOf({ plan: 'TRIAL' }));
    expect(screen.queryByRole('group', { name: 'Billing period' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /monthly/i })).not.toBeInTheDocument();
    await user.click(within(card('Starter')).getByRole('button', { name: 'Get Starter' }));
    await screen.findByText('Total to pay');
    expect(quoteCalls().every((body) => (body as { billing: string }).billing === 'yearly')).toBe(true);
  });

  it('keeps the Enterprise card', () => {
    renderSection(upgradeOf({ plan: 'TRIAL' }));
    expect(within(screen.getByRole('region', { name: 'Enterprise' })).getByRole('button', { name: 'Talk to us' })).toBeEnabled();
  });

  it('writes the "why move on from the trial" copy from the catalogue, only while on the trial', () => {
    renderSection(upgradeOf({ plan: 'TRIAL' }));
    expect(screen.getByText('Starter: room for a team')).toBeInTheDocument();
    expect(screen.getByText(/Growth raises the limits to 6 users, 10 shops, 50,000 products, 3 integrations/)).toBeInTheDocument();
    cleanup();
    renderSection(upgradeOf({ plan: 'PRO' }));
    expect(screen.queryByText('Starter: room for a team')).not.toBeInTheDocument();
  });

  it('on the public pricing, sends people to sign-up for the yearly plan, with no billing toggle', async () => {
    const Where = () => <p data-testid="where">{useLocation().pathname + useLocation().search}</p>;
    const user = renderSection(<Routes><Route path="/" element={<PricingSection version="2027" />} /><Route path="/signup" element={<Where />} /></Routes>);
    expect(screen.queryByRole('group', { name: 'Billing period' })).not.toBeInTheDocument();
    expect(within(card('Starter')).getByRole('button', { name: 'Get Starter' })).toBeEnabled();
    await user.click(within(card('Growth')).getByRole('button', { name: 'Get Growth' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/signup?plan=plus&billing=yearly');
    expect(checkout).not.toHaveBeenCalled();
  });

  it('a visitor sees the 2027 plans when the public catalogue defaults to them, and today’s while it has not answered', async () => {
    get.mockResolvedValue({ data: { data: { defaultVersion: '2027', catalogues: { legacy: { ...GENERATED_CATALOGUE_2027, version: 'legacy' }, '2027': GENERATED_CATALOGUE_2027 } } } });
    renderSection(<PricingSection />);
    expect(screen.getByRole('heading', { name: 'Pro' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Starter' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pro' })).not.toBeInTheDocument();
  });
});

describe('2027: the billing page', () => {
  it('shows the limits in use against the plan, and the plan’s end date with Renew', async () => {
    renderSection(upgradeOf({ plan: 'PRO' }));
    expect(await screen.findByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByTestId('usage-users')).toHaveTextContent('2 of 3');
    expect(screen.getByTestId('usage-shops')).toHaveTextContent('1 of 3');
    expect(screen.getByTestId('usage-integrations')).toHaveTextContent('1 of 1');
    expect(screen.getByText(/Your plan ends on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Renew' })).toBeEnabled();
    expect(within(card('Starter')).getByRole('button', { name: 'Current plan' })).toBeDisabled();
  });

  it('leaves out a row whose figure cannot be read, and flags one that is over the limit', async () => {
    billingApi({ users: 4 });
    get.mockImplementation(async (url: string) => {
      if (url === '/integrations/connections') throw apiError('Not in your plan', 403);
      if (url === '/users') return { data: { data: Array.from({ length: 4 }, (_, i) => ({ id: `u${i}` })) } };
      if (url === '/shops') return { data: { data: [{ id: 's1' }] } };
      return { data: { data: { email: null } } };
    });
    renderSection(upgradeOf({ plan: 'PRO' }));
    expect(await screen.findByTestId('usage-users')).toHaveTextContent('4 of 3');
    expect(screen.getByText(/Over the limit of your plan/)).toBeInTheDocument();
    expect(screen.queryByTestId('usage-integrations')).not.toBeInTheDocument();
  });

  it('Renew shows the server’s quote: price, GST and total, starting after the current period, with no start choice', async () => {
    const user = renderSection(upgradeOf({ plan: 'PRO' }));
    await user.click(await screen.findByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    expect(await within(panel).findByText('Total to pay')).toBeInTheDocument();
    expect(lastQuote()).toEqual({ plan: 'pro', billing: 'yearly' });
    expect(within(panel).getByText('GST (18%)')).toBeInTheDocument();
    expect(within(panel).getByText('₹35,400')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Pay ₹35,400' })).toBeEnabled();
    expect(within(panel).queryByRole('radio', { name: /Start now/ })).not.toBeInTheDocument();
  });

  it('an upgrade shows the credit for unused time, the GST line and the total, and starts now unless asked otherwise', async () => {
    const user = renderSection(upgradeOf({ plan: 'PRO' }));
    await user.click(within(card('Growth')).getByRole('button', { name: 'Upgrade to Growth' }));
    const panel = await screen.findByRole('region', { name: 'Upgrade to Growth' });
    await within(panel).findByText('Total to pay');
    expect(lastQuote()).toEqual({ plan: 'plus', billing: 'yearly', changeMode: 'now' });
    expect(within(panel).getByText('Credit for unused time on your current plan')).toBeInTheDocument();
    expect(within(panel).getByText('−₹15,000')).toBeInTheDocument();
    expect(within(panel).getByText('₹45,000')).toBeInTheDocument();
    expect(within(panel).getByText('₹8,100')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Pay ₹53,100' })).toBeEnabled();
    expect(within(panel).getByRole('radio', { name: /Start now/ })).toBeChecked();
    expect(within(panel).getByText('Starts as soon as the payment is confirmed.', { exact: false })).toBeInTheDocument();
  });

  it('choosing "Start at renewal" asks for that quote, with no credit, and pays for it', async () => {
    checkout.mockResolvedValue(undefined);
    const user = renderSection(upgradeOf({ plan: 'PRO' }));
    await user.click(within(card('Growth')).getByRole('button', { name: 'Upgrade to Growth' }));
    const panel = await screen.findByRole('region', { name: 'Upgrade to Growth' });
    await user.click(await within(panel).findByRole('radio', { name: /Start at renewal/ }));
    await waitFor(() => expect(lastQuote()).toEqual({ plan: 'plus', billing: 'yearly', changeMode: 'at_renewal' }));
    expect(await within(panel).findByRole('button', { name: 'Pay ₹70,800' })).toBeEnabled();
    expect(within(panel).queryByText('Credit for unused time on your current plan')).not.toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Pay ₹70,800' }));
    await waitFor(() => expect(checkout).toHaveBeenCalledWith(expect.objectContaining({
      plan: 'plus', billing: 'yearly', orderEndpoint: '/billing/upgrade-order',
      orderBody: { plan: 'plus', billing: 'yearly', changeMode: 'at_renewal' },
    })));
  });

  it('a lower plan is offered only from the next renewal: no choice of start, and the quote is asked without one', async () => {
    const user = renderSection(upgradeOf({ plan: 'PLUS' }));
    await user.click(within(card('Starter')).getByRole('button', { name: 'Move to Starter at renewal' }));
    const panel = await screen.findByRole('region', { name: 'Move to Starter from your next renewal' });
    await within(panel).findByText('Total to pay');
    expect(lastQuote()).toEqual({ plan: 'pro', billing: 'yearly' });
    expect(within(panel).queryByRole('radio', { name: /Start now/ })).not.toBeInTheDocument();
    expect(within(panel).getByText(/A lower plan starts when your current period ends/)).toBeInTheDocument();
  });

  it('a lower plan the workspace has outgrown shows the server’s message and cannot be paid for', async () => {
    const message = 'This workspace is over the limits of the plan you chose: 5 users (allows 3). Reduce them first, or stay on your current plan.';
    billingApi({ quote: () => { throw apiError(message); } });
    const user = renderSection(upgradeOf({ plan: 'PLUS' }));
    await user.click(within(card('Starter')).getByRole('button', { name: 'Move to Starter at renewal' }));
    const panel = await screen.findByRole('region', { name: 'Move to Starter from your next renewal' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent(message);
    expect(within(panel).getByRole('button', { name: 'Pay' })).toBeDisabled();
  });

  it('shows the renewal discount banner with the figure from the quote, and the discount line in the order', async () => {
    billingApi({ quote: (body) => quoteFor(body, { renewalDiscount: true }) });
    const user = renderSection(upgradeOf({ plan: 'PRO', pricing: { renewalDiscountPercent: 50 } }));
    expect(await screen.findByText('Half price on your first yearly payment: ₹15,000 + GST')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    expect(await within(panel).findByText('Renewal discount')).toBeInTheDocument();
    expect(within(panel).getByText('−₹15,000')).toBeInTheDocument();
  });

  it('shows no renewal banner when there is no discount', async () => {
    renderSection(upgradeOf({ plan: 'PRO' }));
    await screen.findByTestId('usage-users');
    expect(screen.queryByText(/on your first yearly payment/)).not.toBeInTheDocument();
  });

  it('a coupon is sent with the quote; the server’s refusal to combine it with the renewal discount is shown as it is', async () => {
    const refusal = 'Your renewal discount cannot be combined with a coupon. Remove the coupon to keep the discount.';
    billingApi({ quote: (body) => { if (body.couponCode) throw apiError(refusal); return quoteFor(body, { renewalDiscount: true }); } });
    const user = renderSection(upgradeOf({ plan: 'PRO', pricing: { renewalDiscountPercent: 50 } }));
    await user.click(await screen.findByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    await within(panel).findByText('Total to pay');
    await user.type(within(panel).getByLabelText('Coupon code'), 'save10');
    await user.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(await within(panel).findByText(refusal)).toBeInTheDocument();
    expect(lastQuote()).toEqual({ plan: 'pro', billing: 'yearly', couponCode: 'SAVE10' });
    expect(within(panel).getByRole('button', { name: 'Pay' })).toBeDisabled();
    await user.click(within(panel).getByRole('button', { name: 'Remove coupon' }));
    expect(await within(panel).findByRole('button', { name: /^Pay ₹/ })).toBeEnabled();
  });
});

describe('2027: details for the GST invoice', () => {
  async function openRenew(options: Parameters<typeof routeBillingApi>[1] = {}) {
    billingApi(options);
    checkout.mockResolvedValue(undefined);
    const user = renderSection(upgradeOf({ plan: 'PRO' }));
    await user.click(await screen.findByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    await within(panel).findByRole('button', { name: /^Pay ₹/ });
    return { user, panel };
  }

  it('is optional: paying with nothing filled in sends no billingDetails', async () => {
    const { user, panel } = await openRenew();
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout.mock.calls[0][0].orderBody).toEqual({ plan: 'pro', billing: 'yearly' });
  });

  it('sends the legal name, the GSTIN in capitals, the state from it, and the address with the order', async () => {
    const { user, panel } = await openRenew();
    await user.type(within(panel).getByLabelText('Legal name'), 'Acme Traders');
    await user.type(within(panel).getByLabelText('GSTIN (optional)'), '29abcde1234f1z5');
    await user.type(within(panel).getByLabelText('Address'), '1 MG Road, Bengaluru');
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout.mock.calls[0][0].orderBody).toEqual({
      plan: 'pro', billing: 'yearly',
      billingDetails: { legalName: 'Acme Traders', gstin: '29ABCDE1234F1Z5', stateCode: '29', address: '1 MG Road, Bengaluru' },
    });
  });

  it('offers the states of India by name and GST code', async () => {
    const { user, panel } = await openRenew();
    await user.selectOptions(within(panel).getByLabelText('State'), '27');
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout.mock.calls[0][0].orderBody.billingDetails).toEqual({ stateCode: '27' });
    expect(within(panel).getByRole('option', { name: 'Karnataka (29)' })).toBeInTheDocument();
  });

  it('stops a GSTIN that is plainly wrong before any order is made', async () => {
    const { user, panel } = await openRenew();
    await user.type(within(panel).getByLabelText('GSTIN (optional)'), '29ABC');
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(panel).findByText('A GSTIN has 15 characters.')).toBeInTheDocument();
    expect(checkout).not.toHaveBeenCalled();
  });

  it('prefills the saved billing email and sends it with the details; an untouched empty one is left out', async () => {
    const { user, panel } = await openRenew({ email: 'accounts@acme.in' });
    await waitFor(() => expect(within(panel).getByLabelText('Billing email (optional)')).toHaveValue('accounts@acme.in'));
    await user.type(within(panel).getByLabelText('Legal name'), 'Acme');
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout.mock.calls[0][0].orderBody.billingDetails).toEqual({ legalName: 'Acme', email: 'accounts@acme.in' });
  });

  it('shows the server’s readable message when the order is refused, such as a GSTIN with a wrong check character', async () => {
    const { user, panel } = await openRenew();
    checkout.mockRejectedValue(new Error('That GSTIN is not valid. Check it and try again.'));
    await user.type(within(panel).getByLabelText('GSTIN (optional)'), '29ABCDE1234F1Z6');
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(panel).findByText('That GSTIN is not valid. Check it and try again.')).toBeInTheDocument();
  });

  it('applies the payment on the server once it succeeds, then says the plan is active', async () => {
    checkout.mockImplementation(async (args: { onSuccess: (r: unknown) => Promise<void> }) => args.onSuccess({ razorpay_order_id: 'o1', razorpay_payment_id: 'p1', razorpay_signature: 's1' }));
    const user = renderSection(upgradeOf({ plan: 'PRO' }));
    const later = new Date(Date.now() + 545 * 86_400_000).toISOString();
    const answered = post.getMockImplementation()!;
    post.mockImplementation(async (url: string, ...rest: unknown[]) => {
      if (url === '/billing/upgrade') latest = { ...latest, subscriptionEndsAt: later };
      return answered(url, ...(rest as []));
    });
    await user.click(await screen.findByRole('button', { name: 'Renew' }));
    const panel = await screen.findByRole('region', { name: 'Renew Starter' });
    await user.click(await within(panel).findByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/billing/upgrade', { razorpay_order_id: 'o1', razorpay_payment_id: 'p1', razorpay_signature: 's1' }));
    const done = await screen.findByRole('region', { name: 'Payment received' });
    expect(done).toHaveTextContent(`Starter is active until ${formatRegionalDate(later)}`);
    expect(done).toHaveTextContent('p1');
    expect(screen.queryByRole('region', { name: 'Renew Starter' })).not.toBeInTheDocument();
  });

  it('pays with the chosen method, for the total on screen', async () => {
    const { user, panel } = await openRenew();
    await user.click(within(panel).getByRole('radio', { name: /UPI/ }));
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    await waitFor(() => expect(checkout).toHaveBeenCalled());
    expect(checkout.mock.calls[0][0]).toMatchObject({ method: 'upi', expectedAmountPaise: 3_540_000, description: 'Starter, 1 year' });
  });

  it('says the payment is not finished when the window is closed, and can check whether it arrived', async () => {
    const { user, panel } = await openRenew();
    checkout.mockRejectedValue(new PaymentNotFinishedError());
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(panel).findByText('Payment not finished')).toBeInTheDocument();
    latest = { ...latest, subscriptionEndsAt: new Date(Date.now() + 545 * 86_400_000).toISOString() };
    await user.click(within(panel).getByRole('button', { name: 'Check payment status' }));
    expect(await screen.findByRole('region', { name: 'Payment received' })).toBeInTheDocument();
  });

  it('shows Razorpay’s reason when a payment fails, and warns against paying twice when it cannot be confirmed', async () => {
    const { user, panel } = await openRenew();
    checkout.mockRejectedValueOnce(new PaymentFailedError('Your bank declined this payment.'));
    await user.click(within(panel).getByRole('button', { name: /^Pay ₹/ }));
    expect(await within(panel).findByText('Your bank declined this payment.')).toBeInTheDocument();
    checkout.mockRejectedValueOnce(new PaymentUnconfirmedError('pay_123', 'Network Error'));
    await user.click(within(panel).getByRole('button', { name: /^Try again/ }));
    expect(await within(panel).findByText('We could not confirm your payment yet')).toBeInTheDocument();
    expect(within(panel).getByText('pay_123')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /^Pay ₹/ })).toBeDisabled();
  });
});

describe('legacy is untouched', () => {
  it('without a version it shows today’s plans, their monthly toggle and no 2027 controls', () => {
    renderSection(<PricingSection variant="upgrade" currentPlan="PRO" onPaidUpgrade={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Billing period' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Plus' })).toBeInTheDocument();
    expect(screen.queryByText('In use on your plan')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Starter' })).not.toBeInTheDocument();
  });
});
