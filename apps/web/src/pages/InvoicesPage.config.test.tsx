import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import type { MeConfig } from '@/api/me-config';
import { useAuthStore } from '@/store/authStore';
import { InvoicesPage } from './InvoicesPage';
import { pickProduct } from '@/test/product-picker';
import { changeField } from '@/test/choose';

// jsdom has no matchMedia; the breadcrumb bar uses it to pick a compact layout.
beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

const mutateAsync = vi.fn();
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-invoices', () => ({
  useInvoices: () => ({ data: [{ id: 'inv-1', invoiceNumber: 'INV-00001', invoiceDate: '2026-11-10', customerId: 'cu1', status: 'ISSUED', kind: 'INVOICE', totalValue: '1180' }] }),
  useCreateInvoice: () => ({ mutateAsync, isPending: false }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'cu1', customerName: 'Acme', shopId: 's1' }] }) }));
const salesOrders: { id: string; customerId: string; shopId: string; totalValue: number }[] = [];
vi.mock('@/hooks/use-sales-orders', () => ({ useSalesOrders: () => ({ data: salesOrders }), useSalesOrder: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({ data: { items: [{ id: 'p1', productCode: 'W-1', description: 'Widget', uom: 'PCS', sellingPrice: 100, gstRate: 18 }] } }),
}));
vi.mock('@/components/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // A plain select keeps the test independent of the combobox implementation.
  DocumentReferenceSelect: ({ items, value, onValueChange, placeholder }: { items: { id: string; customerName?: string }[]; value: string; onValueChange: (v: string) => void; placeholder: string }) => (
    <select aria-label={placeholder} value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="">—</option>
      {items.map((i) => <option key={i.id} value={i.id}>{i.customerName ?? i.id}</option>)}
    </select>
  ),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/accounting/use-payment-terms', () => ({
  usePaymentTerms: () => ({ data: [{ id: 't-30', name: 'Net 30', isActive: true, items: [] }, { id: 't-old', name: 'Old', isActive: false, items: [] }] }),
}));
// The other lists the form asks the server for. This file is about the organisation's field config, so each answers
// with nothing: no dimensions, no shops, no currencies or rates, no other units, no suggested prices.
vi.mock('@/hooks/accounting/use-dimensions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({ data: [] }),
}));
vi.mock('@/hooks/use-shops', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-shops')>()),
  useShops: () => ({ data: [] }),
}));
vi.mock('@/hooks/accounting/use-exchange-rates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-exchange-rates')>()),
  useCurrencies: () => ({ data: undefined }),
  useExchangeRates: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-units', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-units')>()),
  useProductUnits: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-suggested-prices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-suggested-prices')>()),
  SuggestedPricesFeed: () => null,
}));

function withInvoiceConfig(config: Partial<MeConfig['modules'][string]['config']>) {
  useAuthStore.getState().setSession('tok', { id: 'u1', email: 'u@e.com', name: 'U', role: 'OWNER', shopId: 's1', companyId: 'c1', permissions: [] });
  useAuthStore.getState().setMeConfig({
    userId: 'u1',
    etag: null,
    data: {
      version: 1,
      modules: { invoices: { usable: true, label: 'Invoices', config: { mandatoryFields: [], hiddenFields: [], ...config } } },
      sidebar: [],
      preferences: {},
    },
  });
}

