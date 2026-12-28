import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { DeliveryNotesPage } from './DeliveryNotesPage';
import { GoodsIssuePage } from './GoodsIssuePage';
import { QuotationsPage } from './QuotationsPage';
import { ReturnsPage } from './ReturnsPage';
import { SalesOrderDetailPage } from './SalesOrderDetailPage';
import { StockTransfersPage } from './StockTransfersPage';
import { StocktakeDetailPage } from './stocktake/StocktakeDetailPage';

const server = vi.hoisted(() => ({ answers: {} as Record<string, unknown> }));
vi.mock('@/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: { success: true, data: server.answers[url.split('?')[0]] ?? [] } }),
    post: vi.fn(),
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

function open(page: React.ReactElement, address = '/', route = '*') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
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

  it('are on a delivery note that is open', async () => {
    server.answers['/delivery-notes/dn1'] = { id: 'dn1', dnNumber: 'DN-1', dnDate: '2027-01-17', status: 'CANCELLED', notes: null, shopId: 's1', salesOrderId: 'so1', shop, customer: { id: 'cu1', customerName: 'Meena Stores' }, salesOrder: { id: 'so1', soNumber: 'SO-1' }, items: [] };
    open(<DeliveryNotesPage />, '/delivery-notes?record=dn1');
    expect(await panel()).toHaveTextContent('delivery-notes:dn1');
  });
});
