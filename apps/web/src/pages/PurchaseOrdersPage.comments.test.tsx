import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { PurchaseOrdersPage } from './PurchaseOrdersPage';

const ORDER = {
  id: 'po1', poNumber: 'PO-0001', poDate: '2027-01-12T00:00:00.000Z', supplier: 'Acme Foods', shopId: 's1', status: 'DRAFT',
  lifecycleStatus: 'DRAFT', totalValue: 0, currency: 'INR', remarks: 'Deliver to the back door', items: [], customFields: {},
};

vi.mock('@/api/client', () => ({
  api: {
    get: async (url: string) => ({ data: { success: true, data: url === '/purchase-orders/po1' ? ORDER : [] } }),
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
