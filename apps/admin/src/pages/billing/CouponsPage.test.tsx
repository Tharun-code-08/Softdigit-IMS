import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { CouponsPage } from './CouponsPage';
import { choose } from '@/test/choose';

const coupon = {
  id: 'c1',
  code: 'LAUNCH50',
  description: 'Launch offer',
  discountType: 'PERCENT',
  percentOff: 50,
  amountOffPaise: null,
  maxRedemptions: 10,
  redemptions: 3,
  plans: ['pro'],
  billingCycles: [],
  validFrom: null,
  validUntil: null,
  active: true,
  createdByEmail: 'admin@example.com',
  createdAt: '2026-12-01T00:00:00Z',
};

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CouponsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('Coupons page', () => {
  it('lists coupons with how many workspaces used them', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [coupon] } });
    renderPage();
    expect(await screen.findByText('LAUNCH50')).toBeInTheDocument();
    expect(screen.getByText('50% off')).toBeInTheDocument();
    expect(screen.getByText('3 / 10')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('creates a coupon with the code, discount and number of workspaces', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } });
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { ...coupon, code: 'DIWALI' } } });
    renderPage();
    await screen.findByText('No coupons yet.');
    await userEvent.type(screen.getByPlaceholderText('LAUNCH50'), 'diwali');
    await choose(screen.getByLabelText('Discount type'), 'AMOUNT');
    await userEvent.type(screen.getByLabelText('Amount off in rupees'), '150');
    await userEvent.type(screen.getByPlaceholderText('No limit'), '25');
    await userEvent.click(screen.getByLabelText('Growth (Plus)'));
    await userEvent.type(screen.getByPlaceholderText(/kept on the audit trail/), 'Diwali offer');
    await userEvent.click(screen.getByRole('button', { name: 'Create coupon' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/platform/coupons', {
      code: 'DIWALI',
      discountType: 'AMOUNT',
      amountOffPaise: 15000,
      maxRedemptions: 25,
      plans: ['plus'],
      billingCycles: [],
      reason: 'Diwali offer',
      requestId: expect.any(String),
    });
    expect(await screen.findByText('Coupon DIWALI created.')).toBeInTheDocument();
  });

  it('creates a free-months coupon and lists it as free months', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [{ ...coupon, code: 'LAUNCH2', discountType: 'BONUS_MONTHS', percentOff: null, bonusMonths: 2 }] } });
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { ...coupon, code: 'LAUNCH2' } } });
    renderPage();
    expect(await screen.findByText('2 free months')).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('LAUNCH50'), 'launch2');
    await choose(screen.getByLabelText('Discount type'), 'BONUS_MONTHS');
    await userEvent.type(screen.getByLabelText('Free months'), '2');
    await userEvent.type(screen.getByPlaceholderText(/kept on the audit trail/), 'Launch offer');
    await userEvent.click(screen.getByRole('button', { name: 'Create coupon' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/platform/coupons', expect.objectContaining({ code: 'LAUNCH2', discountType: 'BONUS_MONTHS', bonusMonths: 2 }));
    expect(post.mock.calls[0][1]).not.toHaveProperty('percentOff');
    expect(post.mock.calls[0][1]).not.toHaveProperty('amountOffPaise');
  });

  it('turns a coupon off with a reason', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [coupon] } });
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: { success: true, data: { ...coupon, active: false } } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Offer ended early');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/platform/coupons/c1', { active: false, reason: 'Offer ended early', requestId: expect.any(String) }),
    );
  });

  it('asks for a reason before creating', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } });
    const post = vi.spyOn(api, 'post');
    renderPage();
    await userEvent.type(screen.getByPlaceholderText('LAUNCH50'), 'NOREASON');
    await userEvent.type(screen.getByLabelText('Percent off'), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Create coupon' }));
    expect(await screen.findByText(/Give a reason/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('checks the percent before sending', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } });
    const post = vi.spyOn(api, 'post');
    renderPage();
    await userEvent.type(screen.getByPlaceholderText('LAUNCH50'), 'BIG');
    await userEvent.type(screen.getByLabelText('Percent off'), '150');
    await userEvent.click(screen.getByRole('button', { name: 'Create coupon' }));
    expect(post).not.toHaveBeenCalled();
  });
});
