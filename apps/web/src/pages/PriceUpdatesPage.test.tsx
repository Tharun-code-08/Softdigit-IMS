import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { PriceUpdatesPage } from './PriceUpdatesPage';

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));

const row = {
  id: 'u1', changedOn: '2026-12-10', oldPrice: 40, newPrice: 50,
  product: { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG' },
  shop: { id: 's1', shopName: 'Main' },
  purchaseOrder: { id: 'po1', poNumber: 'PO-1', supplier: 'Hill Traders', status: 'CONFIRMED' },
};
const get = vi.spyOn(api, 'get');
const lastParams = () => get.mock.calls.at(-1)?.[1]?.params as Record<string, unknown>;

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><PriceUpdatesPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('PriceUpdatesPage', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: { data: [row], meta: { page: 1, limit: 50, total: 1, totalPages: 1, increased: 1, decreased: 0 } } });
  });

  it('shows the old and new price, the change and the order', async () => {
    show();
    expect(await screen.findByText('Rice')).toBeInTheDocument();
    expect(screen.getByText(/Up.*10.*\(25\.0%\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'PO-1' })).toHaveAttribute('href', '/purchase-orders?record=po1');
    expect(screen.getByTestId('price-summary')).toHaveTextContent('1 went up, 0 went down');
  });

  it('asks for the custom dates picked', async () => {
    show();
    await screen.findByText('Rice');
    fireEvent.click(screen.getByRole('button', { name: 'Custom dates' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-05' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-20' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ from: '2026-11-05', to: '2026-11-20', page: 1 }));
  });

  it('says so when the dates are the wrong way round, and does not ask the server', async () => {
    show();
    await screen.findByText('Rice');
    fireEvent.click(screen.getByRole('button', { name: 'Custom dates' }));
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-20' } });
    const calls = get.mock.calls.length;
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2027-01-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('From date is after the To date');
    expect(get.mock.calls.slice(calls).every(([, c]) => (c?.params as { from?: string }).from !== '2027-01-01')).toBe(true);
  });
});
