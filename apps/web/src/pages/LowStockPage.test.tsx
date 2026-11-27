import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LowStockPage, isLowStock, lowStockRows } from './LowStockPage';

const save = vi.fn();
const refetch = vi.fn();
const PRODUCTS = [
  {
    id: 'p-1', productCode: 'RINSE-1', description: 'Dishwash Liquid', stockByShop: { 'shop-1': 5, 'shop-2': 30 },
    plants: [
      { shopId: 'shop-1', isActive: true, minStockLevel: 15, maxStockLevel: 120, reorderQty: 30 },
      { shopId: 'shop-2', isActive: true, minStockLevel: 15, maxStockLevel: null, reorderQty: null },
    ],
  },
  { id: 'p-2', productCode: 'TEA-001', description: 'Ceylon Tea', stockByShop: { 'shop-1': 0 }, plants: [{ shopId: 'shop-1', isActive: true, minStockLevel: 12, maxStockLevel: null, reorderQty: null }] },
  { id: 'p-3', productCode: 'PEN-001', description: 'Pen', stockByShop: { 'shop-1': 0 }, plants: [{ shopId: 'shop-1', isActive: true, minStockLevel: 0, maxStockLevel: null, reorderQty: null }] },
];
const SHOPS = [
  { id: 'shop-1', shopNumber: 'HQ-001', shopName: 'Headquarters' },
  { id: 'shop-2', shopNumber: 'BLR-01', shopName: 'Bengaluru' },
];

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: SHOPS }) }));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({ data: { items: PRODUCTS }, isLoading: false, refetch }),
  useBulkInventoryUpload: () => ({ mutateAsync: save }),
}));
let permissions = ['product:write', 'report:view'];
let role = 'ADMIN';
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u', role, companyId: 'c', shopId: 'shop-1', permissions } }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const renderPage = () => render(<MemoryRouter><LowStockPage /></MemoryRouter>);

describe('low stock rows', () => {
  it('counts an item as low at or below a set minimum, furthest below first', () => {
    const rows = lowStockRows(PRODUCTS as never, SHOPS);
    expect(rows.filter(isLowStock).map((r) => `${r.productCode}@${r.shopNumber}`)).toEqual(['TEA-001@HQ-001', 'RINSE-1@HQ-001']);
    // No minimum set: never counted as low, even at zero.
    expect(isLowStock({ currentStock: 0, minStock: 0 })).toBe(false);
  });
});

describe('LowStockPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = ['product:write', 'report:view'];
    role = 'ADMIN';
    save.mockResolvedValue({ updated: 1, total: 1, errors: [] });
  });

  it('lists only the low items until Show all items is on', () => {
    renderPage();
    expect(screen.getAllByTestId('low-stock-row')).toHaveLength(2);
    expect(screen.getByTestId('low-stock-count')).toHaveTextContent('2 low');
    fireEvent.click(screen.getByRole('switch', { name: 'Show all items' }));
    expect(screen.getAllByTestId('low-stock-row')).toHaveLength(4);
  });

  it('saves edited levels for that product and store', async () => {
    renderPage();
    const min = screen.getByLabelText('Minimum, RINSE-1 at Headquarters');
    fireEvent.change(min, { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Reorder quantity, RINSE-1 at Headquarters'), { target: { value: '40' } });
    const row = min.closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([{ productCode: 'RINSE-1', shopNumber: 'HQ-001', minStock: 4, reorderQty: 40, maxStock: 120 }]));
    expect(refetch).toHaveBeenCalled();
  });

  it('refuses a maximum below the minimum without saving', () => {
    renderPage();
    const max = screen.getByLabelText('Maximum, RINSE-1 at Headquarters');
    fireEvent.change(max, { target: { value: '3' } });
    fireEvent.click(within(max.closest('tr')!).getByRole('button', { name: 'Save' }));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows the levels read-only to people who cannot edit products', () => {
    permissions = ['report:view'];
    role = 'WAREHOUSE_STAFF';
    renderPage();
    expect(screen.queryByLabelText('Minimum, RINSE-1 at Headquarters')).not.toBeInTheDocument();
    expect(within(screen.getAllByTestId('low-stock-row')[1]).getByText('15')).toBeInTheDocument();
  });
});
