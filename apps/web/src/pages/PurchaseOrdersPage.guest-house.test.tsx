import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodePoRemarks, parsePoRemarks } from '@/lib/po-document';
import { useAuthStore } from '@/store/authStore';
import { PurchaseOrdersPage } from './PurchaseOrdersPage';

// A draft saved with 5% GST on its one line: 10 × 50.
const PRODUCT = { id: 'p1', productCode: 'OIL-01', description: 'Coconut Oil 1L', uom: 'PCS', category: 'OIL', isActive: true, plants: [], taxPreference: 'TAXABLE', gstRate: 5 };
const DRAFT = {
  id: 'po1', poNumber: 'PO-0001', poDate: '2026-12-28T00:00:00.000Z', supplier: 'Acme Foods', shopId: 's1', status: 'DRAFT', lifecycleStatus: 'DRAFT', totalValue: 500, currency: 'INR', customFields: {},
  remarks: encodePoRemarks('', { lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }] }),
  items: [{ id: 'l1', productId: 'p1', product: PRODUCT, lineDescription: 'Coconut Oil 1L', lineCategory: 'OIL', orderQty: 10, rate: 50, lineValue: 500, currentStock: 0, minStock: 0, suggestedQty: 0 }],
};

const server = vi.hoisted(() => ({ template: null as string | null, saved: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock('@/api/client', () => {
  const save = async (url: string, body: unknown) => {
    server.saved(url, body);
    return { data: { success: true, data: { id: 'po1', poNumber: 'PO-0001', shopId: 's1' } } };
  };
  return {
    api: {
      get: async (url: string) => ({ data: { success: true, data: url === '/company-settings/business.template' ? { value: server.template ?? '' } : (server.answers[url.split('?')[0]] ?? []) } }),
      post: save, put: save, patch: save, delete: vi.fn(),
    },
  };
});
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

beforeEach(() => {
  server.saved.mockReset();
  server.answers = { '/purchase-orders': [DRAFT], '/purchase-orders/po1': DRAFT, '/products': [PRODUCT], '/shops': [{ id: 's1', shopNumber: 'S1', shopName: 'HQ Store' }] };
  useAuthStore.setState({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], companyId: 'c1', shopId: 's1' } as never });
});

const editDraft = async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/purchase-orders']}>
        <PurchaseOrdersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await user.click(within(await screen.findByRole('row', { name: /PO-0001/ })).getByRole('button', { name: 'Actions for PO-0001' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
  await waitFor(() => expect(screen.getByLabelText('Rate, line 1')).toHaveValue(50));
};
const total = (label: string) => within(screen.getByLabelText('Order totals')).getByText(label).nextSibling;

describe('editing a draft order saved with GST', () => {
  it('makes the gross amount the line prices in a guest house, and saves it without GST', async () => {
    server.template = 'guest-house';
    await editDraft();
    await waitFor(() => expect(total('Gross Amount')).toHaveTextContent('500.00'));
    expect(total('Subtotal (Excl. GST)')).toHaveTextContent('500.00');
    expect(total('GST / Tax')).toHaveTextContent('0.00');
    expect(screen.getByLabelText('Tax percent, line 1')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Rate, line 1'), { target: { value: '60' } });
    await waitFor(() => expect(total('Gross Amount')).toHaveTextContent('600.00'));
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /^(Save as Draft|Save Changes|Update|Save)/i })[0]);
    });
    await waitFor(() => expect(server.saved).toHaveBeenCalled());
    const body = server.saved.mock.calls[0][1] as { remarks: string };
    expect(parsePoRemarks(body.remarks).document.lineItemTaxes).toEqual([expect.objectContaining({ productId: 'p1', taxPercent: 0 })]);
  });

  it('keeps the GST everywhere else', async () => {
    server.template = null;
    await editDraft();
    await waitFor(() => expect(total('Gross Amount')).toHaveTextContent('525.00'));
    expect(screen.getByLabelText('Tax percent, line 1')).toHaveValue(5);
    expect(screen.getByLabelText('Tax percent, line 1')).toBeEnabled();
  });
});
