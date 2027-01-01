import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReturnsPage } from './ReturnsPage';

const create = vi.fn();
const modules = { serials: true };
const gr = {
  id: 'gr-1',
  grNumber: 'GR-00012',
  grDate: '2026-11-20',
  status: 'POSTED',
  shopId: 's1',
  supplierName: 'Acme',
  items: [{ id: 'gi-1', productId: 'p1', quantity: 3, uom: 'PCS', purchaseRate: 500, product: { productCode: 'PHONE', description: 'Phone', isSerialised: true } }],
};

vi.mock('@/hooks/use-business-template', () => ({ useIsGuestHouse: () => false }));
vi.mock('@/hooks/use-goods-receipts', () => ({
  useGoodsReceipts: () => ({ data: { items: [gr] } }),
  useGoodsReceipt: (id: string) => ({ data: id ? gr : undefined }),
}));
vi.mock('@/hooks/use-returns', async (importOriginal) => {
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    ...(await importOriginal<typeof import('@/hooks/use-returns')>()),
    useSupplierReturns: () => ({ data: [] }),
    useSupplierReturn: () => ({ data: undefined }),
    useCreateSupplierReturn: () => ({ mutateAsync: create, isPending: false }),
    useUpdateSupplierReturn: mutation,
    useUploadSupplierReturnImage: mutation,
    useDeleteSupplierReturnImage: mutation,
    useSubmitSupplierReturn: mutation,
    useAcknowledgeSupplierReturn: mutation,
    useCancelSupplierReturn: mutation,
  };
});
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: [{ id: 'sn-1', serial: 'PH-1' }, { id: 'sn-2', serial: 'PH-2' }] }),
}));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => (key === 'serials' ? modules.serials : true), useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', shopId: 's1', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderNew = () =>
  render(
    <MemoryRouter initialEntries={['/returns/new?grId=gr-1']}>
      <ReturnsPage createOnly />
    </MemoryRouter>,
  );

describe('ReturnsPage serials (B3.7c)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modules.serials = true;
    create.mockResolvedValue({ id: 'sr-1', returnNumber: 'SR-1' });
  });

  it('sends a serialised line back with the serials picked', async () => {
    renderNew();
    fireEvent.click(await screen.findByLabelText('Return PHONE'));
    fireEvent.change(screen.getByLabelText('Return quantity for PHONE'), { target: { value: '1' } });
    const picker = screen.getByTestId('serial-picker');
    fireEvent.click(within(picker).getByRole('button', { name: 'PH-2' }));
    expect(picker).toHaveTextContent('1 of 1 chosen');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    });
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].items).toEqual([{ goodsReceiptItemId: 'gi-1', returnQty: 1, reasonCode: 'DAMAGED', serialNumbers: ['PH-2'] }]);
  });

  it('asks for no serials with the serials module off', async () => {
    modules.serials = false;
    renderNew();
    fireEvent.click(await screen.findByLabelText('Return PHONE'));
    fireEvent.change(screen.getByLabelText('Return quantity for PHONE'), { target: { value: '1' } });
    expect(screen.queryByTestId('serial-picker')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    });
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].items[0]).not.toHaveProperty('serialNumbers');
  });
});
