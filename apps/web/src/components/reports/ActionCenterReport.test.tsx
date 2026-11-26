import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

function renderReport(onOpenReport = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ActionCenterReport shopId="shop-1" onOpenReport={onOpenReport} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onOpenReport;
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
    fireEvent.click(screen.getByRole('button', { name: 'Open Dead Stock' }));
    expect(onOpenReport).toHaveBeenCalledWith('dead-stock');
    expect(screen.getByRole('link', { name: 'Open Customer Aging' })).toHaveAttribute('href', '/aging');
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
});
