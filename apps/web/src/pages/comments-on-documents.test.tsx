import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { productKeys } from '@/hooks/use-products';
import { clearOutbox } from '@/lib/comment-outbox';
import { useAuthStore } from '@/store/authStore';
import { DeliveryNotesPage } from './DeliveryNotesPage';
import { GoodsIssueCreatePage } from './GoodsIssueCreatePage';
import { GoodsIssuePage } from './GoodsIssuePage';
import { QuotationsPage } from './QuotationsPage';
import { ReturnsPage } from './ReturnsPage';
import { SalesOrderDetailPage } from './SalesOrderDetailPage';
import { SalesPage } from './SalesPage';
import { StockTransfersPage } from './StockTransfersPage';
import { NewStocktakePage } from './stocktake/NewStocktakePage';
import { StocktakeDetailPage } from './stocktake/StocktakeDetailPage';

const server = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, post: vi.fn(), postComment: vi.fn() }));
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment: server.postComment }));
vi.mock('@/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: { success: true, data: server.answers[url.split('?')[0]] ?? [] } }),
    post: server.post,
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId }: { kind: string; recordId: string }) => <div data-testid="comments-panel">{kind}:{recordId}</div>,
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

const shop = { id: 's1', shopNumber: 'S1', shopName: 'Main' };
const day = '2027-01-12T00:00:00.000Z';

beforeEach(() => {
  server.answers = {};
  // A person who may only read: the comments are theirs to add all the same.
  useAuthStore.setState({ user: { id: 'u1', name: 'Viewer', role: 'VIEWER', permissions: ['shop:read'], companyId: 'c1', shopId: 's1' } as never });
});

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function open(page: React.ReactElement, address = '/', route = '*', client = newClient()) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <Routes>
          <Route path={route} element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const panel = () => screen.findByTestId('comments-panel');

describe('comments on the other documents', () => {
  it('are on a goods issue that is open', async () => {
    server.answers['/goods-issues/gi1'] = { id: 'gi1', giNumber: 'GI-1', giDate: day, shopId: 's1', shop, status: 'POSTED', issueReason: 'Usage', issueType: 'Usage', items: [], customFields: {} };
    open(<GoodsIssuePage />, '/goods-issues?record=gi1');
    expect(await panel()).toHaveTextContent('goods-issues:gi1');
  });

  it('are on a supplier return that is open', async () => {
    const ret = { id: 'ret1', returnNumber: 'RET-1', returnDate: day, shopId: 's1', supplierName: 'Ravi Traders', status: 'SUBMITTED', items: [] };
    server.answers['/returns/supplier'] = [ret];
    server.answers['/returns/supplier/ret1'] = ret;
    open(<ReturnsPage />, '/returns');
    fireEvent.click(await screen.findByRole('button', { name: 'View RET-1' }));
    expect(await panel()).toHaveTextContent('returns/supplier:ret1');
  });

  it('are behind View on a stock transfer, whatever its status', async () => {
    server.answers['/stock-transfers'] = [{ id: 'st1', transferNumber: 'ST-1', transferDate: day, fromShopId: 's1', toShopId: 's2', fromShop: shop, toShop: { id: 's2', shopNumber: 'S2', shopName: 'Branch' }, status: 'POSTED', itemCount: 1, notes: 'By van' }];
    open(<StockTransfersPage />, '/stock-transfers');
    fireEvent.click(await screen.findByRole('button', { name: 'View ST-1' }));
    expect(await panel()).toHaveTextContent('stock-transfers:st1');
    expect(screen.getByRole('dialog')).toHaveTextContent('By van');
  });

  it('are on a stock count', async () => {
    server.answers['/stocktakes/sc1'] = { id: 'sc1', sessionNumber: 'SC-1', shopId: 's1', shop, countType: 'FULL', status: 'CANCELLED', items: [], people: [], assignedCounterIds: [], startedById: 'u2', approvalAssigneeId: 'u3' };
    open(<StocktakeDetailPage />, '/stocktakes/sc1', '/stocktakes/:id');
    expect(await panel()).toHaveTextContent('stocktakes:sc1');
  });

  it('are on a price quote that is open', async () => {
    server.answers['/sales-quotations'] = [{ id: 'q1', quoteNumber: 'QT-1', quoteDate: day, shopId: 's1', customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'ACCEPTED', items: [], totalAmount: 0 }];
    open(<QuotationsPage />, '/quotations');
    fireEvent.click((await screen.findAllByRole('button', { name: /QT-1/ }))[0]);
    expect(await panel()).toHaveTextContent('sales-quotations:q1');
  });

  it('are on a customer order', async () => {
    server.answers['/sales-orders/so1'] = { id: 'so1', soNumber: 'SO-1', orderDate: day, shopId: 's1', shop, customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'CLOSED', items: [], customFields: {} };
    open(<SalesOrderDetailPage />, '/sales/so1', '/sales/:id');
    expect(await panel()).toHaveTextContent('sales-orders:so1');
  });

  it('sit apart from the customer order’s printed note', async () => {
    server.answers['/sales-orders/so1'] = { id: 'so1', soNumber: 'SO-1', orderDate: day, shopId: 's1', shop, customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'CLOSED', remarks: 'Leave at the gate', items: [], customFields: {} };
    open(<SalesOrderDetailPage />, '/sales/so1', '/sales/:id');
    expect(await screen.findByText('Note on printed document')).toBeInTheDocument();
    expect(screen.queryByText('Notes')).not.toBeInTheDocument();
  });

  it('do not call a converted order’s own line a printed note', async () => {
    server.answers['/sales-orders/so1'] = { id: 'so1', soNumber: 'SO-1', orderDate: day, shopId: 's1', shop, customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'CLOSED', remarks: null, salesQuotation: { id: 'q1', quoteNumber: 'QT-1' }, items: [], customFields: {} };
    open(<SalesOrderDetailPage />, '/sales/so1', '/sales/:id');
    expect(await screen.findByText('Converted from Quotation QT-1')).toBeInTheDocument();
    expect(screen.queryByText('Note on printed document')).not.toBeInTheDocument();
  });

  it('are on a delivery note that is open', async () => {
    server.answers['/delivery-notes/dn1'] = { id: 'dn1', dnNumber: 'DN-1', dnDate: '2027-01-17', status: 'CANCELLED', notes: null, shopId: 's1', salesOrderId: 'so1', shop, customer: { id: 'cu1', customerName: 'Meena Stores' }, salesOrder: { id: 'so1', soNumber: 'SO-1' }, items: [] };
    open(<DeliveryNotesPage />, '/delivery-notes?record=dn1');
    expect(await panel()).toHaveTextContent('delivery-notes:dn1');
  });
});

