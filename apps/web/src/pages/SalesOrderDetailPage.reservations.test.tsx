import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SalesOrderDetailPage } from './SalesOrderDetailPage';
import type { SalesOrder } from '@/hooks/use-sales-orders';

const cancel = vi.fn().mockResolvedValue({});
const fulfil = vi.fn().mockResolvedValue({});
const close = vi.fn().mockResolvedValue({});
const state: { order: SalesOrder | undefined } = { order: undefined };
const base = {
  id: 'so-1',
  soNumber: 'SO-1',
  orderDate: '2027-01-16',
  customerId: 'c1',
  shopId: 's1',
  status: 'CONFIRMED',
  customer: { id: 'c1', customerName: 'Asha' },
  items: [{ id: 'i1', productId: 'p1', quantity: '6', shippedQty: '0', uom: 'PCS', unitPrice: '50', lineValue: '300', product: { id: 'p1', productCode: 'TEE-S', description: 'Tee' } }],
  invoices: [],
  stockReservations: [{ salesOrderItemId: 'i1', quantity: '6', reservedQuantity: '6', status: 'OPEN', releaseReason: null }],
} as unknown as SalesOrder;

vi.mock('@/components/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));
vi.mock('@/hooks/use-sales-orders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-sales-orders')>()),
  useSalesOrder: () => ({ data: state.order, isLoading: false, isError: false }),
  useConfirmSalesOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFulfillSalesOrder: () => ({ mutateAsync: fulfil, isPending: false }),
  useCancelSalesOrder: () => ({ mutateAsync: cancel, isPending: false }),
  useCloseSalesOrder: () => ({ mutateAsync: close, isPending: false }),
}));
const inStock = [{ id: 'sn-1', serial: 'PH-1' }, { id: 'sn-2', serial: 'PH-2' }];
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: inStock }),
}));
vi.mock('@/hooks/use-invoices', () => ({ useCreateInvoice: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/hooks/use-custom-fields', () => ({ useCustomFields: () => [] }));
const modules: { on: string[] } = { on: [] };
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.on.includes(key), useCustomModuleLabel: () => () => null }));
const createNote = vi.fn().mockResolvedValue({ id: 'dn-9', dnNumber: 'DLV00009' });
vi.mock('@/hooks/use-delivery-notes', () => ({ useCreateDeliveryNote: () => ({ mutateAsync: createNote, isPending: false }) }));
vi.mock('@/hooks/use-document-title-override', () => ({ useDocumentTitleOverride: () => undefined }));
vi.mock('@/hooks/use-document-email-history', () => ({ useDocumentEmailHistory: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-document-send', () => ({ useSendDocumentEmail: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/components/shared/DocumentEmailHistoryPanel', () => ({ DocumentEmailHistoryPanel: () => null }));
vi.mock('@/components/documents/DocumentWhatsAppPanel', () => ({ DocumentWhatsAppPanel: () => null }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/sales/so-1']}>
        <Routes>
          <Route path="/sales/:id" element={<SalesOrderDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('SalesOrderDetailPage reservations (B3.5a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.order = base;
    modules.on = [];
  });

  it('shows the stock held for a confirmed order and cancels it when nothing has shipped', () => {
    renderPage();
    expect(screen.getByTestId('so-reserved')).toHaveTextContent('6 units of stock reserved for this order');
    expect(screen.queryByRole('button', { name: 'Close short' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    expect(cancel).toHaveBeenCalledWith('so-1');
  });

  it('closes a part-shipped order short instead', () => {
    state.order = { ...base, items: [{ ...base.items![0], shippedQty: '2' }], stockReservations: [{ salesOrderItemId: 'i1', quantity: '4', reservedQuantity: '6', status: 'OPEN', releaseReason: null }] } as SalesOrder;
    renderPage();
    expect(screen.getByTestId('so-reserved')).toHaveTextContent('4 units');
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close short' }));
    expect(close).toHaveBeenCalledWith('so-1');
  });

  it('shows neither for an order no longer open, and no hold once released', () => {
    state.order = { ...base, status: 'CANCELLED', stockReservations: [{ salesOrderItemId: 'i1', quantity: '0', reservedQuantity: '6', status: 'RELEASED', releaseReason: 'CANCELLED' }] } as SalesOrder;
    renderPage();
    expect(screen.queryByTestId('so-reserved')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close short' })).toBeNull();
  });

  it('with Dispatch on, makes a delivery note instead of fulfilling, and lists its notes (B3.5b)', async () => {
    modules.on = ['dispatch'];
    state.order = { ...base, deliveryNotes: [{ id: 'dn-1', dnNumber: 'DLV00001', dnDate: '2027-01-17', status: 'POSTED' }] } as SalesOrder;
    renderPage();
    expect(screen.queryByRole('button', { name: 'Fulfill Order' })).toBeNull();
    expect(screen.getByRole('link', { name: /DLV00001/ })).toHaveAttribute('href', '/delivery-notes?record=dn-1');
    fireEvent.click(screen.getByRole('button', { name: 'Create delivery note' }));
    await vi.waitFor(() => expect(createNote).toHaveBeenCalledWith('so-1'));
  });

  it('without Dispatch, fulfils as before', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Fulfill Order' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create delivery note' })).toBeNull();
  });

  it('leaves the whole-order invoice out once the order is delivered on notes (B3.5c)', () => {
    modules.on = ['dispatch'];
    state.order = { ...base, deliveryNotes: [{ id: 'dn-1', dnNumber: 'DLV00001', dnDate: '2027-01-17', status: 'POSTED' }] } as SalesOrder;
    const { unmount } = renderPage();
    expect(screen.queryByRole('button', { name: 'Generate Invoice' })).toBeNull();
    unmount();
    state.order = { ...base, deliveryNotes: [{ id: 'dn-1', dnNumber: 'DLV00001', dnDate: '2027-01-17', status: 'DRAFT' }] } as SalesOrder;
    renderPage();
    expect(screen.getByRole('button', { name: 'Generate Invoice' })).toBeInTheDocument();
  });

  it('asks for the serials of a serialised line before fulfilling, and sends them (B3.7b)', async () => {
    modules.on = ['serials'];
    state.order = { ...base, stockReservations: [], items: [{ ...base.items![0], quantity: '1', product: { id: 'p1', productCode: 'PHONE', description: 'Phone', isSerialised: true } }] } as SalesOrder;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Fulfill Order' }));
    expect(fulfil).not.toHaveBeenCalled();
    const panel = screen.getByTestId('fulfil-serials');
    fireEvent.click(within(panel).getByRole('button', { name: 'PH-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Fulfill with these serials' }));
    await waitFor(() => expect(fulfil).toHaveBeenCalledWith({ id: 'so-1', lines: [{ itemId: 'i1', serialNumbers: ['PH-1'] }] }));
  });

  it('fulfils straight away with no serialised lines', async () => {
    modules.on = ['serials'];
    state.order = { ...base, stockReservations: [] } as SalesOrder;
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Fulfill Order' }));
    await waitFor(() => expect(fulfil).toHaveBeenCalledWith('so-1'));
    expect(screen.queryByTestId('fulfil-serials')).toBeNull();
  });
});
