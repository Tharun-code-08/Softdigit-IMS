import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { CreditNotesPage } from './CreditNotesPage';

const createMutate = vi.fn();
const voidMutate = vi.fn();
// Accounting dimensions (10.1b): one Project with two values in use and one not.
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({
    data: [
      {
        id: 'd-proj',
        name: 'Project',
        requiredOnPnl: true,
        isActive: true,
        sortOrder: 0,
        values: [
          { id: 'p1', dimensionId: 'd-proj', code: 'P-1', name: 'Fit-out', isActive: true },
          { id: 'p2', dimensionId: 'd-proj', code: 'P-2', name: 'Launch', isActive: true },
          { id: 'p0', dimensionId: 'd-proj', code: 'P-0', name: 'Old', isActive: false },
        ],
      },
    ],
  }),
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-credit-notes', () => ({
  useCreditNotes: () => ({
    isLoading: false,
    data: [
      { id: 'cn-1', creditNumber: 'CN-00001', creditDate: '2026-11-15', shopId: 's1', customerId: 'cu1', invoiceId: null, returnId: null, status: 'ISSUED', amount: '59', appliedAmt: '0', reason: 'Goodwill', remarks: null, customer: { id: 'cu1', customerName: 'Acme' } },
      { id: 'cn-2', creditNumber: 'CN-00002', creditDate: '2026-11-14', shopId: 's1', customerId: 'cu1', invoiceId: 'i1', returnId: 'r1', status: 'APPLIED', amount: '118', appliedAmt: '118', reason: null, remarks: null, customer: { id: 'cu1', customerName: 'Acme' }, return: { id: 'r1', returnNumber: 'RET-1' }, invoice: { id: 'i1', invoiceNumber: 'INV-1' } },
    ],
  }),
  useCreateCreditNote: () => ({ mutate: createMutate, isPending: false }),
  useVoidCreditNote: () => ({ mutate: voidMutate, isPending: false }),
  downloadCreditNotePdf: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'cu1', customerName: 'Acme', shopId: 's1' }] }) }));
vi.mock('@/hooks/use-invoices', () => ({ useInvoices: () => ({ data: [{ id: 'i1', invoiceNumber: 'INV-1', customerId: 'cu1', status: 'ISSUED', totalValue: '1180', dimensions: { 'd-proj': 'p1' } }] }) }));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: { items: [] } }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const renderPage = () =>
  render(
    <MemoryRouter>
      <CreditNotesPage />
      <Where />
    </MemoryRouter>,
  );

describe('CreditNotesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a credit note from anywhere on its row', () => {
    renderPage();
    fireEvent.click(screen.getByText('Goodwill'));
    expect(screen.getByTestId('where')).toHaveTextContent('/credit-notes/cn-1');
  });

  it('makes a credit note against an invoice with a reason and lines', () => {
    renderPage();
    const form = screen.getByTestId('new-credit-note');
    changeField(within(form).getByLabelText('Customer'), { target: { value: 'cu1' } });
    changeField(within(form).getByLabelText('Against invoice (optional)'), { target: { value: 'i1' } });
    changeField(within(form).getByLabelText('Reason'), { target: { value: 'Price agreed lower' } });
    changeField(within(form).getByLabelText('Line 1 description'), { target: { value: 'Price adjustment' } });
    changeField(within(form).getByLabelText('Line 1 unit price'), { target: { value: '100' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create credit note' }));
    expect(createMutate).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cu1', invoiceId: 'i1', reason: 'Price agreed lower', items: [expect.objectContaining({ description: 'Price adjustment', unitPrice: 100 })] }),
      expect.anything(),
    );
  });

  it("starts from the invoice's project, and keeps it cleared when cleared (slice 10.1b)", () => {
    renderPage();
    const form = screen.getByTestId('new-credit-note');
    changeField(within(form).getByLabelText('Customer'), { target: { value: 'cu1' } });
    changeField(within(form).getByLabelText('Against invoice (optional)'), { target: { value: 'i1' } });
    expect(within(form).getByLabelText('Project')).toHaveAttribute('data-value', 'p1');
    changeField(within(form).getByLabelText('Reason'), { target: { value: 'Price agreed lower' } });
    changeField(within(form).getByLabelText('Line 1 description'), { target: { value: 'Price adjustment' } });
    changeField(within(form).getByLabelText('Line 1 unit price'), { target: { value: '100' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create credit note' }));
    expect(createMutate.mock.calls.at(-1)![0].dimensions).toEqual({ 'd-proj': 'p1' });
    changeField(within(form).getByLabelText('Against invoice (optional)'), { target: { value: 'i1' } });
    changeField(within(form).getByLabelText('Project'), { target: { value: '' } });
    changeField(within(form).getByLabelText('Reason'), { target: { value: 'Price agreed lower' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Create credit note' }));
    expect(createMutate.mock.calls.at(-1)![0].dimensions).toEqual({});
  });

  it('voids only an unapplied credit note made without a return', () => {
    vi.spyOn(window, 'prompt').mockReturnValue('Raised twice');
    renderPage();
    const voids = screen.getAllByRole('button', { name: 'Void' });
    expect(voids).toHaveLength(1);
    fireEvent.click(voids[0]);
    expect(voidMutate).toHaveBeenCalledWith({ id: 'cn-1', reason: 'Raised twice' }, expect.anything());
    expect(screen.getByText('Return RET-1')).toBeInTheDocument();
  });
});
