import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/store/authStore';
import { WarehousePage } from './WarehousePage';

const screenSize = vi.hoisted(() => ({ phone: false }));
const modules = vi.hoisted(() => ({ products: true }));

// The same objects on every render, as TanStack Query gives them.
const PRODUCTS = { items: [{ id: 'p1', productCode: 'OIL-01', description: 'Coconut Oil 1L', plants: [], stockByShop: { s1: 4 } }] };
const RECEIPTS = { items: [] };
const SHOPS = [{ id: 's1', shopNumber: 'SH-001', shopName: 'HQ Store' }];
const NONE: never[] = [];

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/stock/StockBillsDownload', () => ({ StockBillsDownload: () => null }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({
  useModuleUsable: () => (key: string) => key !== 'products' || modules.products,
  useCustomModuleLabel: () => () => null,
}));
vi.mock('@/hooks/use-is-phone-screen', () => ({ useIsPhoneScreen: () => screenSize.phone }));
vi.mock('@/hooks/use-alerts', () => ({ useRunAlertChecks: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock('@/hooks/use-products', () => ({
  useProducts: () => ({ data: PRODUCTS }),
  useBulkInventoryUpload: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-goods-receipts', () => ({ useGoodsReceipts: () => ({ data: RECEIPTS }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: SHOPS }) }));
vi.mock('@/hooks/use-storage-locations', () => ({ useStorageLocations: () => ({ data: NONE }) }));
vi.mock('@/hooks/use-warehouse-inventory', async (original) => ({
  ...(await original<typeof import('@/hooks/use-warehouse-inventory')>()),
  useWarehouseInventory: () => ({ data: NONE }),
}));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function show() {
  render(
    <MemoryRouter initialEntries={['/warehouse']}>
      <WarehousePage />
      <Where />
    </MemoryRouter>,
  );
}

describe('WarehousePage', () => {
  beforeEach(() => {
    screenSize.phone = false;
    modules.products = true;
    useAuthStore.setState({ user: { id: 'u1', name: 'Owner', role: 'OWNER', permissions: [], companyId: 'c1', shopId: null } as never });
  });

  it('opens the product of a stock row that is clicked', () => {
    show();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/warehouse$/);
    fireEvent.click(within(screen.getByRole('row', { name: /OIL-01/ })).getByText('Coconut Oil 1L'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/products\?record=p1$/);
  });

  it('opens the product of a stock card on a phone', () => {
    screenSize.phone = true;
    show();
    fireEvent.click(within(screen.getByTestId('stock-mobile-list')).getByText('Coconut Oil 1L'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/products\?record=p1$/);
  });

  it.each([
    ['a user without product:read', ['inventory:read'], true],
    ['the Products module out of use', ['inventory:read', 'product:read'], false],
  ])('leaves rows and cards closed for %s', (_, permissions, productsOn) => {
    modules.products = productsOn;
    screenSize.phone = true;
    useAuthStore.setState({ user: { id: 'u2', name: 'Stock', role: 'VIEWER', permissions, companyId: 'c1', shopId: null } as never });
    show();
    const row = screen.getByRole('row', { name: /OIL-01/ });
    const card = within(screen.getByTestId('stock-mobile-list')).getByRole('listitem');
    for (const item of [row, card]) {
      expect(item).not.toHaveAttribute('tabindex');
      fireEvent.click(within(item).getByText('Coconut Oil 1L'));
    }
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/warehouse$/);
  });
});
