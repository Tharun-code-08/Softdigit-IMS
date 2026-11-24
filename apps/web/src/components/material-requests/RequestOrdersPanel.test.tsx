import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RequestOrdersPanel } from './RequestOrdersPanel';
import type { MaterialRequest } from '@/hooks/use-material-requests';

const makePo = vi.fn();
const makeRfq = vi.fn();
const makeTransfer = vi.fn();
const navigate = vi.fn();
const perms: { allowed: string[] } = { allowed: [] };
vi.mock('react-router-dom', async (importOriginal) => ({ ...(await importOriginal<typeof import('react-router-dom')>()), useNavigate: () => navigate }));
vi.mock('@/hooks/use-material-requests', () => ({
  useMakePurchaseOrder: () => ({ mutate: makePo, isPending: false }),
  useMakeRfq: () => ({ mutate: makeRfq, isPending: false }),
  useMakeTransfer: () => ({ mutate: makeTransfer, isPending: false }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'sup-1', supplierName: 'Acme Traders' }] }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopName: 'Main street' }, { id: 'shop-2', shopName: 'Warehouse' }] }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_u: unknown, p: string) => perms.allowed.includes(p) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const base = { id: 'mr-1', requestNumber: 'MR00001', shopId: 'shop-1', purpose: 'PURCHASE', status: 'APPROVED', purchaseOrders: [], rfqs: [], transfers: [] } as unknown as MaterialRequest;
const renderPanel = (request: MaterialRequest) =>
  render(
    <MemoryRouter>
      <RequestOrdersPanel request={request} />
    </MemoryRouter>,
  );

describe('RequestOrdersPanel (B3.3c)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.allowed = ['purchase_order:create', 'rfq:write', 'stock_transfer:create'];
  });

  it('makes a purchase order from a chosen supplier, or an RFQ, for a request to buy, and opens it', () => {
    renderPanel(base);
    expect(screen.queryByRole('button', { name: 'Create transfer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create purchase order' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'Acme Traders' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create purchase order' }));
    expect(makePo).toHaveBeenCalledWith({ id: 'mr-1', supplier: 'Acme Traders' }, expect.anything());
    makePo.mock.calls[0][1].onSuccess({ id: 'po-9', poNumber: 'PO-9' });
    expect(navigate).toHaveBeenCalledWith('/purchase-orders?record=po-9');
    fireEvent.click(screen.getByRole('button', { name: 'Ask suppliers for prices' }));
    expect(makeRfq).toHaveBeenCalledWith('mr-1', expect.anything());
  });

  it('makes a transfer from another shop for a request to move goods', () => {
    renderPanel({ ...base, purpose: 'TRANSFER' });
    expect(screen.queryByRole('button', { name: 'Create purchase order' })).toBeNull();
    // The request's own shop isn't offered as the source.
    expect(screen.getByLabelText('Move from')).not.toHaveTextContent('Main street');
    fireEvent.change(screen.getByLabelText('Move from'), { target: { value: 'shop-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create transfer' }));
    expect(makeTransfer).toHaveBeenCalledWith({ id: 'mr-1', fromShopId: 'shop-2' }, expect.anything());
  });

  it('lists what was made, and offers nothing more once ordered or without permission', () => {
    const ordered = {
      ...base,
      status: 'ORDERED',
      purchaseOrders: [{ id: 'po-1', poNumber: 'PO-1', status: 'DRAFT', supplier: 'Acme Traders' }],
      rfqs: [{ id: 'rfq-1', rfqNumber: 'RFQ-1', status: 'DRAFT' }],
    } as unknown as MaterialRequest;
    const { unmount } = renderPanel(ordered);
    expect(screen.getByRole('link', { name: 'Purchase order PO-1' })).toHaveAttribute('href', '/purchase-orders?record=po-1');
    expect(screen.getByRole('link', { name: 'Price request RFQ-1' })).toHaveAttribute('href', '/rfqs/rfq-1');
    expect(screen.queryByRole('button')).toBeNull();
    unmount();

    perms.allowed = [];
    const { container } = renderPanel(base);
    expect(container).toBeEmptyDOMElement();
  });
});
