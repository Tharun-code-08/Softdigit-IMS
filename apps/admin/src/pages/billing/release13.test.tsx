import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StepUpHost } from '@/components/StepUpDialog';
import { api, errorMessage } from '@/lib/api';
import { lifecycleApi } from '@/lib/lifecycle-api';
import { moneyApi, rupeesToPaiseStrict, type BillingPayment, type RefundPreview, type PeriodPreview, type InvoiceRegister } from '@/lib/money-api';
import { useSession } from '@/lib/session';
import { STEP_UP_HEADER, StepUpCancelled, useStepUp } from '@/lib/step-up';
import { InvoiceRegisterPage } from './InvoiceRegisterPage';
import { PeriodDialog } from './PeriodDialog';
import { RefundDialog } from './RefundDialog';
import { TenantBillingPage } from './TenantBillingPage';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';

const payment = (over: Partial<BillingPayment> = {}): BillingPayment => ({
  id: 'pay_1',
  plan: 'PRO',
  billingCycle: 'YEARLY',
  amountPaise: 1180000,
  taxPaise: 180000,
  netPaise: 1000000,
  gstPercent: 18,
  currency: 'INR',
  status: 'paid',
  failureReason: null,
  renewalAttempt: null,
  razorpayPaymentId: 'pay_rzp1',
  invoiceId: 'inv_1',
  createdAt: '2026-12-01T00:00:00.000Z',
  consumedAt: '2026-12-01T00:00:00.000Z',
  method: 'razorpay',
  refundedPaise: 0,
  refundedAt: null,
  statusHistory: [],
  periodStartsAt: '2026-12-01T00:00:00.000Z',
  periodEndsAt: '2027-12-01T00:00:00.000Z',
  creditedPaise: 0,
  ...over,
});

const refundPreview = (over: Partial<RefundPreview> = {}): RefundPreview => ({
  payment: { id: 'pay_1', method: 'razorpay', amountPaise: 1180000, taxPaise: 180000, gstPercent: 18, refundedPaise: 0, creditedPaise: 0, invoiceNumber: 'SDC/26-27/0001' },
  breakdown: { amountPaise: 1180000, netPaise: 1000000, taxPaise: 180000, cgstPaise: 90000, sgstPaise: 90000, igstPaise: 0 },
  refundablePaise: 1180000,
  creditablePaise: 1180000,
  creditNote: { enabled: false, possible: true, why: null },
  problems: [],
  ...over,
});

function wrap(element: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        {element}
        <StepUpHost />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useStepUp.setState({ pass: null, waiting: [], open: false });
});
afterEach(() => vi.restoreAllMocks());

describe('rupeesToPaiseStrict', () => {
  it('reads what a person types, and refuses the rest', () => {
    expect(rupeesToPaiseStrict('1,770.50')).toBe(177050);
    expect(rupeesToPaiseStrict('₹ 100')).toBe(10000);
    expect(rupeesToPaiseStrict('0.1')).toBe(10);
    expect(rupeesToPaiseStrict('12.345')).toBeNull();
    expect(rupeesToPaiseStrict('-5')).toBeNull();
    expect(rupeesToPaiseStrict('')).toBeNull();
  });
});

describe('step-up pass store', () => {
  it('sends a pass only for the sign-in it belongs to, and not when it is about to run out', () => {
    const later = new Date(Date.now() + 120_000).toISOString();
    useStepUp.setState({ pass: { token: 'pass-1', expiresAt: later, accessToken: 'tok-a' } });
    expect(useStepUp.getState().current('tok-a')).toBe('pass-1');
    expect(useStepUp.getState().current('tok-b')).toBeNull();
    expect(useStepUp.getState().current(null)).toBeNull();
    useStepUp.setState({ pass: { token: 'pass-1', expiresAt: new Date(Date.now() + 5_000).toISOString(), accessToken: 'tok-a' } });
    expect(useStepUp.getState().current('tok-a')).toBeNull();
  });

  it('cancelling rejects every waiting change with a plain message', async () => {
    const waiting = useStepUp.getState().request();
    expect(useStepUp.getState().open).toBe(true);
    act(() => useStepUp.getState().cancel());
    await expect(waiting).rejects.toBeInstanceOf(StepUpCancelled);
    expect(useStepUp.getState().open).toBe(false);
    expect(errorMessage(new StepUpCancelled())).toBe('Not confirmed. Nothing was changed.');
  });
});

