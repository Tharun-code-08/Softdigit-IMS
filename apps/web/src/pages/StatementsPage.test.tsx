import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { StatementsPage } from './StatementsPage';

const get = vi.fn();
const accounting = { on: true };

vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => (key === 'accounting' ? accounting.on : true), useCustomModuleLabel: () => () => null }));
vi.mock('@/hooks/use-customers', () => ({
  useCustomers: () => ({ data: [{ id: 'c-1', customerCode: 'CUS-00001', customerName: 'Preview Traders' }], isLoading: false }),
}));
vi.mock('@/hooks/use-suppliers', () => ({
  useSuppliers: () => ({ data: [{ id: 's-1', supplierCode: 'SUP-0002', supplierName: 'Karnataka Traders' }], isLoading: false }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.search}</output>;
}

const renderAt = (url: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/statements"
            element={
              <>
                <StatementsPage />
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

const accountant: AuthUser = { id: 'u1', email: 'a@example.com', name: 'A', role: 'ACCOUNTANT', shopId: null, companyId: 'c1', permissions: ['report:view', 'customer_payment:read', 'supplier_bill:read', 'supplier_payment:read'] };

describe('StatementsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    accounting.on = true;
    useAuthStore.setState({ user: accountant });
    get.mockResolvedValue({
      data: {
        data: {
          party: { customerName: 'Preview Traders' },
          openingBalance: 1000,
          closingBalance: 1500,
          entries: [{ type: 'INVOICE', sourceId: 'i-1', date: '2026-11-14T00:00:00.000Z', reference: 'INV-00003', description: 'Invoice', debit: 500, credit: 0, balance: 1500 }],
        },
      },
    });
  });

  it('asks for a party, then puts the choice in the address and loads the statement', async () => {
    renderAt('/statements');
    expect(screen.getByText('Choose a customer to see their statement.')).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: 'c-1' } });
    expect(screen.getByTestId('where')).toHaveTextContent('?customer=c-1');
    const statement = await screen.findByTestId('statement');
    expect(get).toHaveBeenCalledWith('/statements/customers/c-1', { params: { date_from: undefined, date_to: undefined } });
    expect(statement).toHaveTextContent('Opening balance: 1,000.00');
    expect(statement).toHaveTextContent('Closing balance: 1,500.00');
    expect(within(statement).getByText('INV-00003')).toBeInTheDocument();
  });

  it('opens a supplier statement for a period straight from a link', async () => {
    renderAt('/statements?supplier=s-1&from=2026-04-01&to=2026-11-30');
    await screen.findByTestId('statement');
    expect(get).toHaveBeenCalledWith('/statements/suppliers/s-1', { params: { date_from: '2026-04-01', date_to: '2026-11-30' } });
    expect(screen.getByLabelText('Supplier')).toHaveValue('s-1');
    // Collections email customers only.
    expect(screen.queryByRole('link', { name: 'Email statements' })).not.toBeInTheDocument();
  });

  it('switching to suppliers clears the customer picked', async () => {
    renderAt('/statements?customer=c-1');
    await screen.findByTestId('statement');
    expect(screen.getByRole('link', { name: 'Email statements' })).toHaveAttribute('href', '/accounting/collections');
    fireEvent.change(screen.getByLabelText('Statement of a'), { target: { value: 'supplier' } });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('?kind=supplier'));
    expect(screen.getByText('Choose a supplier to see their statement.')).toBeInTheDocument();
  });

  it('offers no supplier statements without supplier bill and payment permissions (ASVS V8.2.1)', async () => {
    useAuthStore.setState({ user: { ...accountant, permissions: ['report:view', 'customer_payment:read'] } });
    renderAt('/statements?supplier=s-1');
    // A supplier link falls back to a customer statement, and Supplier is not offered.
    expect(screen.getByText('Choose a customer to see their statement.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Statement of a')).queryByRole('option', { name: 'Supplier' })).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalledWith('/statements/suppliers/s-1', expect.anything());
  });

  it('offers no statements at all to shop:read and report:view alone (SALES, VIEWER)', () => {
    useAuthStore.setState({ user: { ...accountant, role: 'SALES', permissions: ['shop:read', 'report:view'] } });
    renderAt('/statements?customer=c-1');
    expect(screen.getByText(/Statements list payments, which your role does not include/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Statement of a')).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });
});
