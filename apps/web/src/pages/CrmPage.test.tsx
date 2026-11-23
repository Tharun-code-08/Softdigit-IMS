import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CrmPage } from './CrmPage';

const state = { canEdit: true };
const mutates = { create: vi.fn(), update: vi.fn(), remove: vi.fn() };
const trees: Record<string, unknown[]> = {
  'customer-groups': [
    { id: 'all', name: 'All customers', parentId: null, isGroup: true, isActive: true, _count: { customers: 0, children: 2 } },
    { id: 'wholesale', name: 'Wholesale', parentId: 'all', isGroup: true, isActive: true, _count: { customers: 0, children: 1, priceLists: 1 } },
    { id: 'chains', name: 'Retail chains', parentId: 'wholesale', isGroup: false, isActive: true, _count: { customers: 3 } },
    { id: 'walk-in', name: 'Walk-in', parentId: 'all', isGroup: false, isDefault: true, isActive: true, _count: { customers: 12 } },
  ],
  territories: [],
  'sales-persons': [
    { id: 'team', name: 'North team', parentId: null, isGroup: true, isActive: true, commissionRate: '0', _count: {} },
    { id: 'asha', name: 'Asha', parentId: 'team', isGroup: false, isActive: true, userId: 'u-asha', commissionRate: '2.5', user: { id: 'u-asha', name: 'Asha Rao', email: 'asha@shop.test' }, _count: { customers: 4, invoices: 9 } },
  ],
};

vi.mock('@/hooks/use-crm', () => ({
  useCrmNodes: (kind: string) => ({ data: trees[kind], isLoading: false }),
  useCreateCrmNode: () => ({ mutate: mutates.create, isPending: false }),
  useUpdateCrmNode: () => ({ mutate: mutates.update, isPending: false }),
  useDeleteCrmNode: () => ({ mutate: mutates.remove, isPending: false }),
}));
vi.mock('@/hooks/use-users', () => ({ useUsers: () => ({ data: [{ id: 'u-asha', name: 'Asha Rao', email: 'asha@shop.test' }] }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => state.canEdit }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const render = (path = '/crm') =>
  rtlRender(
    <MemoryRouter initialEntries={[path]}>
      <CrmPage />
    </MemoryRouter>,
  );

describe('CrmPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canEdit = true;
  });

  it('shows the group tree with what uses each group, and adds a group inside a folder', () => {
    render();
    expect(screen.getByTestId('customer-groups-walk-in')).toHaveTextContent('Default');
    expect(screen.getByTestId('customer-groups-walk-in')).toHaveTextContent('12 customers');
    expect(screen.getByTestId('customer-groups-wholesale')).toHaveTextContent('1 price list');
    const form = screen.getByTestId('customer-groups-form');
    const inside = within(form).getByLabelText('Customer group inside');
    // Only folders can hold groups.
    expect(within(inside).getAllByRole('option').map((o) => o.textContent)).toEqual(['The top', 'All customers', 'Wholesale']);
    fireEvent.change(within(form).getByLabelText('Customer group name'), { target: { value: 'Distributors' } });
    fireEvent.change(inside, { target: { value: 'wholesale' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add customer group' }));
    expect(mutates.create).toHaveBeenCalledWith({ name: 'Distributors', parentId: 'wholesale', isGroup: false, isActive: true, isDefault: false }, expect.anything());
  });

  it('never offers a folder a place inside itself when it is edited', () => {
    render();
    fireEvent.click(within(screen.getByTestId('customer-groups-wholesale')).getByRole('button', { name: 'Edit' }));
    const inside = within(screen.getByTestId('customer-groups-form')).getByLabelText('Customer group inside');
    expect(within(inside).getAllByRole('option').map((o) => o.textContent)).toEqual(['The top', 'All customers']);
  });

  it('shows sales persons with their user and commission, and saves a commission', () => {
    render('/crm?tab=sales-persons');
    expect(screen.getByTestId('sales-persons-asha')).toHaveTextContent('Asha Rao · 2.5%');
    expect(screen.getByTestId('sales-persons-asha')).toHaveTextContent('4 customers, 9 invoices');
    fireEvent.click(within(screen.getByTestId('sales-persons-asha')).getByRole('button', { name: 'Edit' }));
    const form = screen.getByTestId('sales-persons-form');
    fireEvent.change(within(form).getByLabelText('Sales person commission'), { target: { value: '3' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(mutates.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'asha', userId: 'u-asha', commissionRate: 3, parentId: 'team' }), expect.anything());
  });

  it('shows the trees read-only without shop:write', () => {
    state.canEdit = false;
    render();
    expect(screen.queryByTestId('customer-groups-form')).toBeNull();
    expect(within(screen.getByTestId('customer-groups-chains')).queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});
