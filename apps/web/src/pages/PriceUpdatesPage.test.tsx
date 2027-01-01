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
  id: 'u1', changedOn: '2026-12-10', oldPrice: 40, newPrice: 50, quantity: 100, oldValue: 4000, newValue: 5000, valueChange: 1000,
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
    expect(screen.getByText('Up').parentElement).toHaveTextContent('▲Up ₹10.00 (25.0%)');
    expect(screen.getByRole('link', { name: 'PO-1' })).toHaveAttribute('href', '/purchase-orders?record=po1');
    expect(screen.getByTestId('price-summary')).toHaveTextContent('1 went up, 0 went down');
  });

  it('shows the quantity, the value at both prices and by how much it changed', async () => {
    const fell = { ...row, id: 'u2', oldPrice: 9.5, newPrice: 4.6561, quantity: 189.0001, oldValue: 1795.5, newValue: 880, valueChange: -915.5, product: { ...row.product, id: 'p2', productCode: 'ONION', description: 'Onion' } };
    get.mockResolvedValue({ data: { data: [row, fell], meta: { page: 1, limit: 20, total: 2, totalPages: 1, increased: 1, decreased: 1 } } });
    show();
    const cells = (name: string) => [...screen.getByText(name).closest('tr')!.querySelectorAll('td')].map((td) => td.textContent?.replace(/\s+/g, ' ').trim());
    await screen.findByText('Rice');
    expect(cells('Rice').slice(2, 9)).toEqual(['100 kg', '₹40.00', '₹50.00', '▲Up ₹10.00 (25.0%)', '4,000.00', '5,000.00', '+1,000.00']);
    expect(cells('Onion').slice(2, 9)).toEqual(['189.0001 kg', '₹9.50', '₹4.6561', '▼Down ₹4.8439 (51.0%)', '1,795.50', '880.00', '−915.50']);
  });

  it('shows 20 a page, the biggest increase first, and lets both be changed', async () => {
    show();
    await screen.findByText('Rice');
    expect(lastParams()).toMatchObject({ limit: 20, sort: 'change' });
    expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveTextContent('20');
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'newest' } });
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'newest', page: 1 }));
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
