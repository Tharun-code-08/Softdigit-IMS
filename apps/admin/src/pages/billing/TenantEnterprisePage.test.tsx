import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { gstOn, paiseToRupeesText, planName, rupeesToPaise, type PlanOverride, type PlanOverrideSummary } from '@/lib/enterprise-api';
import { lifecycleApi } from '@/lib/lifecycle-api';
import { moneyApi } from '@/lib/money-api';
import { TenantBillingPage } from './TenantBillingPage';
import { TenantEnterprisePage } from './TenantEnterprisePage';
import { choose } from '@/test/choose';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const URL = `/platform/tenants/${CO}/plan-override`;

const override: PlanOverride = {
  companyId: CO,
  label: 'Acme Enterprise',
  maxUsers: 25,
  maxShops: null,
  maxSkus: 20000,
  maxIntegrations: 3,
  agreedYearlyPaise: 7500000,
  notes: 'Agreed on the call with the owner',
  updatedByEmail: 'admin@softdigit.example',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
};

const summary = (over: Partial<PlanOverrideSummary> = {}): PlanOverrideSummary => ({
  plan: 'PLUS',
  override,
  effective: true,
  limits: { maxUsers: 25, maxWarehouses: null, maxSkus: 20000, maxIntegrations: 3 },
  usage: { users: 12, warehouses: 4, skus: 20000, integrations: 5 },
  ...over,
});

const ok = <T,>(data: T) => ({ data: { success: true, data } });

function axiosError(status: number, message: string) {
  const err = new AxiosError('failed', String(status));
  err.response = { status, data: { success: false, error: { code: 'X', message } }, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } };
  return err;
}

function renderAt(element: React.ReactNode, path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/tenants/:companyId/enterprise" element={element} />
          <Route path="/tenants/:companyId/billing" element={element} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const renderPage = () => renderAt(<TenantEnterprisePage />, `/tenants/${CO}/enterprise`);

beforeEach(() => {
  vi.spyOn(moneyApi, 'termsHistory').mockResolvedValue([]);
});
afterEach(() => vi.restoreAllMocks());

describe('Enterprise helpers', () => {
  it('names the plans as customers know them', () => {
    expect(planName('PRO')).toBe('Starter');
    expect(planName('PLUS')).toBe('Growth');
    expect(planName('TRIAL')).toBe('Trial');
  });

  it('turns rupees into paise exactly', () => {
    expect(rupeesToPaise('60000')).toBe(6000000);
    expect(rupeesToPaise('1,25,000')).toBe(12500000);
    expect(rupeesToPaise('1.15')).toBe(115);
    expect(rupeesToPaise('999.5')).toBe(99950);
    expect(rupeesToPaise('0.10')).toBe(10);
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise('12.345')).toBeNull();
    expect(rupeesToPaise('-5')).toBeNull();
    expect(rupeesToPaise('abc')).toBeNull();
    expect(paiseToRupeesText(7500050)).toBe('75000.5');
    expect(gstOn(6000000, 18)).toBe(1080000);
  });
});

