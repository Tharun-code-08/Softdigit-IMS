import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DeliveryNotesPage } from './DeliveryNotesPage';
import type { DeliveryNote } from '@/hooks/use-delivery-notes';

const update = vi.fn().mockResolvedValue({});
const post = vi.fn().mockResolvedValue({});
const cancel = vi.fn();
const makeEway = vi.fn();
const setExpiry = vi.fn();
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

vi.mock('@/components/comments/CommentsPanel', () => ({ CommentsPanel: () => null }));
vi.mock('@/hooks/use-delivery-notes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-delivery-notes')>()),
  useDeliveryNotes: () => ({ data: state.list, isLoading: false }),
  useDeliveryNote: () => ({ data: state.one }),
  useUpdateDeliveryNote: () => ({ mutateAsync: update, isPending: false }),
  usePostDeliveryNote: () => ({ mutateAsync: post, isPending: false }),
  useCancelDeliveryNote: () => ({ mutate: cancel, isPending: false }),
  useMakeDeliveryEwayBill: () => ({ mutate: makeEway, isPending: false }),
  useReservationExpiry: () => ({ data: 0 }),
  useSetReservationExpiry: () => ({ mutate: setExpiry, isPending: false }),
}));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null, useModuleUsable: () => () => true }));
const inStock = [{ id: 'sn-1', serial: 'PH-1' }, { id: 'sn-2', serial: 'PH-2' }];
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: inStock }),
}));

const createInvoice = vi.fn();
vi.mock('@/hooks/use-invoices', () => ({ useCreateInvoice: () => ({ mutate: createInvoice, isPending: false }) }));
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

  it('opens a note from anywhere on its row, but not from the pick box cell', () => {
    state.list = [{ ...draft, status: 'POSTED' }];
    state.one = { ...draft, status: 'POSTED' };
    renderAt();
    const list = screen.getByTestId('delivery-note-list');
    fireEvent.click(within(list).getByRole('checkbox', { name: 'Pick DLV00001' }).closest('td')!);
    expect(screen.queryByTestId('delivery-note-detail')).not.toBeInTheDocument();
    fireEvent.click(within(list).getByText('Asha'));
    expect(screen.getByTestId('delivery-note-detail')).toBeInTheDocument();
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

  it('invoices a delivered note once (B3.5c)', () => {
    state.one = { ...draft, status: 'POSTED', invoices: [] };
    const { unmount } = renderAt('/delivery-notes?record=dn-1');
    fireEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(createInvoice).toHaveBeenCalledWith({ shopId: 's1', customerId: 'c1', deliveryNoteId: 'dn-1' }, expect.anything());
    unmount();

    state.one = { ...draft, status: 'POSTED', invoices: [{ id: 'inv-1', invoiceNumber: 'INV-1', status: 'ISSUED' }] };
    const { unmount: again } = renderAt('/delivery-notes?record=dn-1');
    expect(screen.getByRole('link', { name: 'INV-1' })).toHaveAttribute('href', '/invoices/inv-1');
    expect(screen.queryByRole('button', { name: 'Create invoice' })).toBeNull();
    again();

    // A voided invoice can be made again; a draft note isn't invoiced.
    state.one = { ...draft, status: 'POSTED', invoices: [{ id: 'inv-1', invoiceNumber: 'INV-1', status: 'VOID' }] };
    const { unmount: voided } = renderAt('/delivery-notes?record=dn-1');
    expect(screen.getByTestId('delivery-note-invoices')).toHaveTextContent('INV-1 (void)');
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeInTheDocument();
    voided();
    state.one = draft;
    renderAt('/delivery-notes?record=dn-1');
    expect(screen.queryByRole('button', { name: 'Create invoice' })).toBeNull();
  });

  it('picks several notes, makes an e-way bill once, and sets the reservation expiry (B3.5d)', () => {
    const second: DeliveryNote = { ...draft, id: 'dn-2', dnNumber: 'DLV00002' };
    state.list = [draft, second, { ...draft, id: 'dn-3', dnNumber: 'DLV00003', status: 'CANCELLED' }];
    state.one = undefined;
    const { unmount } = renderAt();
    expect(screen.queryByLabelText('Pick DLV00003')).toBeNull();
    const pickBtn = screen.getByRole('button', { name: /^Pick list/ });
    expect(pickBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Pick DLV00001'));
    fireEvent.click(screen.getByLabelText('Pick DLV00002'));
    expect(pickBtn).toHaveTextContent('Pick list (2)');
    expect(pickBtn).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Release stock reserved for orders after (days)'), { target: { value: '7' } });
    fireEvent.click(within(screen.getByTestId('reservation-expiry')).getByRole('button', { name: 'Save' }));
    expect(setExpiry).toHaveBeenCalledWith(7, expect.anything());
    unmount();

    state.one = { ...draft, status: 'POSTED', ewayBills: [] };
    const { unmount: detail } = renderAt('/delivery-notes?record=dn-1');
    expect(screen.getByRole('link', { name: 'Pick list' })).toHaveAttribute('href', '/delivery-notes/pick-list?ids=dn-1');
    fireEvent.click(screen.getByRole('button', { name: 'Make e-way bill' }));
    expect(makeEway).toHaveBeenCalledWith('dn-1', expect.anything());
    detail();

    state.one = { ...draft, status: 'POSTED', ewayBills: [{ id: 'e1', ewayBillNumber: 'EWB-1', status: 'DRAFT' }] };
    renderAt('/delivery-notes?record=dn-1');
    expect(screen.getByTestId('delivery-note-eway')).toHaveTextContent('EWB-1');
    expect(screen.queryByRole('button', { name: 'Make e-way bill' })).toBeNull();
  });

  it('picks the serials a serialised line delivers, saves them, then delivers (B3.7b)', async () => {
    state.one = { ...draft, items: [{ ...draft.items![0], quantity: '2', product: { ...draft.items![0].product!, isSerialised: true }, serialNumbers: [] }] };
    renderAt('/delivery-notes?record=dn-1');
    const picker = screen.getByTestId('serial-picker');
    expect(picker).toHaveTextContent('0 of 2 chosen');
    fireEvent.click(within(picker).getByRole('button', { name: 'PH-1' }));
    fireEvent.click(within(picker).getByRole('button', { name: 'PH-2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Deliver' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('dn-1'));
    expect(update).toHaveBeenCalledWith({ id: 'dn-1', items: [{ salesOrderItemId: 'i1', quantity: 2, serialNumbers: ['PH-1', 'PH-2'] }] });
  });

  it('shows a delivered note’s serials', () => {
    state.one = { ...draft, status: 'POSTED', items: [{ ...draft.items![0], product: { ...draft.items![0].product!, isSerialised: true }, serialNumbers: ['PH-1', 'PH-2'] }] };
    renderAt('/delivery-notes?record=dn-1');
    expect(screen.getByTestId('delivery-note-serials')).toHaveTextContent('PH-1, PH-2');
    expect(screen.queryByTestId('serial-picker')).toBeNull();
  });
});
