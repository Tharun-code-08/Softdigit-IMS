import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StockTransfersPage } from './StockTransfersPage';

const post = vi.fn();
const getDetail = vi.fn();
const modules = { serials: true };
const transfers = [{ id: 'st-1', transferNumber: 'ST-0001', transferDate: '2026-11-25', fromShopId: 's1', toShopId: 's2', status: 'DRAFT', itemCount: 1, fromShop: { id: 's1', shopName: 'Main', shopNumber: 'M' }, toShop: { id: 's2', shopName: 'Branch', shopNumber: 'B' } }];
const detail = (serialNumbers: string[]) => ({
  id: 'st-1',
  transferNumber: 'ST-0001',
  fromShopId: 's1',
  status: 'DRAFT',
  items: [
    { id: 'li-1', productId: 'p1', quantity: 1, serialNumbers, product: { productCode: 'PHONE', description: 'Phone', isSerialised: true } },
    { id: 'li-2', productId: 'p2', quantity: 3, serialNumbers: [], product: { productCode: 'TEE', description: 'Tee' } },
  ],
});

vi.mock('@/hooks/use-stock-transfers', () => ({
  useStockTransfers: () => ({ data: transfers, refetch: vi.fn() }),
  useCreateStockTransfer: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePostStockTransfer: () => ({ mutateAsync: post, isPending: false }),
}));
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => getDetail(...args) } }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: { items: [] } }) }));
vi.mock('@/hooks/use-storage-locations', () => ({ useStorageLocations: () => ({ data: [] }) }));
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: [{ id: 'a', serial: 'PH-1' }] }),
}));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => (key === 'serials' ? modules.serials : true), useCustomModuleLabel: () => () => null }));
vi.mock('@/hooks/use-business-template', () => ({ useBusinessTemplate: () => ({ template: null, isLoading: false }), GUEST_HOUSE_TEMPLATE: 'guest-house', useIsGuestHouse: () => false }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', shopId: 's1', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderList = () =>
  render(
    <MemoryRouter>
      <StockTransfersPage />
    </MemoryRouter>,
  );

describe('StockTransfersPage posting serials (B3.7d)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modules.serials = true;
    post.mockResolvedValue({});
  });

  it('asks for the serials of a draft made without them, then posts with them', async () => {
    getDetail.mockResolvedValue({ data: { data: detail([]) } });
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    const panel = await screen.findByTestId('transfer-post-serials');
    expect(post).not.toHaveBeenCalled();
    expect(within(panel).getAllByTestId('serial-picker')).toHaveLength(1);
    fireEvent.click(within(panel).getByRole('button', { name: 'PH-1' }));
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Post with these serials' }));
    });
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0]).toMatchObject({ id: 'st-1', lines: [{ itemId: 'li-1', serialNumbers: ['PH-1'] }] });
  });

  it('posts straight away when the draft already has its serials', async () => {
    getDetail.mockResolvedValue({ data: { data: detail(['PH-1']) } });
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0].lines).toBeUndefined();
    expect(screen.queryByTestId('transfer-post-serials')).toBeNull();
  });

  it('posts without looking with the serials module off', async () => {
    modules.serials = false;
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(getDetail).not.toHaveBeenCalled();
  });

  it('reopens the serials when a post fails on a serial no longer in stock', async () => {
    getDetail.mockResolvedValue({ data: { data: detail(['PH-9']) } });
    post.mockRejectedValueOnce({ response: { data: { error: { message: 'ST-0001 (PHONE): serial PH-9 is sold' } } } });
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    const panel = await screen.findByTestId('transfer-post-serials');
    expect(within(panel).getByLabelText('Serials moving, PHONE Phone')).toHaveValue('PH-9');
  });

  it('re-opens every serialised line, keeping what was typed, when posting from the panel fails', async () => {
    const twoLines = { ...detail([]), items: [detail([]).items[0], { id: 'li-3', productId: 'p3', quantity: 1, serialNumbers: ['OLD-1'], product: { productCode: 'TAB', description: 'Tablet', isSerialised: true } }] };
    getDetail.mockResolvedValue({ data: { data: twoLines } });
    post.mockRejectedValueOnce({ response: { data: { error: { message: 'ST-0001 (TAB): serial OLD-1 is sold' } } } });
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    let panel = await screen.findByTestId('transfer-post-serials');
    // Every serialised line is offered, the complete one too.
    expect(within(panel).getAllByTestId('serial-picker')).toHaveLength(2);
    fireEvent.click(within(panel).getAllByRole('button', { name: 'PH-1' })[0]);
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Post with these serials' }));
    });
    panel = await screen.findByTestId('transfer-post-serials');
    expect(within(panel).getByLabelText('Serials moving, PHONE Phone')).toHaveValue('PH-1');
    expect(within(panel).getByLabelText('Serials moving, TAB Tablet')).toHaveValue('OLD-1');
  });

  it('does not open the serials for a transfer already posted, or for a failure unrelated to serials with the module off', async () => {
    getDetail.mockResolvedValue({ data: { data: { ...detail([]), status: 'POSTED' } } });
    post.mockRejectedValueOnce({ response: { data: { error: { message: 'Already posted' } } } });
    const { unmount } = renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(screen.queryByTestId('transfer-post-serials')).toBeNull();
    unmount();

    modules.serials = false;
    getDetail.mockClear();
    post.mockRejectedValueOnce({ response: { data: { error: { message: 'Insufficient stock' } } } });
    renderList();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Post/ }));
    });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(getDetail).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transfer-post-serials')).toBeNull();
  });
});
