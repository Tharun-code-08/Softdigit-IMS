import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import { StockTransfersPage } from './StockTransfersPage';

const update = vi.fn();
const remove = vi.fn();
const getDetail = vi.fn();
const shop = (id: string, shopName: string) => ({ id, shopName, shopNumber: id.toUpperCase() });
const transfers = [
  { id: 'st-1', transferNumber: 'ST-0001', transferDate: '2026-11-25', fromShopId: 's1', toShopId: 's2', status: 'DRAFT', itemCount: 1, fromShop: shop('s1', 'Main'), toShop: shop('s2', 'Branch') },
  { id: 'st-2', transferNumber: 'ST-0002', transferDate: '2026-11-24', fromShopId: 's1', toShopId: 's2', status: 'POSTED', itemCount: 1, fromShop: shop('s1', 'Main'), toShop: shop('s2', 'Branch') },
];
const draftDetail = {
  id: 'st-1',
  transferNumber: 'ST-0001',
  status: 'DRAFT',
  fromShopId: 's1',
  toShopId: 's2',
  fromStorageLocationId: null,
  toStorageLocationId: null,
  transferDate: '2026-11-25T00:00:00.000Z',
  notes: 'Rice for the guest house',
  items: [{ id: 'li-1', productId: 'p1', quantity: '2.5', uom: 'kg', serialNumbers: [] }],
};

vi.mock('@/hooks/use-stock-transfers', () => ({
  useStockTransfers: () => ({ data: transfers, refetch: vi.fn() }),
  useCreateStockTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePostStockTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateStockTransfer: () => ({ mutateAsync: update, isPending: false }),
  useDeleteStockTransfer: () => ({ mutateAsync: remove, isPending: false }),
}));
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => getDetail(...args) } }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [shop('s1', 'Main'), shop('s2', 'Branch')] }) }));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: { items: [{ id: 'p1', productCode: 'RCF-1', description: 'Rice', uom: 'kg' }] } }) }));
vi.mock('@/hooks/use-storage-locations', () => ({ useStorageLocations: () => ({ data: [] }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => true, useCustomModuleLabel: () => () => null }));
vi.mock('@/hooks/use-business-template', () => ({ useBusinessTemplate: () => ({ template: null, isLoading: false }), GUEST_HOUSE_TEMPLATE: 'guest-house', useIsGuestHouse: () => false }));
vi.mock('@/store/authStore', () => {
  const state = { user: { id: 'me', shopId: 's1', companyId: 'c1' } };
  return { useAuthStore: Object.assign((pick: (s: unknown) => unknown) => pick(state), { getState: () => state }) };
});
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/stock-transfers" element={<><div>transfer list</div><StockTransfersPage /></>} />
        <Route path="/stock-transfers/:id/edit" element={<StockTransfersPage createOnly edit />} />
      </Routes>
    </MemoryRouter>,
  );

describe('StockTransfersPage: editing and deleting a draft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue({});
    remove.mockResolvedValue(undefined);
  });

  it('offers Edit and Delete on a draft only', () => {
    renderAt('/stock-transfers');
    expect(screen.getByRole('button', { name: 'Edit ST-0001' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete ST-0001' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit ST-0002' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete ST-0002' })).toBeNull();
  });

  it('deletes a draft only after it is confirmed', async () => {
    renderAt('/stock-transfers');
    fireEvent.click(screen.getByRole('button', { name: 'Delete ST-0001' }));
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
    expect(within(dialog).getByText('Delete ST-0001?')).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete transfer' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('st-1'));
    expect(toast.success).toHaveBeenCalledWith('ST-0001 deleted');
  });

  it('fills the form with the draft and saves the changes to it', async () => {
    getDetail.mockResolvedValue({ data: { data: draftDetail } });
    renderAt('/stock-transfers/st-1/edit');
    expect(await screen.findByRole('heading', { name: 'Edit ST-0001' })).toBeTruthy();
    expect(getDetail).toHaveBeenCalledWith('/stock-transfers/st-1');
    expect((screen.getByLabelText('Notes') as HTMLInputElement).value).toBe('Rice for the guest house');
    const qty = screen.getByLabelText('Quantity, line 1') as HTMLInputElement;
    expect(qty.value).toBe('2.5');
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({
        id: 'st-1',
        fromShopId: 's1',
        toShopId: 's2',
        fromStorageLocationId: null,
        toStorageLocationId: null,
        transferDate: '2026-11-25',
        notes: 'Rice for the guest house',
        items: [{ productId: 'p1', quantity: 4, uom: 'kg' }],
      }),
    );
    expect(await screen.findByText('transfer list')).toBeTruthy();
  });

  it('sends a posted transfer back to the list', async () => {
    getDetail.mockResolvedValue({ data: { data: { ...draftDetail, status: 'POSTED' } } });
    renderAt('/stock-transfers/st-1/edit');
    expect(await screen.findByText('transfer list')).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith('ST-0001 is posted, so it can no longer be edited');
    expect(update).not.toHaveBeenCalled();
  });
});