/** What a create form would have kept from being filled in: the quickest way to a form ready to save. */
const filledIn = (form: string, value: unknown) =>
  localStorage.setItem(`softdigit:draft:c1:u1:${form}`, JSON.stringify({ value, savedAt: new Date().toISOString() }));

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const product = { id: 'p1', productCode: 'OIL-01', description: 'Coconut Oil 1L', uom: 'PCS', isActive: true, stockByShop: { s1: 20 }, totalStock: 20, plants: [] };

describe('a comment written while the record is made', () => {
  beforeEach(() => {
    localStorage.clear();
    clearOutbox();
    server.post.mockReset();
    server.postComment.mockReset();
    server.post.mockResolvedValue({ data: { success: true, data: { id: 'new1', giNumber: 'GI-9', quoteNumber: 'QT-9', soNumber: 'SO-9', transferNumber: 'ST-9', returnNumber: 'RET-9', sessionNumber: 'SC-9' } } });
    server.postComment.mockResolvedValue({ sent: true, failed: 0 });
    useAuthStore.setState({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], companyId: 'c1', shopId: 's1' } as never });
    server.answers = {
      '/shops': [shop, { id: 's2', shopNumber: 'S2', shopName: 'Branch' }],
      '/products': [product],
      '/customers': [{ id: 'cu1', customerName: 'Meena Stores', shopId: 's1' }],
      '/customers/cu1': { id: 'cu1', customerName: 'Meena Stores', shopId: 's1' },
      '/stocktakes/approvers': [{ id: 'a1', name: 'Anita', role: 'SHOP_ADMIN' }],
    };
  });

  const write = () => fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Count the back room too' } });
  const press = async (name: string) => {
    await waitFor(() => expect(screen.getAllByRole('button', { name })[0]).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name })[0]);
    });
  };
  const posted = (kind: string) =>
    waitFor(() => expect(server.postComment).toHaveBeenCalledWith(kind, 'new1', expect.objectContaining({ body: 'Count the back room too' }), expect.any(Function)));

  const issue = { issueType: 'Usage', salesOrderId: '', shopId: 's1', giDate: today(), storageLocationId: '', notes: '', otherReason: 'For the office', lines: [{ productId: 'p1', productLabel: 'OIL-01', soQty: 0, batch: '', issueQty: '1', uom: 'PCS' }] };

  it.each(['Save as draft', 'Create and post'])('goes with a new goods issue (%s)', async (button) => {
    filledIn('goods-issue', issue);
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    await screen.findByDisplayValue('For the office');
    write();
    await press(button);
    await posted('goods-issues');
  });

  it('is sent before the goods issue is posted, so a failed post does not lose it', async () => {
    const calls: string[] = [];
    server.post.mockImplementation(async (url: string) => {
      calls.push(url);
      if (url.endsWith('/post')) throw new Error('no stock');
      return { data: { success: true, data: { id: 'new1', giNumber: 'GI-9' } } };
    });
    server.postComment.mockImplementation(async () => {
      calls.push('comment');
      return { sent: true, failed: 0 };
    });
    filledIn('goods-issue', issue);
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    await screen.findByDisplayValue('For the office');
    write();
    await press('Create and post');
    await waitFor(() => expect(calls).toEqual(['/goods-issues', 'comment', '/goods-issues/new1/post']));
  });

  it('calls the goods issue’s printed box what it is', async () => {
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    expect(await screen.findByLabelText('Note on printed document')).toBeInTheDocument();
    expect(screen.queryByLabelText('Notes')).not.toBeInTheDocument();
  });

  it('calls the supplier return’s printed box what it is', async () => {
    open(<ReturnsPage createOnly />, '/returns/new');
    expect(await screen.findByLabelText('Note on printed document')).not.toHaveAttribute('placeholder', expect.stringContaining('Internal'));
    expect(screen.queryByText('Remarks')).not.toBeInTheDocument();
  });

  it('calls the customer order’s printed box what it is', async () => {
    open(<SalesPage createOnly />, '/sales/new');
    expect(await screen.findByLabelText('Note on printed document')).toBeInTheDocument();
    expect(screen.queryByLabelText('Notes')).not.toBeInTheDocument();
  });

  it('is still there after leaving the form and coming back, until the draft is discarded', async () => {
    const box = () => screen.findByLabelText('Comment');
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    fireEvent.change(await box(), { target: { value: 'Count the back room too' } });
    cleanup();
    filledIn('goods-issue', issue);
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    expect(await box()).toHaveValue('Count the back room too');
    fireEvent.click(await screen.findByRole('button', { name: 'Discard draft' }));
    expect(await box()).toHaveValue('');
  });

  it('is thrown away with the rest when the person cancels and discards', async () => {
    const box = () => screen.findByLabelText('Comment');
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    fireEvent.change(await box(), { target: { value: 'Count the back room too' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, discard' }));
    cleanup();
    open(<GoodsIssueCreatePage />, '/goods-issues/new');
    expect(await box()).toHaveValue('');
  });

  it('goes with a new supplier return', async () => {
    server.answers['/goods-receipts'] = [{ id: 'gr1', grNumber: 'GR-1', status: 'POSTED', shopId: 's1', items: [] }];
    server.answers['/goods-receipts/gr1'] = { id: 'gr1', grNumber: 'GR-1', status: 'POSTED', shopId: 's1', items: [{ id: 'gri1', productId: 'p1', quantity: 5, uom: 'PCS', product }] };
    open(<ReturnsPage createOnly />, '/returns/new?grId=gr1');
    fireEvent.click(await screen.findByLabelText('Return OIL-01'));
    fireEvent.change(screen.getByLabelText('Return quantity for OIL-01'), { target: { value: '2' } });
    write();
    await press('Save Draft');
    await posted('returns/supplier');
  });

  it('goes with a new stock transfer', async () => {
    filledIn('stock-transfer', { fromShopId: 's1', toShopId: 's2', fromStorageLocationId: '', toStorageLocationId: '', transferDate: today(), notes: '', lines: [{ productId: 'p1', quantity: 1, uom: 'PCS' }] });
    open(<StockTransfersPage createOnly />, '/stock-transfers/new');
    write();
    await press('Save draft transfer');
    await posted('stock-transfers');
  });

  it('goes with a new stock count', async () => {
    open(<NewStocktakePage />, '/stocktakes/new');
    await screen.findByRole('option', { name: /Anita/ });
    fireEvent.change(screen.getByLabelText('Approver'), { target: { value: 'a1' } });
    write();
    await press('Create count');
    await posted('stocktakes');
  });

  it.each(['Save as Draft', 'Create & Send'])('goes with a new price quote (%s)', async (button) => {
    filledIn('quotation', { form: { customerId: 'cu1', validUntil: '' }, items: [{ productId: 'p1', quantity: 1, unitPrice: 10, uom: 'PCS' }] });
    // The list of products is already loaded: the form drops a restored line whose product it has not seen yet.
    const client = newClient();
    client.setQueryData(productKeys.list({ shopId: 's1', isActive: true, limit: 500, page: 1 }), { items: [product], total: 1 });
    open(<QuotationsPage createOnly />, '/quotations/new', '*', client);
    write();
    await press(button);
    await posted('sales-quotations');
  });

  it('goes with a new customer order', async () => {
    filledIn('sales-order', {
      form: { customerId: 'cu1', quotationId: '', expectedDate: '', paymentTerms: '', deliveryAddress: '', notes: '', placeOfSupply: '', items: [{ productId: 'p1', quantity: '1', unitPrice: '10', uom: 'PCS', cgstPercent: '0', sgstPercent: '0', igstPercent: '0' }] },
      useMasterAddress: false,
    });
    open(<SalesPage createOnly />, '/sales/new');
    write();
    await press('Create Sales Order');
    await posted('sales-orders');
  });
});

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

/** The row holding the record's own button or number, and a cell of it with nothing to press. */
const cellOf = (el: HTMLElement, at: number) => el.closest('tr')!.cells[at];

describe('a click anywhere on a list row', () => {
  it('opens a goods issue', async () => {
    const gi = { id: 'gi1', giNumber: 'GI-1', giDate: day, shopId: 's1', shop, status: 'POSTED', issueReason: 'Usage', issueType: 'Usage', items: [], customFields: {} };
    server.answers['/goods-issues'] = [gi];
    server.answers['/goods-issues/gi1'] = gi;
    open(<GoodsIssuePage />, '/goods-issues');
    fireEvent.click(cellOf(await screen.findByRole('button', { name: 'GI-1' }), 1));
    expect(await panel()).toHaveTextContent('goods-issues:gi1');
  });

  it('opens a supplier return', async () => {
    const ret = { id: 'ret1', returnNumber: 'RET-1', returnDate: day, shopId: 's1', supplierName: 'Ravi Traders', status: 'SUBMITTED', items: [] };
    server.answers['/returns/supplier'] = [ret];
    server.answers['/returns/supplier/ret1'] = ret;
    open(<ReturnsPage />, '/returns');
    fireEvent.click(await screen.findByRole('cell', { name: 'Ravi Traders' }));
    expect(await panel()).toHaveTextContent('returns/supplier:ret1');
  });

  it('opens a stock transfer', async () => {
    server.answers['/stock-transfers'] = [{ id: 'st1', transferNumber: 'ST-1', transferDate: day, fromShopId: 's1', toShopId: 's2', fromShop: shop, toShop: { id: 's2', shopNumber: 'S2', shopName: 'Branch' }, status: 'POSTED', itemCount: 1, notes: 'By van' }];
    open(<StockTransfersPage />, '/stock-transfers');
    fireEvent.click(cellOf(await screen.findByRole('button', { name: 'View ST-1' }), 1));
    expect(screen.getByRole('dialog')).toHaveTextContent('By van');
  });

  it('opens a price quote', async () => {
    server.answers['/sales-quotations'] = [{ id: 'q1', quoteNumber: 'QT-1', quoteDate: day, shopId: 's1', customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'ACCEPTED', items: [], totalAmount: 0 }];
    open(<QuotationsPage />, '/quotations');
    fireEvent.click(await screen.findByRole('cell', { name: 'Meena Stores' }));
    expect(await panel()).toHaveTextContent('sales-quotations:q1');
  });

  it('opens a customer order', async () => {
    server.answers['/sales-orders'] = [{ id: 'so1', soNumber: 'SO-1', orderDate: day, shopId: 's1', shop, customerId: 'cu1', customer: { id: 'cu1', customerName: 'Meena Stores' }, status: 'CLOSED', items: [], customFields: {} }];
    render(
      <QueryClientProvider client={newClient()}>
        <MemoryRouter initialEntries={['/sales']}>
          <Routes>
            <Route path="/sales" element={<SalesPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('cell', { name: 'Meena Stores' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/sales/so1');
  });
});