describe('api client step-up retry', () => {
  it('asks for a code on PLATFORM_STEP_UP_REQUIRED, then sends the same request once with the pass', async () => {
    useSession.setState({ accessToken: 'tok-a' });
    const seen: (string | undefined)[] = [];
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
      const pass = AxiosHeaders.from(config.headers).get(STEP_UP_HEADER) as string | undefined;
      seen.push(pass ?? undefined);
      if (!pass) {
        const err = new AxiosError('forbidden', 'ERR_BAD_REQUEST', config);
        err.response = { status: 403, statusText: '', headers: {}, config, data: { success: false, error: { code: 'PLATFORM_STEP_UP_REQUIRED', message: 'Confirm it is you.' } } };
        throw err;
      }
      return { status: 200, statusText: 'OK', headers: {}, config, data: { success: true, data: { ok: true } } };
    });
    const pending = api.post('/platform/tenants/x/billing/period', { a: 1 }, { adapter });
    await waitFor(() => expect(useStepUp.getState().open).toBe(true));
    act(() => useStepUp.getState().succeed({ token: 'pass-9', expiresAt: new Date(Date.now() + 300_000).toISOString(), accessToken: 'tok-a' }));
    const res = await pending;
    expect(res.data).toEqual({ success: true, data: { ok: true } });
    expect(seen).toEqual([undefined, 'pass-9']);
    // The next change in the 5 minutes carries the pass from the start.
    await api.post('/platform/x', {}, { adapter });
    expect(seen[2]).toBe('pass-9');
    useSession.setState({ accessToken: null });
  });

  it('the dialog verifies an emailed code and hands the pass over', async () => {
    useSession.setState({ accessToken: 'tok-a' });
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: { authenticator: false, emailMasked: 'a***@x.example', passMinutes: 5 } } });
    const post = vi.spyOn(api, 'post').mockImplementation(async (url: string) => {
      if (url === '/platform/step-up/email-code') return { data: { success: true, data: { ticket: 't1', emailMasked: 'a***@x.example', expiresAt: '2026-12-14T10:10:00Z', testMode: false } } };
      return { data: { success: true, data: { token: 'pass-e', expiresAt: new Date(Date.now() + 300_000).toISOString() } } };
    });
    wrap(null);
    const waiting = act(() => useStepUp.getState().request());
    await screen.findByText(/No authenticator app is set up/);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Email me a code instead' }));
    await screen.findByText(/We sent a code to/);
    await user.type(screen.getByRole('textbox', { name: 'Code from the email' }), '123456');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await expect(waiting).resolves.toMatchObject({ token: 'pass-e', accessToken: 'tok-a' });
    expect(post).toHaveBeenLastCalledWith('/platform/step-up/verify', { code: '123456', ticket: 't1' });
    useSession.setState({ accessToken: null });
  });
});

