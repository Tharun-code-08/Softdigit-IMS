import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { choose } from '@/test/choose';
import { ChequesPage } from './ChequesPage';

const render = (path = '/accounting/banking/cheques') =>
  rtlRender(
    <MemoryRouter initialEntries={[path]}>
      <ChequesPage />
    </MemoryRouter>,
  );

const mutates = { create: vi.fn(), update: vi.fn(), remove: vi.fn() };
const print = vi.fn();
const layout = {
  date: { x: 152, y: 8, spacing: 5.1 },
  payee: { x: 18, y: 19.5, width: 150 },
  amountWords: { x: 30, y: 27.5, width: 132, lineHeight: 7.5 },
  amountFigures: { x: 160, y: 36 },
  accountNumber: { x: 22, y: 48 },
  signatory: { x: 140, y: 62 },
  acPayee: { x: 8, y: 7 },
};
const templates = [
  {
    id: 'ct-hdfc',
    name: 'HDFC cheque',
    bankAccountId: 'b-hdfc',
    bankAccount: { id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' },
    paper: 'CHEQUE',
    widthMm: 202,
    heightMm: 92,
    offsetXMm: 0,
    offsetYMm: 0,
    fontSizePt: 11,
    dateStyle: 'BOXES',
    acPayee: true,
    printAccountNumber: false,
    signatoryText: null,
    layout,
    createdAt: '2026-11-15T00:00:00.000Z',
    updatedAt: '2026-11-15T00:00:00.000Z',
  },
];

vi.mock('@/hooks/accounting/use-cheques', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/accounting/use-cheques')>();
  return {
    CHEQUE_FIELDS: actual.CHEQUE_FIELDS,
    CTS_2010_LAYOUT: actual.CTS_2010_LAYOUT,
    useChequeTemplates: () => ({ data: templates, isLoading: false }),
    useCreateChequeTemplate: () => ({ mutate: mutates.create, isPending: false }),
    useUpdateChequeTemplate: () => ({ mutate: mutates.update, isPending: false }),
    useDeleteChequeTemplate: () => ({ mutateAsync: async (...args: unknown[]) => mutates.remove(...args), isPending: false }),
    printCheque: (...args: unknown[]) => print(...args),
  };
});
vi.mock('@/hooks/accounting/use-banking', () => ({
  useBankAccounts: () => ({ data: [{ id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' }] }),
}));
vi.mock('@/hooks/accounting/use-payment-entries', () => ({
  usePaymentEntries: () => ({ data: [{ id: 'pe-1', entryNumber: 'PE-2026-27-00004', partyName: 'Sharma Traders', paidOut: '58800.00', postingDate: '2026-11-15' }] }),
}));
vi.mock('@/hooks/use-supplier-payments', () => ({
  useSupplierPayments: () => ({ data: [{ id: 'sp-1', paymentNumber: 'SP-00007', paymentDate: '2026-11-14', amount: '5000.00', supplierBill: { id: 'b1', billNumber: 'BILL-00012' } }] }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('ChequesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    print.mockResolvedValue(undefined);
  });

  it('lists the layouts, deletes one, and adds one that starts as a CTS-2010 leaf', async () => {
    render();
    const row = screen.getByTestId('template-ct-hdfc');
    expect(row).toHaveTextContent('HDFC Bank •••• 5678');
    expect(row).toHaveTextContent('Cheque-size page · 202 × 92 mm');
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete layout' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalledWith({ id: 'ct-hdfc' }));

    fireEvent.click(screen.getByRole('button', { name: 'Add a layout' }));
    const form = screen.getByTestId('cheque-template-form');
    const add = within(form).getByRole('button', { name: 'Add layout' });
    expect(add).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Layout name'), { target: { value: 'ICICI cheque' } });
    // A field off the leaf is caught before saving.
    fireEvent.change(within(form).getByLabelText('Payee from the left'), { target: { value: '230' } });
    expect(form).toHaveTextContent('The payee falls outside the cheque.');
    expect(add).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Payee from the left'), { target: { value: '20' } });
    fireEvent.change(within(form).getByLabelText('Layout signatory'), { target: { value: ' For Welsolved ' } });
    fireEvent.click(add);
    expect(mutates.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'ICICI cheque', paper: 'CHEQUE', widthMm: 202, heightMm: 92, dateStyle: 'BOXES', acPayee: true, signatoryText: 'For Welsolved', layout: { ...layout, payee: { x: 20, y: 19.5, width: 150 } } }),
      expect.anything(),
    );
  });

  it('prints a test cheque for a saved layout', async () => {
    render();
    fireEvent.click(within(screen.getByTestId('template-ct-hdfc')).getByRole('button', { name: 'Edit' }));
    fireEvent.click(within(screen.getByTestId('cheque-template-form')).getByRole('button', { name: 'Test print' }));
    await waitFor(() => expect(print).toHaveBeenCalledWith('ct-hdfc', { payee: 'Sample Payee Private Limited', amount: 123456.78, date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });

  it('prints a cheque for a payment entry (chosen from the link), and for someone else', async () => {
    render('/accounting/banking/cheques?entry=pe-1');
    const form = screen.getByTestId('print-cheque');
    expect(within(form).getByLabelText('Payment entry')).toHaveTextContent('PE-2026-27-00004');
    expect(form).toHaveTextContent('PE-2026-27-00004 · Sharma Traders · 58,800.00');
    fireEvent.change(within(form).getByLabelText('Cheque date'), { target: { value: '2026-11-25' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Print cheque' }));
    await waitFor(() => expect(print).toHaveBeenCalledWith('ct-hdfc', { source: { type: 'PAYMENT_ENTRY', id: 'pe-1' }, date: '2026-11-25' }));

    choose(within(form).getByLabelText('Cheque for'), 'Someone else');
    const button = within(form).getByRole('button', { name: 'Print cheque' });
    fireEvent.change(within(form).getByLabelText('Cheque payee'), { target: { value: 'Municipal Corporation' } });
    fireEvent.change(within(form).getByLabelText('Cheque amount'), { target: { value: '1234.50' } });
    fireEvent.change(within(form).getByLabelText('Cheque date'), { target: { value: '' } });
    expect(button).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Cheque date'), { target: { value: '2026-11-15' } });
    fireEvent.click(button);
    await waitFor(() => expect(print).toHaveBeenLastCalledWith('ct-hdfc', { payee: 'Municipal Corporation', amount: 1234.5, date: '2026-11-15' }));

    choose(within(form).getByLabelText('Cheque for'), 'A supplier payment');
    choose(within(form).getByLabelText('Supplier payment'), /SP-00007 · bill BILL-00012 · 5,000.00/);
    expect(within(form).getByLabelText('Supplier payment')).toHaveTextContent('SP-00007');
  });
});
