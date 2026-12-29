import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { PurchaseOrdersPage } from './PurchaseOrdersPage';

const ORDER = {
  id: 'po1', poNumber: 'PO-0001', poDate: '2027-01-12T00:00:00.000Z', supplier: 'Acme Foods', shopId: 's1', status: 'DRAFT',
  lifecycleStatus: 'DRAFT', totalValue: 0, currency: 'INR', remarks: 'Deliver to the back door', items: [], customFields: {},
};

const server = vi.hoisted(() => ({ post: vi.fn(), postComment: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment: server.postComment }));
vi.mock('@/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: { success: true, data: url === '/purchase-orders/po1' ? ORDER : (server.answers[url.split('?')[0]] ?? []) } }),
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

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], companyId: 'c1', shopId: null } as never });
});

describe('PurchaseOrdersPage', () => {
  it('shows the comments of the order that is open, and calls its note what it is', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/purchase-orders?record=po1']}>
          <PurchaseOrdersPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('comments-panel')).toHaveTextContent('purchase-orders:po1');
    expect(screen.getByText('Note on printed document')).toBeInTheDocument();
    expect(screen.queryByText('Remarks')).not.toBeInTheDocument();
  });
});

describe('PurchaseOrdersPage, a new order', () => {
  it('sends the comment with the new order before leaving the page', async () => {
    server.answers = {
      '/shops': [{ id: 's1', shopNumber: 'S1', shopName: 'HQ Store' }],
      '/products': [{ id: 'p1', productCode: 'OIL-01', description: 'Coconut Oil 1L', uom: 'PCS', category: 'OIL', isActive: true, plants: [] }],
    };
    server.post.mockResolvedValue({ data: { success: true, data: { id: 'po9', poNumber: 'PO-0009', shopId: 's1' } } });
    server.postComment.mockResolvedValue({ sent: true, failed: 0 });
    const prefill = { productId: 'p1', shopId: 's1', supplier: 'Acme Foods', orderQty: 5, rate: 100, currentStock: 0, minStockLevel: 0, suggestedQty: 5, hasPriorOrder: false, lastPoNumber: null };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[{ pathname: '/purchase-orders/new', state: { poPrefill: prefill } }]}>
          <PurchaseOrdersPage createOnly />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByDisplayValue('100')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Ask for the new batch' } });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Save as Draft' })[0]);
    });
    await waitFor(() => expect(server.postComment).toHaveBeenCalledWith('purchase-orders', 'po9', expect.objectContaining({ body: 'Ask for the new batch' }), expect.any(Function)));
  });
});

describe('PurchaseOrdersPage, a row of the list', () => {
  const show = () => {
    server.answers = { '/purchase-orders': [ORDER] };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/purchase-orders']}>
          <PurchaseOrdersPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return screen.findByRole('row', { name: /PO-0001/ });
  };
  const opened = async () => expect(await within(await screen.findByRole('dialog')).findByTestId('comments-panel')).toHaveTextContent('purchase-orders:po1');

  it('opens the order when a plain cell is clicked', async () => {
    const row = await show();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(within(row).getByText('Acme Foods'));
    await opened();
  });

  it('opens the same view from View Details, and not from the menu button alone', async () => {
    const user = userEvent.setup();
    const row = await show();
    await user.click(within(row).getByRole('button', { name: 'Actions for PO-0001' }));
    const view = await screen.findByRole('menuitem', { name: 'View Details' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(view);
    await opened();
  });
});