const renderCreate = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/invoices/new']}>
        <InvoicesPage createOnly />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('InvoicesPage with organisation field config', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clear();
  });

  it('shows due date and remarks as optional with no config (today)', () => {
    renderCreate();
    expect(screen.getByLabelText('Due Date')).not.toBeRequired();
    expect(screen.getByLabelText('Remarks')).toBeInTheDocument();
  });

  it('leaves hidden fields out of the form and the payload', async () => {
    withInvoiceConfig({ hiddenFields: ['remarks'] });
    mutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderCreate();
    expect(screen.queryByLabelText('Remarks')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Select customer'), 'cu1');
    pickProduct(screen.getByLabelText('Line 1 product'), 'W-1');
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(mutateAsync).toHaveBeenCalledWith(expect.not.objectContaining({ remarks: expect.anything() }));
  });

  it('sends the lines, not a total, and previews the GST', async () => {
    mutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderCreate();
    await user.selectOptions(screen.getByLabelText('Select customer'), 'cu1');
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(toast.error).toHaveBeenCalledWith('Add at least one line');

    pickProduct(screen.getByLabelText('Line 1 product'), 'W-1');
    await user.clear(screen.getByLabelText('Line 1 quantity'));
    await user.type(screen.getByLabelText('Line 1 quantity'), '2');
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    await user.type(screen.getByLabelText('Line 2 description'), 'Delivery');
    await user.type(screen.getByLabelText('Line 2 unit price'), '50');
    // 2 × 100 at 18% plus 50 with no GST.
    expect(screen.getByTestId('invoice-estimate')).toHaveTextContent('286.00');
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'cu1',
        // The GST rate is left to the server: the product's HSN rate (GST setup), else its own 18%.
        items: [
          { productId: 'p1', description: 'Widget', quantity: 2, unitPrice: 100 },
          { description: 'Delivery', quantity: 1, unitPrice: 50 },
        ],
      }),
    );
    expect(mutateAsync.mock.calls[0][0]).not.toHaveProperty('totalValue');
  });

  it("takes a sales order's lines and total instead of lines entered", async () => {
    salesOrders.splice(0, salesOrders.length, { id: 'so1', customerId: 'cu1', shopId: 's1', totalValue: 236 });
    mutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderCreate();
    await user.selectOptions(screen.getByLabelText('Select sales order'), 'so1');
    expect(screen.getByTestId('invoice-from-order')).toHaveTextContent('236.00');
    expect(screen.queryByLabelText('Line 1 product')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ salesOrderId: 'so1', customerId: 'cu1' }));
    expect(mutateAsync.mock.calls[0][0]).not.toHaveProperty('items');
    salesOrders.splice(0, salesOrders.length);
  });

  it('sends the chosen payment terms, and lets an approver go over a credit limit', async () => {
    useAuthStore.getState().setSession('tok', { id: 'u1', email: 'u@e.com', name: 'U', role: 'OWNER', shopId: 's1', companyId: 'c1', permissions: ['accounting:approve'] });
    const overLimit = { response: { status: 409, data: { error: { message: 'This invoice takes Acme to 2100.00 owed, over their credit limit of 2000.00' } } } };
    mutateAsync.mockRejectedValueOnce(overLimit).mockResolvedValueOnce({});
    const user = userEvent.setup();
    renderCreate();
    await user.selectOptions(screen.getByLabelText('Select customer'), 'cu1');
    pickProduct(screen.getByLabelText('Line 1 product'), 'W-1');
    changeField(await screen.findByLabelText('Payment terms'), { target: { value: 't-30' } });
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(mutateAsync).toHaveBeenLastCalledWith(expect.objectContaining({ paymentTermsTemplateId: 't-30', overrideCreditLimit: undefined }));
    expect(screen.getByRole('alert')).toHaveTextContent('over their credit limit of 2000.00');
    expect(toast.error).not.toHaveBeenCalled();
    await user.click(screen.getByLabelText('Go over the credit limit for this invoice'));
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(mutateAsync).toHaveBeenLastCalledWith(expect.objectContaining({ overrideCreditLimit: true }));
  });

  it('makes a debit note against one of the customer\'s invoices, with its own lines', async () => {
    mutateAsync.mockResolvedValue({});
    const user = userEvent.setup();
    renderCreate();
    await user.click(screen.getByRole('button', { name: /Debit note/ }));
    expect(screen.queryByLabelText('Select sales order')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Select customer'), 'cu1');
    changeField(screen.getByLabelText('Against invoice'), { target: { value: 'inv-1' } });
    pickProduct(screen.getByLabelText('Line 1 product'), 'W-1');
    await user.click(screen.getByRole('button', { name: 'Create Debit Note' }));
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ kind: 'DEBIT_NOTE', againstInvoiceId: 'inv-1', customerId: 'cu1', items: [expect.objectContaining({ productId: 'p1' })] }));
  });

  it('marks mandatory fields and blocks creating without them', async () => {
    withInvoiceConfig({ mandatoryFields: ['dueDate'] });
    const user = userEvent.setup();
    renderCreate();
    expect(screen.getByLabelText('Due Date *')).toBeRequired();

    await user.selectOptions(screen.getByLabelText('Select customer'), 'cu1');
    await user.click(screen.getByRole('button', { name: 'Create Invoice' }));
    expect(toast.error).toHaveBeenCalledWith('Fill in the required field: Due Date');
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('InvoicesPage list', () => {
  it('opens an invoice from anywhere on its row', async () => {
    useAuthStore.getState().clear();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/invoices']}>
          <Routes>
            <Route path="/invoices" element={<InvoicesPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const row = screen.getByRole('link', { name: 'INV-00001' }).closest('tr')!;
    await userEvent.click(row.cells[1]);
    expect(screen.getByTestId('where')).toHaveTextContent('/invoices/inv-1');
  });
});
