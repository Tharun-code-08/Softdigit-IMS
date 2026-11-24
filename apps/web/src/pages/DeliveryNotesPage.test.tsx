import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DeliveryNotesPage } from './DeliveryNotesPage';
import type { DeliveryNote } from '@/hooks/use-delivery-notes';

const update = vi.fn().mockResolvedValue({});
const post = vi.fn().mockResolvedValue({});
const cancel = vi.fn();
const state: { one: DeliveryNote | undefined; list: DeliveryNote[] } = { one: undefined, list: [] };
const draft: DeliveryNote = {
  id: 'dn-1',
  dnNumber: 'DLV00001',
  dnDate: '2027-01-17',
  status: 'DRAFT',
  notes: null,
  shopId: 's1',
  salesOrderId: 'so-1',
  shop: { id: 's1', shopNumber: 'S1', shopName: 'Main street' },
  customer: { id: 'c1', customerName: 'Asha' },
  salesOrder: { id: 'so-1', soNumber: 'SO-1', status: 'CONFIRMED' },
  items: [{ id: 'l1', salesOrderItemId: 'i1', productId: 'p1', quantity: '6', uom: 'PCS', product: { id: 'p1', productCode: 'TEE-S', description: 'Tee', uom: 'PCS' }, salesOrderItem: { id: 'i1', quantity: '6', shippedQty: '0' } }],
};

vi.mock('@/hooks/use-delivery-notes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-delivery-notes')>()),
  useDeliveryNotes: () => ({ data: state.list, isLoading: false }),
  useDeliveryNote: () => ({ data: state.one }),
  useUpdateDeliveryNote: () => ({ mutateAsync: update, isPending: false }),
  usePostDeliveryNote: () => ({ mutateAsync: post, isPending: false }),
  useCancelDeliveryNote: () => ({ mutate: cancel, isPending: false }),
}));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderAt = (url = '/delivery-notes') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <DeliveryNotesPage />
    </MemoryRouter>,
  );

describe('DeliveryNotesPage (B3.5b)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.one = draft;
    state.list = [draft];
  });

  it('lists notes with their order and customer', () => {
    renderAt();
    expect(screen.getByTestId('delivery-note-list')).toHaveTextContent('DLV00001SO-1Asha');
  });

  it('delivers part of a line: the lowered quantity is saved, then the note posted', async () => {
    renderAt('/delivery-notes?record=dn-1');
    const detail = screen.getByTestId('delivery-note-detail');
    const qty = within(detail).getByLabelText('Quantity of TEE-S');
    expect(qty).toHaveValue(6);
    fireEvent.change(qty, { target: { value: '4' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Deliver' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('dn-1'));
    expect(update).toHaveBeenCalledWith({ id: 'dn-1', items: [{ salesOrderItemId: 'i1', quantity: 4 }] });
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder[0]);
  });

  it('delivers as made without saving, and shows a delivered note read-only', async () => {
    const { unmount } = renderAt('/delivery-notes?record=dn-1');
    fireEvent.click(screen.getByRole('button', { name: 'Deliver' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(update).not.toHaveBeenCalled();
    unmount();

    state.one = { ...draft, status: 'POSTED' };
    renderAt('/delivery-notes?record=dn-1');
    const detail = screen.getByTestId('delivery-note-detail');
    expect(detail).toHaveTextContent('Delivered');
    expect(within(detail).getByTestId('delivery-note-lines')).toHaveTextContent('6 PCS');
    expect(within(detail).queryByRole('button', { name: 'Deliver' })).toBeNull();
    expect(within(detail).queryByRole('button', { name: 'Cancel note' })).toBeNull();
  });
});
