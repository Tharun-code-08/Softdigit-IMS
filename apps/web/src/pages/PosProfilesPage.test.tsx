import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PosProfilesPage } from './PosProfilesPage';

const save = vi.fn();
const state = { canEdit: true, modes: [] as { name: string }[] };
vi.mock('@/hooks/use-pos-profiles', () => ({
  STANDARD_POS_METHODS: ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'],
  usePosProfiles: () => ({
    isLoading: false,
    data: [
      { id: 'p1', name: 'Counter 1', shopId: 's-1', shop: { id: 's-1', shopName: 'MG Road' }, priceListId: 'l1', priceList: { id: 'l1', name: 'Counter offer' }, paymentMethods: ['CASH', 'UPI'], defaultCustomerId: null, receiptFormat: 'THERMAL_58', receiptFooter: null, isDefault: true, isActive: true, requiresShift: true },
    ],
  }),
  useSavePosProfile: () => ({ mutate: save, isPending: false }),
  useDeletePosProfile: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/components/payments/PaymentMethodField', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/payments/PaymentMethodField')>()),
  usePaymentModes: () => ({ data: state.modes }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'MG Road' }] }) }));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c1', customerName: 'Regular', shopId: 's-1' }] }) }));
vi.mock('@/hooks/use-pricing', () => ({ usePriceLists: () => ({ data: [{ id: 'l1', name: 'Counter offer', kind: 'SELLING', isActive: true }] }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => true, useCustomModuleLabel: () => () => null }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', shopId: 's-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => state.canEdit }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const render = () =>
  rtlRender(
    <MemoryRouter>
      <PosProfilesPage />
    </MemoryRouter>,
  );

describe('PosProfilesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canEdit = true;
    state.modes = [];
  });

  it('lists tills with their prices, payments and receipt', () => {
    render();
    const row = screen.getByTestId('pos-profile-p1');
    expect(row).toHaveTextContent('Counter 1');
    expect(row).toHaveTextContent('Default');
    expect(row).toHaveTextContent('Counter offer');
    expect(row).toHaveTextContent('Cash, UPI');
    expect(row).toHaveTextContent('Thermal roll, 58 mm');
    expect(row).toHaveTextContent('Shift needed');
  });

  it('adds a till with a price list, a default customer and the payments it takes', () => {
    render();
    const form = screen.getByTestId('pos-profile-form');
    fireEvent.change(within(form).getByLabelText('Till name'), { target: { value: 'Counter 2' } });
    fireEvent.change(within(form).getByLabelText('Till price list'), { target: { value: 'l1' } });
    fireEvent.change(within(form).getByLabelText('Till default customer'), { target: { value: 'c1' } });
    fireEvent.click(within(form).getByLabelText('Takes Cash'));
    fireEvent.click(within(form).getByLabelText('Takes Card'));
    fireEvent.click(within(form).getByLabelText('Sales need an open shift'));
    // Before the books are active, another method can be typed.
    fireEvent.change(within(form).getByLabelText('Another payment method'), { target: { value: 'Sodexo' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add till' }));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Counter 2', shopId: 's-1', priceListId: 'l1', defaultCustomerId: 'c1', paymentMethods: ['CASH', 'CARD', 'Sodexo'], receiptFormat: 'THERMAL_80', requiresShift: true }),
      expect.anything(),
    );
  });

  it("offers the books' modes of payment once they are active", () => {
    state.modes = [{ name: 'Cash counter' }, { name: 'HDFC UPI' }];
    render();
    const form = screen.getByTestId('pos-profile-form');
    expect(within(form).getByLabelText('Takes Cash counter')).toBeInTheDocument();
    expect(within(form).getByLabelText('Takes HDFC UPI')).toBeInTheDocument();
    expect(within(form).queryByLabelText('Another payment method')).toBeNull();
  });
});
