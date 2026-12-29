import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SerialNumbersPage } from './SerialNumbersPage';
import { splitSerials, type SerialNumber } from '@/hooks/use-serial-numbers';

const update = vi.fn();
const filters: unknown[] = [];
const perms = { write: true };
const serial: SerialNumber = {
  id: 'sn-1',
  serial: 'SN-A1',
  status: 'IN_STOCK',
  product: { id: 'p1', productCode: 'PHONE-1', description: 'Phone' },
  shop: { id: 's1', shopName: 'Main street' },
  storageLocation: { id: 'l1', code: 'MAIN', name: 'Main storage' },
  receipt: { id: 'gr-1', grNumber: 'GR-00012', grDate: '2026-11-25', supplierName: 'Acme' },
  warrantyEnd: null,
  notes: null,
  updatedAt: '2026-11-25T10:00:00.000Z',
  events: [{ id: 'e1', event: 'RECEIVED', status: 'IN_STOCK', documentType: 'GOODS_RECEIPT', documentId: 'gr-1', documentNumber: 'GR-00012', notes: null, createdAt: '2026-11-25T10:00:00.000Z' }],
};

vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: (f: unknown) => {
    filters.push(f);
    return { data: [serial], isLoading: false, isError: false };
  },
  useSerialNumber: (id: string | null) => ({ data: id ? serial : undefined, isError: false }),
  useUpdateSerialNumber: () => ({ mutate: update, isPending: false }),
}));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => perms.write }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderAt = (url = '/serial-numbers') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <SerialNumbersPage />
    </MemoryRouter>,
  );

describe('SerialNumbersPage (B3.7a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    perms.write = true;
  });

  it('lists serials with where they are and the receipt, and searches by serial or status', () => {
    renderAt();
    const list = screen.getByTestId('serial-list');
    expect(list).toHaveTextContent('SN-A1');
    expect(list).toHaveTextContent('PHONE-1 Phone');
    expect(list).toHaveTextContent('In stock');
    expect(list).toHaveTextContent('GR-00012');
    fireEvent.change(screen.getByLabelText('Search serial numbers'), { target: { value: 'a1' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'SOLD' } });
    expect(filters.at(-1)).toEqual({ q: 'a1', status: 'SOLD' });
  });

  it('opens a serial with its history and saves a warranty end', () => {
    renderAt();
    fireEvent.click(within(screen.getByTestId('serial-list')).getByRole('button', { name: 'SN-A1' }));
    const detail = screen.getByTestId('serial-detail');
    expect(within(detail).getByRole('link', { name: 'GR-00012' })).toHaveAttribute('href', '/goods-receipts?record=gr-1');
    expect(within(detail).getByTestId('serial-history')).toHaveTextContent('Received');
    fireEvent.change(within(detail).getByLabelText('Warranty until'), { target: { value: '2027-11-25' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Save' }));
    expect(update).toHaveBeenCalledWith({ id: 'sn-1', warrantyEnd: '2027-11-25' }, expect.anything());
  });

  it('opens a serial from anywhere on its row', () => {
    renderAt();
    fireEvent.click(within(screen.getByTestId('serial-list')).getByText('Main street'));
    expect(screen.getByTestId('serial-detail')).toBeInTheDocument();
  });

  it('is read-only without shop:write', () => {
    perms.write = false;
    renderAt('/serial-numbers?record=sn-1');
    const detail = screen.getByTestId('serial-detail');
    expect(within(detail).getByLabelText('Warranty until')).toBeDisabled();
    expect(within(detail).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('splits typed serials on lines and commas', () => {
    expect(splitSerials(' A1\nA2, A3 ,\n\n')).toEqual(['A1', 'A2', 'A3']);
    expect(splitSerials(undefined)).toEqual([]);
  });
});
