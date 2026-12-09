import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ActionCenterResponse } from '@/api/reports';
import ActionCenterReport from './ActionCenterReport';

const getActionCenter = vi.fn();
vi.mock('@/api/reports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/reports')>()),
  getActionCenter: (filters: unknown) => getActionCenter(filters),
}));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => true }));
const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

const RESPONSE: ActionCenterResponse = {
  generatedAt: '2026-11-26T10:00:00.000Z',
  actionsSummary: { critical: 2, high: 1, medium: 0 },
  actions: [
    {
      id: 'reorder-1', priority: 'CRITICAL', category: 'procurement', title: 'Reorder Sugar 1kg', description: '3 days of stock left',
      details: { productCode: 'SUGAR-1', currentStock: 12, suggestedOrderQty: 100 }, suggestedAction: 'Order 100 units now',
      estimatedImpact: 'Avoids a stock-out', reportSource: 'reorder-intelligence',
    },
    {
      id: 'aging-1', priority: 'CRITICAL', category: 'cash-flow', title: 'Ravi Stores is overdue', description: '4 invoices past due',
      details: { customerId: 'c-1', customerName: 'Ravi Stores', overdueAmount: 125000 }, suggestedAction: 'Call for payment',
      estimatedImpact: 'Recovers cash', reportSource: 'customer-aging',
    },
    {
      id: 'dead-1', priority: 'HIGH', category: 'inventory', title: 'Dead stock: Old Lamps', description: 'Unsold for 200 days',
      details: { productCode: 'LAMP-1', stockValue: 600000, daysUnsold: 200 }, suggestedAction: 'Run a clearance sale',
      estimatedImpact: 'Frees up cash', reportSource: 'dead-stock',
    },
  ],
};

function renderReport(onOpenReport = vi.fn(), shopId: string | undefined = 'shop-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (id: string | undefined) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ActionCenterReport shopId={id} onOpenReport={onOpenReport} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(ui(shopId));
  return Object.assign(onOpenReport, { rerenderFor: (id: string | undefined) => view.rerender(ui(id)) });
}

describe('ActionCenterReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getActionCenter.mockResolvedValue(RESPONSE);
  });

  it('groups actions by priority, with what to do shown up front', async () => {
    renderReport();
    const critical = await screen.findByRole('region', { name: 'Critical actions' });
    expect(within(critical).getAllByRole('listitem')).toHaveLength(2);
    expect(within(critical).getByText('Order 100 units now')).toBeInTheDocument();
    const high = screen.getByRole('region', { name: 'High actions' });
    expect(within(high).getByText('Dead stock: Old Lamps')).toBeInTheDocument();
    expect(screen.queryByText(/Daily Ritual/)).not.toBeInTheDocument();
    expect(getActionCenter).toHaveBeenCalledWith({ shopId: 'shop-1' });
  });

  it('gives each action a direct next step', async () => {
    const onOpenReport = renderReport();
    fireEvent.click(await screen.findByRole('button', { name: 'Create purchase order' }));
    expect(navigate).toHaveBeenCalledWith('/purchase-orders/new');
    fireEvent.click(screen.getByRole('button', { name: 'Open dead stock' }));
    expect(onOpenReport).toHaveBeenCalledWith('dead-stock');
    expect(screen.getByRole('link', { name: 'Open customer aging' })).toHaveAttribute('href', '/aging');
  });

  it('shows formatted details on demand, without internal ids', async () => {
    renderReport();
    const item = (await screen.findByText('Ravi Stores is overdue')).closest('li')!;
    const toggle = within(item).getByRole('button', { name: /Details/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(item).getByText('Overdue Amount')).toBeInTheDocument();
    expect(within(item).queryByText('Customer Id')).not.toBeInTheDocument();
  });

  it('says all clear when nothing needs doing', async () => {
    getActionCenter.mockResolvedValue({ ...RESPONSE, actionsSummary: { critical: 0, high: 0, medium: 0 }, actions: [] });
    renderReport();
    expect(await screen.findByText('All clear')).toBeInTheDocument();
  });

  it('shows the priority counts and money details in rupees with Indian grouping', async () => {
    renderReport();
    expect(await screen.findByText('Critical · Act today')).toBeInTheDocument();
    expect(screen.getByText('Critical · Act today').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('High · This week').nextElementSibling).toHaveTextContent('1');
    // Medium is left out while there are none.
    expect(screen.queryByText('Medium · When you can')).not.toBeInTheDocument();

    const overdue = screen.getByText('Ravi Stores is overdue').closest('li')!;
    fireEvent.click(within(overdue).getByRole('button', { name: /Details/ }));
    expect(within(overdue).getByText('Overdue Amount').nextElementSibling).toHaveTextContent('₹1,25,000');
    const dead = screen.getByText('Dead stock: Old Lamps').closest('li')!;
    fireEvent.click(within(dead).getByRole('button', { name: /Details/ }));
    expect(within(dead).getByText('Stock Value').nextElementSibling).toHaveTextContent('₹6,00,000');
    expect(within(dead).getByText('Days Unsold').nextElementSibling).toHaveTextContent('200');
  });

  it('shows the error with Retry, and loads again on Retry', async () => {
    getActionCenter.mockRejectedValueOnce(new Error('Action center is down'));
    renderReport();
    expect(await screen.findByRole('alert')).toHaveTextContent('Action center is down');
    expect(screen.queryByText('All clear')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('region', { name: 'Critical actions' })).toBeInTheDocument();
    expect(getActionCenter).toHaveBeenCalledTimes(2);
  });

  it('asks again for the store picked, and for every store when none is', async () => {
    const report = renderReport();
    await screen.findByRole('region', { name: 'Critical actions' });
    expect(getActionCenter).toHaveBeenLastCalledWith({ shopId: 'shop-1' });
    report.rerenderFor('shop-2');
    await waitFor(() => expect(getActionCenter).toHaveBeenLastCalledWith({ shopId: 'shop-2' }));
    report.rerenderFor(undefined);
    await waitFor(() => expect(getActionCenter).toHaveBeenLastCalledWith({ shopId: undefined }));
  });
});
