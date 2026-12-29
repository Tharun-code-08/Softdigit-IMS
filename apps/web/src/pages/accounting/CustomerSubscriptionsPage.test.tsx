import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { type BillingPlan, type CustomerSubscription, type CustomerSubscriptionDetail, describeBilling } from '@/hooks/accounting/use-customer-subscriptions';
import { CustomerSubscriptionsPage } from './CustomerSubscriptionsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <CustomerSubscriptionsPage />
    </MemoryRouter>,
  );

const mutates = { savePlan: vi.fn(), removePlan: vi.fn(), save: vi.fn(), action: vi.fn(), remove: vi.fn(), bill: vi.fn(), again: vi.fn() };
const perms: Record<string, boolean> = { 'accounting:post': true, 'accounting:close': true };
const books = { status: 'ACTIVE' };
let rows: CustomerSubscription[] = [];
let plans: BillingPlan[] = [];
let detail: CustomerSubscriptionDetail | undefined;

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useAccountingStatus: () => ({ data: { books: books.status } }),
}));
vi.mock('@/hooks/accounting/use-customer-subscriptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-customer-subscriptions')>()),
  useBillingPlans: () => ({ data: plans }),
  useCustomerSubscriptions: () => ({ data: rows, isLoading: false, isError: false }),
  useCustomerSubscription: (id: string | null) => ({ data: id ? detail : undefined, isLoading: false }),
  useSaveBillingPlan: () => ({ mutate: mutates.savePlan, isPending: false }),
  useDeleteBillingPlan: () => ({ mutateAsync: async (...args: unknown[]) => mutates.removePlan(...args), isPending: false }),
  useSaveCustomerSubscription: () => ({ mutate: mutates.save, isPending: false }),
  useSubscriptionAction: () => ({ mutate: mutates.action, isPending: false }),
  useDeleteCustomerSubscription: () => ({ mutateAsync: async (...args: unknown[]) => mutates.remove(...args), isPending: false }),
  useBillSubscriptions: () => ({ mutate: mutates.bill, isPending: false }),
  useBillPeriodAgain: () => ({ mutate: mutates.again, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-payment-terms', () => ({ usePaymentTerms: () => ({ data: [{ id: 't-30', name: 'Net 30', isActive: true, items: [] }] }) }));
vi.mock('@/hooks/use-customers', () => ({
  useCustomers: () => ({
    data: [
      { id: 'c-1', customerCode: 'C001', customerName: 'Kaveri Mills', isActive: true },
      { id: 'c-2', customerCode: 'C002', customerName: 'Old Customer', isActive: false },
    ],
  }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => perms[permission] ?? false }));
vi.mock('@/lib/local-date', () => ({ localDateString: () => '2026-11-16' }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const plan = (over: Partial<BillingPlan>): BillingPlan => ({ id: 'p-amc', name: 'Maintenance', description: null, price: '1000.00', frequency: 'MONTHLY', gstRate: '18.00', hsnCode: '998719', isActive: true, inUse: true, ...over });

const subscription = (over: Partial<CustomerSubscription>): CustomerSubscription => ({
  id: 's-1',
  subscriptionNumber: 'CSUB-00001',
  customer: { id: 'c-1', code: 'C001', name: 'Kaveri Mills' },
  shop: { id: 'shop-1', name: 'Main Shop' },
  frequency: 'MONTHLY',
  startDate: '2026-10-16',
  endDate: null,
  billInAdvance: true,
  spreadRevenue: false,
  paymentTermsTemplateId: null,
  status: 'ACTIVE',
  nextPeriod: { start: '2026-12-16', end: '2027-01-15', invoiceOn: '2026-12-16' },
  remarks: null,
  cancelledAt: null,
  cancelReason: null,
  amount: '132000.00',
  items: [
    { lineNo: 1, planId: 'p-amc', planName: 'Maintenance', description: null, quantity: '2', unitPrice: null, price: '1000.00', amount: '2000.00' },
    { lineNo: 2, planId: 'p-desk', planName: 'Support desk', description: 'Help desk', quantity: '1', unitPrice: '130000.00', price: '130000.00', amount: '130000.00' },
  ],
  lastPeriod: { id: 'per-2', periodStart: '2026-11-16', periodEnd: '2026-12-15', status: 'INVOICED', invoice: { id: 'inv-2', invoiceNumber: 'INV-00042', status: 'ISSUED' }, amount: '155760.00', note: null, canBillAgain: false, at: '2026-11-16T04:15:00.000Z' },
  ...over,
});

describe('CustomerSubscriptionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms['accounting:post'] = true;
    perms['accounting:close'] = true;
    books.status = 'ACTIVE';
    plans = [plan({}), plan({ id: 'p-desk', name: 'Support desk', price: '250.00', gstRate: null, hsnCode: null }), plan({ id: 'p-year', name: 'Annual licence', price: '24000.00', frequency: 'YEARLY', inUse: false }), plan({ id: 'p-old', name: 'Legacy care', isActive: false, inUse: false })];
    rows = [
      subscription({}),
      subscription({
        id: 's-2',
        subscriptionNumber: 'CSUB-00002',
        status: 'PAUSED',
        billInAdvance: false,
        endDate: '2027-03-31',
        nextPeriod: null,
        amount: '250.00',
        items: [{ lineNo: 1, planId: 'p-desk', planName: 'Support desk', description: null, quantity: '1', unitPrice: null, price: '250.00', amount: '250.00' }],
        lastPeriod: { id: 'per-9', periodStart: '2026-10-16', periodEnd: '2026-11-15', status: 'FAILED', invoice: null, amount: null, note: 'Account 4101 Sales is frozen', canBillAgain: true, at: '2026-11-16T04:15:00.000Z' },
      }),
      subscription({ id: 's-3', subscriptionNumber: 'CSUB-00003', startDate: '2026-12-01', nextPeriod: { start: '2026-12-01', end: '2026-12-31', invoiceOn: '2026-12-01' }, lastPeriod: null }),
    ];
    detail = undefined;
  });

  it('lists the subscriptions with what each period comes to, the next invoice and the last period, and offers what each status allows', async () => {
    render();
    const [first, paused, fresh] = within(screen.getByTestId('subscriptions-table')).getAllByRole('row').slice(1);
    expect(first).toHaveTextContent('CSUB-00001Kaveri Mills · Main Shop2 × MaintenanceHelp deskEvery month, in advance, from 16 Oct 2026');
    expect(first).toHaveTextContent('1,32,000.0016 Dec 2026for 16 Dec 2026 to 15 Jan 2027INV-0004216 Nov 2026 to 15 Dec 2026Running');
    expect(within(first).getByRole('button', { name: /^Pause/ })).toBeInTheDocument();
    // It has been through billing, so it can be cancelled but not deleted.
    expect(within(first).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    expect(paused).toHaveTextContent('Every month, in arrears, from 16 Oct 2026 to 31 Mar 2027');
    expect(paused).toHaveTextContent('FailedAccount 4101 Sales is frozenPaused');
    fireEvent.click(within(paused).getByRole('button', { name: /^Resume/ }));
    expect(mutates.action).toHaveBeenCalledWith({ id: 's-2', action: 'resume' }, expect.anything());
    fireEvent.click(within(fresh).getByRole('button', { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalled());
    expect(mutates.remove).toHaveBeenCalledWith('s-3');
    fireEvent.click(screen.getByRole('button', { name: 'Bill what is due' }));
    expect(mutates.bill).toHaveBeenCalled();
  });

  it('cancels a subscription only after asking, with the reason', () => {
    render();
    const first = within(screen.getByTestId('subscriptions-table')).getAllByRole('row')[1];
    fireEvent.click(within(first).getByRole('button', { name: /^Cancel/ }));
    expect(mutates.action).not.toHaveBeenCalled();
    const form = within(first).getByTestId('cancel-form');
    fireEvent.change(within(form).getByLabelText('Why it is cancelled'), { target: { value: 'Contract ended' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel it for good' }));
    expect(mutates.action).toHaveBeenCalledWith({ id: 's-1', action: 'cancel', reason: 'Contract ended' }, expect.anything());
  });

  it('subscribes a customer to plans of one period, at the plan price or their own', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New subscription' }));
    const editor = screen.getByTestId('subscription-editor');
    const save = within(editor).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(within(editor).getByTestId('subscription-problem')).toHaveTextContent('Choose the customer.');
    // Inactive customers and plans are not offered.
    fireEvent.keyDown(within(editor).getByLabelText('Customer'), { key: 'Enter' });
    expect(screen.queryByRole('option', { name: /Old Customer/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    fireEvent.keyDown(within(editor).getByLabelText('Plan on line 1'), { key: 'Enter' });
    expect(screen.queryByRole('option', { name: /Legacy care/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    choose(within(editor).getByLabelText('Customer'), /Kaveri Mills/);
    expect(within(editor).getByLabelText('First day')).toHaveValue('2026-11-16');
    expect(within(editor).getByTestId('subscription-problem')).toHaveTextContent('Choose a plan on every line.');
    choose(within(editor).getByLabelText('Plan on line 1'), /^Maintenance/);
    fireEvent.change(within(editor).getByLabelText('Quantity on line 1'), { target: { value: '2' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Add a plan' }));
    // The second line is offered only the plans billed over the same period as the first.
    const second = within(editor).getByLabelText('Plan on line 2');
    fireEvent.keyDown(second, { key: 'Enter' });
    expect(screen.queryByRole('option', { name: /Annual licence/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    choose(second, /^Support desk/);
    fireEvent.change(within(editor).getByLabelText('Description on line 2'), { target: { value: 'Help desk' } });
    fireEvent.change(within(editor).getByLabelText('Price on line 2'), { target: { value: '200' } });
    expect(within(editor).getByTestId('subscription-total')).toHaveTextContent('2,200.00 a month, before GST');
    fireEvent.change(within(editor).getByLabelText('Last day'), { target: { value: '2026-11-01' } });
    expect(within(editor).getByTestId('subscription-problem')).toHaveTextContent('The last day is before the first day.');
    fireEvent.change(within(editor).getByLabelText('Last day'), { target: { value: '2027-11-15' } });
    choose(within(editor).getByLabelText('When each period is invoiced'), 'Once it has ended (in arrears)');
    choose(within(editor).getByLabelText('Payment terms'), 'Net 30');
    fireEvent.click(within(editor).getByLabelText(/Recognize the revenue over each period/));
    fireEvent.click(save);
    expect(mutates.save).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          customerId: 'c-1',
          startDate: '2026-11-16',
          endDate: '2027-11-15',
          billInAdvance: false,
          spreadRevenue: true,
          paymentTermsTemplateId: 't-30',
          remarks: undefined,
          items: [
            { planId: 'p-amc', description: undefined, quantity: 2, unitPrice: null },
            { planId: 'p-desk', description: 'Help desk', quantity: 1, unitPrice: 200 },
          ],
        },
      },
      expect.anything(),
    );
  });

  it('keeps the customer, and the first day once billed, when a subscription is changed; revenue is spread only with active books', () => {
    books.status = 'SETTING_UP';
    detail = { ...subscription({ spreadRevenue: true }), periods: [subscription({}).lastPeriod!] };
    render();
    fireEvent.click(within(within(screen.getByTestId('subscriptions-table')).getAllByRole('row')[1]).getByRole('button', { name: /^Edit/ }));
    const editor = screen.getByTestId('subscription-editor');
    expect(within(editor).getByLabelText('Customer')).toBeDisabled();
    expect(within(editor).getByLabelText('First day')).toBeDisabled();
    expect(within(editor).getByLabelText(/Recognize the revenue over each period/)).toBeDisabled();
    expect(editor).toHaveTextContent('needs active books');
    expect(within(editor).getByLabelText('Price on line 2')).toHaveValue(130000);
    fireEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(mutates.save.mock.calls[0][0]).toMatchObject({ id: 's-1', input: { customerId: 'c-1', startDate: '2026-10-16', spreadRevenue: false } });
  });

  it('shows the periods a subscription has been through, and bills a failed or voided one again', () => {
    detail = {
      ...subscription({ id: 's-2', subscriptionNumber: 'CSUB-00002' }),
      periods: [
        { id: 'per-3', periodStart: '2026-11-16', periodEnd: '2026-12-15', status: 'INVOICED', invoice: { id: 'inv-3', invoiceNumber: 'INV-00043', status: 'ISSUED' }, amount: '295.00', note: null, canBillAgain: false, at: '2026-11-16T04:15:00.000Z' },
        { id: 'per-2', periodStart: '2026-10-16', periodEnd: '2026-11-15', status: 'INVOICED', invoice: { id: 'inv-2', invoiceNumber: 'INV-00040', status: 'VOID' }, amount: '295.00', note: null, canBillAgain: true, at: '2026-10-16T04:15:00.000Z' },
        { id: 'per-1', periodStart: '2026-09-16', periodEnd: '2026-10-15', status: 'FAILED', invoice: null, amount: null, note: 'Account 4101 Sales is frozen', canBillAgain: true, at: '2026-09-16T04:15:00.000Z' },
      ],
    };
    render();
    const row = within(screen.getByTestId('subscriptions-table')).getAllByRole('row')[2];
    // Clicking the row opens its history, and clicking it again closes it, as the button does.
    fireEvent.click(within(row).getByText('CSUB-00002'));
    expect(screen.getByTestId('subscription-history')).toBeInTheDocument();
    fireEvent.click(within(row).getByText('CSUB-00002'));
    expect(screen.queryByTestId('subscription-history')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'History' }));
    const history = screen.getByTestId('subscription-history');
    expect(history).toHaveTextContent('CSUB-00002, Kaveri Mills: next invoiced on 16 Dec 2026');
    const [live, voided, failed] = within(history).getAllByRole('row').slice(1);
    expect(live).toHaveTextContent('16 Nov 2026 to 15 Dec 2026InvoicedINV-00043295.00');
    expect(within(live).queryByRole('button', { name: 'Bill again' })).not.toBeInTheDocument();
    expect(voided).toHaveTextContent('Invoiced, then voidedINV-00040');
    expect(failed).toHaveTextContent('FailedAccount 4101 Sales is frozen');
    fireEvent.click(within(voided).getByRole('button', { name: 'Bill again' }));
    expect(mutates.again).toHaveBeenCalledWith('per-2', expect.anything());
  });

  it('lists the plans and sets one up; a plan in use keeps its period and cannot be deleted', async () => {
    render();
    const [amc, desk, yearly, old] = within(screen.getByTestId('plans-table')).getAllByRole('row').slice(1);
    expect(amc).toHaveTextContent('Maintenance1,000.00 a month18%998719');
    expect(desk).toHaveTextContent("Support desk250.00 a monthThe code's rate—");
    expect(yearly).toHaveTextContent('Annual licence24,000.00 a year');
    expect(old).toHaveTextContent('Legacy care (inactive)');
    expect(within(amc).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    fireEvent.click(within(yearly).getByRole('button', { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mutates.removePlan).toHaveBeenCalled());
    expect(mutates.removePlan).toHaveBeenCalledWith('p-year');

    fireEvent.click(within(amc).getByRole('button', { name: /^Edit/ }));
    expect(within(screen.getByTestId('plan-editor')).getByLabelText('Plan period')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'New plan' }));
    const editor = screen.getByTestId('plan-editor');
    expect(within(editor).getByTestId('plan-problem')).toHaveTextContent('Give the plan a name.');
    fireEvent.change(within(editor).getByLabelText('Plan name'), { target: { value: 'Water cans' } });
    fireEvent.change(within(editor).getByLabelText('Plan price'), { target: { value: '40' } });
    choose(within(editor).getByLabelText('Plan period'), 'Every day');
    fireEvent.change(within(editor).getByLabelText('Plan GST rate'), { target: { value: '5' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save plan' }));
    expect(mutates.savePlan).toHaveBeenCalledWith({ id: undefined, input: { name: 'Water cans', description: undefined, price: 40, frequency: 'DAILY', gstRate: 5, hsnCode: undefined, isActive: true } }, expect.anything());
  });

  it('sums up a billing run for its message', () => {
    expect(describeBilling({ invoiced: 3, total: '7680.00', failed: [], more: 0 })).toBe('3 invoices made for 7,680.00');
    expect(describeBilling({ invoiced: 1, total: '120.00', failed: [{ subscriptionNumber: 'CSUB-00002', customer: 'Kaveri Mills', period: '16 Nov 2026', reason: 'Account 4101 Sales is frozen' }], more: 1 })).toBe(
      '1 invoice made for 120.00 · 1 failed (CSUB-00002, 16 Nov 2026: Account 4101 Sales is frozen) · more are due: run it again',
    );
    expect(describeBilling({ invoiced: 0, total: '0.00', failed: [], more: 0 })).toBe('Nothing is due yet');
  });

  it('only shows the subscriptions and plans to someone who can neither bill nor set prices', () => {
    perms['accounting:post'] = false;
    perms['accounting:close'] = false;
    render();
    expect(screen.queryByRole('button', { name: 'New subscription' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bill what is due' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pause/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'History' })).toHaveLength(3);
  });
});