describe('Enterprise panel', () => {
  it('shows the limits in force against what the workspace uses, with the record', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary()));
    renderPage();
    await screen.findByText('In force');
    const table = screen.getByRole('table', { name: 'Limits and what the workspace uses' });
    const rowOf = (name: string) => within(within(table).getByText(name).closest('tr') as HTMLElement);
    const users = rowOf('Users');
    expect(users.getByText('25')).toBeInTheDocument();
    expect(users.getByText('12')).toBeInTheDocument();
    expect(users.getByText('Within the limit')).toBeInTheDocument();
    expect(rowOf('Shops and plants').getByText('No cap')).toBeInTheDocument();
    expect(rowOf('Products (SKUs)').getByText('At the limit')).toBeInTheDocument();
    expect(rowOf('Integrations').getByText('Over the limit')).toBeInTheDocument();
    expect(screen.getByText('In force')).toBeInTheDocument();
    expect(screen.getByText('Growth')).toBeInTheDocument();
    expect(screen.getByText('Acme Enterprise')).toBeInTheDocument();
    expect(screen.getByText('INR 75,000 + GST')).toBeInTheDocument();
    expect(screen.getByText('Agreed on the call with the owner')).toBeInTheDocument();
    expect(screen.queryByText(/applies to the Growth plan only/)).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(URL);
  });

  it('says the record applies to Growth only when the workspace is on another plan', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary({ plan: 'PRO', effective: false, limits: { maxUsers: 10, maxWarehouses: 2, maxSkus: 5000, maxIntegrations: 1 } })));
    renderPage();
    expect(await screen.findByText('Saved, not in force')).toBeInTheDocument();
    expect(screen.getByText(/applies to the Growth plan only/)).toHaveTextContent('This workspace is on Starter');
  });

  it('offers set up when there is no record, and no remove', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary({ override: null, effective: false })));
    renderPage();
    expect(await screen.findByText('No record')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set up Enterprise' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove record' })).not.toBeInTheDocument();
  });

  it('shows a load error', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(axiosError(404, 'Company not found.'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Company not found.');
  });

  it('saves the record with the price converted to paise, and empty boxes left out', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary()));
    const put = vi.spyOn(api, 'put').mockResolvedValue(ok({ ...summary(), changed: true }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit record' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Label/)).toHaveValue('Acme Enterprise');
    expect(within(dialog).getByLabelText('Maximum users')).toHaveValue('25');
    expect(within(dialog).getByLabelText('Maximum shops and plants')).toHaveValue('');
    expect(within(dialog).getByLabelText(/Agreed yearly price/)).toHaveValue('75000');

    await userEvent.clear(within(dialog).getByLabelText('Maximum users'));
    await userEvent.type(within(dialog).getByLabelText('Maximum users'), '50');
    await userEvent.clear(within(dialog).getByLabelText('Maximum integrations'));
    await userEvent.clear(within(dialog).getByLabelText(/Agreed yearly price/));
    await userEvent.type(within(dialog).getByLabelText(/Agreed yearly price/), '1,20,000.50');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Renegotiated');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));

    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(URL, {
      label: 'Acme Enterprise',
      maxUsers: 50,
      maxSkus: 20000,
      agreedYearlyPaise: 12000050,
      notes: 'Agreed on the call with the owner',
      reason: 'Renegotiated',
      requestId: expect.any(String),
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('checks the numbers and the reason before sending', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary({ override: null, effective: false })));
    const put = vi.spyOn(api, 'put');
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Set up Enterprise' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Fill in at least one limit');

    await userEvent.type(within(dialog).getByLabelText('Maximum users'), '20000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Users: enter a whole number from 1 to 10,000');

    await userEvent.clear(within(dialog).getByLabelText('Maximum users'));
    await userEvent.type(within(dialog).getByLabelText('Maximum users'), '20');
    await userEvent.type(within(dialog).getByLabelText(/Agreed yearly price/), '12.345');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('up to two decimals');

    await userEvent.clear(within(dialog).getByLabelText(/Agreed yearly price/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give a reason');
    expect(put).not.toHaveBeenCalled();
  });

  it('shows the server message when saving fails', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary({ override: null, effective: false })));
    vi.spyOn(api, 'put').mockRejectedValue(axiosError(400, 'The agreed price is below the Growth floor.'));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Set up Enterprise' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Maximum users'), '20');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Agreed on call');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save record' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The agreed price is below the Growth floor.');
  });

  it('removes the record with a reason', async () => {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary()));
    const del = vi.spyOn(api, 'delete').mockResolvedValue(ok({ ...summary({ override: null, effective: false }), changed: true }));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove record' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Remove record' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'Contract ended');
    await userEvent.click(confirm);
    await waitFor(() => expect(del).toHaveBeenCalledWith(URL, { data: { reason: 'Contract ended', requestId: expect.any(String) } }));
  });
});