describe('Refund dialog', () => {
  it('shows the GST split and records a Razorpay refund only with an rfnd_ id', async () => {
    vi.spyOn(moneyApi, 'refundPreview').mockResolvedValue(refundPreview());
    const record = vi.spyOn(moneyApi, 'recordRefund').mockResolvedValue({ paymentId: 'pay_1', refundedPaise: 1180000, status: 'refunded', replayed: false });
    const onClose = vi.fn();
    wrap(<RefundDialog companyId={CO} payment={payment()} creditNotesEnabled={false} onClose={onClose} />);
    const split = await screen.findByRole('table', { name: 'GST split of this amount' });
    expect(split.textContent).toContain('CGST');
    expect(split.textContent).toContain('SGST');
    expect(split.textContent).not.toContain('IGST');
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: /^Reason/ }), 'Customer cancelled within a week');
    await user.type(screen.getByRole('textbox', { name: 'Razorpay refund id' }), 'UTR123456');
    await user.click(screen.getByRole('button', { name: 'Record refund' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('It starts with rfnd_');
    expect(record).not.toHaveBeenCalled();
    await user.clear(screen.getByRole('textbox', { name: 'Razorpay refund id' }));
    await user.type(screen.getByRole('textbox', { name: 'Razorpay refund id' }), 'rfnd_ABC123xyz');
    await user.click(screen.getByRole('button', { name: 'Record refund' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(record).toHaveBeenCalledWith(CO, 'pay_1', expect.objectContaining({ amountPaise: 1180000, reference: 'rfnd_ABC123xyz', reason: 'Customer cancelled within a week' }));
  });

  it('refuses more than is left to refund', async () => {
    vi.spyOn(moneyApi, 'refundPreview').mockResolvedValue(refundPreview());
    const record = vi.spyOn(moneyApi, 'recordRefund');
    wrap(<RefundDialog companyId={CO} payment={payment({ method: 'offline', refundedPaise: 1000000 })} creditNotesEnabled={false} onClose={() => {}} />);
    const user = userEvent.setup();
    const amount = screen.getByRole('textbox', { name: 'Amount, GST included (₹)' });
    expect(amount).toHaveValue('1800');
    await user.clear(amount);
    await user.type(amount, '5000');
    await user.type(screen.getByRole('textbox', { name: 'Bank reference of the refund' }), 'UTR998877');
    await user.type(screen.getByRole('textbox', { name: /^Reason/ }), 'Agreed partial refund');
    await user.click(screen.getByRole('button', { name: 'Record refund' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('is left to refund');
    expect(record).not.toHaveBeenCalled();
  });

  it('keeps credit notes off until the CA approves, and issues one when they are on', async () => {
    vi.spyOn(moneyApi, 'refundPreview').mockResolvedValue(refundPreview());
    const issue = vi.spyOn(moneyApi, 'issueCreditNote').mockResolvedValue({ creditNoteId: 'cn1', invoiceNumber: 'SDC/CN/0001', totalPaise: 1180000, replayed: false });
    const user = userEvent.setup();
    const off = wrap(<RefundDialog companyId={CO} payment={payment()} creditNotesEnabled={false} onClose={() => {}} />);
    await user.click(screen.getByRole('radio', { name: 'Issue a credit note' }));
    expect(screen.getByText(/Credit notes are off until the CA approves them/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue credit note' })).toBeDisabled();
    off.unmount();

    const onClose = vi.fn();
    wrap(<RefundDialog companyId={CO} payment={payment()} creditNotesEnabled onClose={onClose} />);
    await user.click(screen.getByRole('radio', { name: 'Issue a credit note' }));
    await user.type(screen.getByRole('textbox', { name: /Reason/ }), 'Plan downgraded by agreement');
    await user.click(screen.getByRole('button', { name: 'Issue credit note' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(issue).toHaveBeenCalledWith(CO, 'pay_1', expect.objectContaining({ amountPaise: 1180000, reason: 'Plan downgraded by agreement' }));
  });

  it('opens at the credit note for a payment that is refunded in full', async () => {
    vi.spyOn(moneyApi, 'refundPreview').mockResolvedValue(refundPreview({ refundablePaise: 0, creditablePaise: 1000000, problems: ['Only a paid payment can be refunded.'] }));
    wrap(<RefundDialog companyId={CO} payment={payment({ status: 'refunded', refundedPaise: 1180000, creditedPaise: 180000 })} creditNotesEnabled onClose={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Issue a credit note' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Record a refund' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Amount, GST included (₹)' })).toHaveValue('10000');
    expect(await screen.findByRole('table', { name: 'GST split of this amount' })).toBeInTheDocument();
    expect(screen.queryByText('Only a paid payment can be refunded.')).toBeNull();
  });
});

describe('The payments of a tenant', () => {
  it('can be refunded when paid, credited when refunded in full, and neither when failed', async () => {
    const [paid, refunded, failed] = [payment(), payment({ id: 'pay_2', status: 'refunded', refundedPaise: 1180000 }), payment({ id: 'pay_3', status: 'failed' })];
    vi.spyOn(lifecycleApi, 'billing').mockResolvedValue({
      subscription: { id: CO, subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY', subscriptionEndsAt: null, complimentary: false, pendingPlan: null },
      creditNotesEnabled: false, invoices: [], payments: [paid, refunded, failed],
    } as Awaited<ReturnType<typeof lifecycleApi.billing>>);
    wrap(<TenantBillingPage />);
    expect(await screen.findByRole('button', { name: /^Refund or credit the payment of/ })).toHaveTextContent('Refund…');
    expect(screen.getByRole('button', { name: /^Credit the payment of/ })).toHaveTextContent('Credit note…');
    expect(screen.getAllByRole('button', { name: /the payment of/ })).toHaveLength(2);
  });
});

describe('Period dialog', () => {
  const preview = (over: Partial<PeriodPreview> = {}): PeriodPreview => ({
    company: { id: CO, companyCode: 'ACME', plan: 'PRO', status: 'ACTIVE', subscriptionEndsAt: '2027-12-01T00:00:00.000Z', complimentary: false },
    change: { endsAt: '2026-12-14T10:00:00.000Z', endedNow: true, daysRemoved: 352, statusAfter: 'EXPIRED' },
    blocked: null,
    runningPayment: null,
    unusedNetPaise: 964384,
    note: 'No money moves.',
    ...over,
  });

  it('previews ending the period now and sends what the preview showed', async () => {
    vi.spyOn(moneyApi, 'periodPreview').mockResolvedValue(preview());
    const change = vi.spyOn(moneyApi, 'changePeriod').mockResolvedValue({ endedNow: true, daysRemoved: 352, replayed: false });
    const onClose = vi.fn();
    wrap(<PeriodDialog companyId={CO} endsAt="2027-12-01T00:00:00.000Z" onClose={onClose} />);
    await screen.findByText(/The paid period ends now/);
    expect(screen.getByText(/Unused part of the current payment/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: /Reason/ }), 'Shop closed');
    await user.click(screen.getByRole('button', { name: 'End paid period' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(change).toHaveBeenCalledWith(CO, expect.objectContaining({ endsAt: '2026-12-14T10:00:00.000Z', expectedEndsAt: '2027-12-01T00:00:00.000Z', reason: 'Shop closed' }));
  });

  it('shows why a period cannot change, and offers no button', async () => {
    vi.spyOn(moneyApi, 'periodPreview').mockResolvedValue(preview({ change: null, blocked: { code: 'PERIOD_NOT_PAID', message: 'This workspace is not on a paid period.' } }));
    wrap(<PeriodDialog companyId={CO} endsAt="2027-12-01T00:00:00.000Z" onClose={() => {}} />);
    await screen.findByText('This workspace is not on a paid period.');
    expect(screen.getByRole('button', { name: 'End paid period' })).toBeDisabled();
  });
});

describe('Invoice register', () => {
  const register: InvoiceRegister = {
    month: '2026-12',
    timeZone: 'Asia/Kolkata',
    truncated: false,
    items: [
      { id: 'i1', companyId: CO, companyName: 'Acme Stores', companyCode: 'ACME', documentType: 'INVOICE', invoiceNumber: 'SDC/26-27/0001', relatedInvoiceNumber: null, issuedAt: '2026-12-01T06:00:00.000Z', plan: 'PRO', billingCycle: 'YEARLY', buyerGstin: '29ABCDE1234F1Z5', placeOfSupply: 'Karnataka', gstPercent: 18, netPaise: 1000000, cgstPaise: 0, sgstPaise: 0, igstPaise: 180000, taxPaise: 180000, totalPaise: 1180000, reason: null },
      { id: 'c1', companyId: CO, companyName: 'Acme Stores', companyCode: 'ACME', documentType: 'CREDIT_NOTE', invoiceNumber: 'SDC/CN/0001', relatedInvoiceNumber: 'SDC/26-27/0001', issuedAt: '2026-12-05T06:00:00.000Z', plan: 'PRO', billingCycle: 'YEARLY', buyerGstin: '29ABCDE1234F1Z5', placeOfSupply: 'Karnataka', gstPercent: 18, netPaise: 100000, cgstPaise: 0, sgstPaise: 0, igstPaise: 18000, taxPaise: 18000, totalPaise: 118000, reason: 'Downgrade' },
    ],
    totals: {
      invoices: { count: 1, netPaise: 1000000, cgstPaise: 0, sgstPaise: 0, igstPaise: 180000, taxPaise: 180000, totalPaise: 1180000 },
      creditNotes: { count: 1, netPaise: 100000, cgstPaise: 0, sgstPaise: 0, igstPaise: 18000, taxPaise: 18000, totalPaise: 118000 },
      net: { netPaise: 900000, cgstPaise: 0, sgstPaise: 0, igstPaise: 162000, taxPaise: 162000, totalPaise: 1062000 },
    },
  };

  it('lists invoices and credit notes for the month and exports the CSV', async () => {
    const load = vi.spyOn(moneyApi, 'register').mockResolvedValue(register);
    const csv = vi.spyOn(moneyApi, 'registerCsv').mockResolvedValue({ blob: new Blob(['x']), filename: 'invoice-register-2026-12.csv' });
    const createObjectURL = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    wrap(<InvoiceRegisterPage />);
    await screen.findByText('SDC/26-27/0001');
    expect(screen.getByText('Credit note against SDC/26-27/0001')).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(csv).toHaveBeenCalled());
    expect(click).toHaveBeenCalled();
  });
});