describe('Record bank transfer', () => {
  async function openDialog() {
    vi.spyOn(api, 'get').mockResolvedValue(ok(summary()));
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Record bank transfer' }));
    return screen.findByRole('dialog');
  }

  it('previews GST at 18% and the total, and follows another rate when one is typed', async () => {
    const dialog = await openDialog();
    expect(within(dialog).getByLabelText('Plan')).toHaveAttribute('data-value', 'PLUS');
    expect(within(dialog).getByLabelText('Billing')).toHaveAttribute('data-value', 'YEARLY');
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '60,000');
    const preview = within(dialog).getByRole('status');
    expect(preview).toHaveTextContent('Amount INR 60,000 + GST at 18% INR 10,800 = INR 70,800');
    await userEvent.type(within(dialog).getByLabelText('GST rate (%)'), '12');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Amount INR 60,000 + GST at 12% INR 7,200 = INR 67,200');
  });

  it('converts rupees to paise and sends the payment with the reason and a request id', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(ok({ paymentId: 'p1', replayed: false }));
    const dialog = await openDialog();
    await choose(within(dialog).getByLabelText('Plan'), 'PRO');
    await choose(within(dialog).getByLabelText('Billing'), 'MONTHLY');
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '2999.50');
    await userEvent.type(within(dialog).getByLabelText('Bank reference (UTR)'), 'UTR123456');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Customer emailed the UTR');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(`/platform/tenants/${CO}/billing/offline-payment`, {
      plan: 'PRO',
      billingCycle: 'MONTHLY',
      netPaise: 299950,
      reference: 'UTR123456',
      receivedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      reason: 'Customer emailed the UTR',
      requestId: expect.any(String),
    });
    expect(post.mock.calls[0][1]).not.toHaveProperty('gstPercent');
    expect(post.mock.calls[0][1]).not.toHaveProperty('billingDetails');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends a typed GST rate and the invoice details', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(ok({ paymentId: 'p1', replayed: false }));
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '60000');
    await userEvent.type(within(dialog).getByLabelText('GST rate (%)'), '0');
    await userEvent.type(within(dialog).getByLabelText('Bank reference (UTR)'), 'UTR999');
    await userEvent.click(within(dialog).getByText('Invoice details (optional)'));
    await userEvent.type(within(dialog).getByLabelText('Legal name'), 'Acme Traders Pvt Ltd');
    await userEvent.type(within(dialog).getByLabelText('GSTIN'), '33aaaaa0000a1z5');
    await userEvent.type(within(dialog).getByLabelText('State code'), '33');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Bank transfer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({
      plan: 'PLUS',
      billingCycle: 'YEARLY',
      netPaise: 6000000,
      gstPercent: 0,
      billingDetails: { legalName: 'Acme Traders Pvt Ltd', gstin: '33AAAAA0000A1Z5', stateCode: '33' },
    });
  });

  it('checks the amount, rate, reference and reason before sending', async () => {
    const post = vi.spyOn(api, 'post');
    const dialog = await openDialog();
    const submit = () => userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    await submit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Enter the amount received in rupees');
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '0.50');
    await submit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('at least INR 1');
    await userEvent.clear(within(dialog).getByLabelText(/Amount received/));
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '5000');
    await userEvent.type(within(dialog).getByLabelText('GST rate (%)'), '40');
    await submit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('whole percent from 0 to 28');
    await userEvent.clear(within(dialog).getByLabelText('GST rate (%)'));
    await submit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('bank reference (UTR) must be 3 to 64');
    await userEvent.type(within(dialog).getByLabelText('Bank reference (UTR)'), 'UTR1');
    await submit();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give a reason');
    expect(post).not.toHaveBeenCalled();
  });

  it('shows the server message, such as an invalid GSTIN, and keeps the dialog open', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(axiosError(400, 'The GSTIN is not valid.'));
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText(/Amount received/), '60000');
    await userEvent.type(within(dialog).getByLabelText('Bank reference (UTR)'), 'UTR123456');
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Bank transfer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The GSTIN is not valid.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('Billing page', () => {
  it('opens the bank transfer dialog', async () => {
    vi.spyOn(lifecycleApi, 'billing').mockResolvedValue({ invoices: [], payments: [] });
    renderAt(<TenantBillingPage />, `/tenants/${CO}/billing`);
    await userEvent.click(await screen.findByRole('button', { name: 'Record bank transfer' }));
    expect(await screen.findByRole('dialog', { name: 'Record bank transfer' })).toBeInTheDocument();
  });
});
