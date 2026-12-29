import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandedCostsPage } from './LandedCostsPage';
import type { LandedCostVoucher } from '@/hooks/use-landed-costs';
import { changeField } from '@/test/choose';

const create = vi.fn();
const post = vi.fn();
const remove = vi.fn();
const state: { one: LandedCostVoucher | undefined; list: LandedCostVoucher[] } = { one: undefined, list: [] };
const draft: LandedCostVoucher = {
  id: 'lc-1',
  voucherNumber: 'LCV00001',
  voucherDate: '2027-01-14',
  shopId: 'shop-1',
  allocation: 'VALUE',
  status: 'DRAFT',
  notes: null,
  total: '100',
  shop: { id: 'shop-1', shopNumber: 'S1', shopName: 'Main street' },
  receipts: [{ grId: 'gr-1', goodsReceipt: { id: 'gr-1', grNumber: 'GR-1', grDate: '2027-01-10', supplierName: 'Acme', totalValue: '300' } }],
  charges: [{ id: 'c1', description: 'Freight', amount: '100', accountId: null, account: null }],
  preview: [{ grItemId: 'i1', grNumber: 'GR-1', productCode: 'TEE-S', quantity: '10', lineValue: '300', amount: '100', onHand: '6', stockAmount: '60', cogsAmount: '40' }],
  _count: { receipts: 1 },
};

vi.mock('@/hooks/use-landed-costs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-landed-costs')>()),
  useLandedCosts: () => ({ data: state.list, isLoading: false }),
  useLandedCost: () => ({ data: state.one }),
  useChargeAccounts: () => ({ data: [{ id: 'bank', code: '1121', name: 'Bank', accountType: 'BANK' }] }),
  useCreateLandedCost: () => ({ mutate: create, isPending: false }),
  useUpdateLandedCost: () => ({ mutate: vi.fn(), isPending: false }),
  usePostLandedCost: () => ({ mutate: post, isPending: false }),
  useDeleteLandedCost: () => ({ mutate: remove, isPending: false }),
}));
vi.mock('@/hooks/use-goods-receipts', () => ({
  useGoodsReceipts: () => ({ data: { items: [{ id: 'gr-1', grNumber: 'GR-1', shopId: 'shop-1', supplierName: 'Acme', totalValue: 300 }, { id: 'gr-2', grNumber: 'GR-2', shopId: 'shop-1', supplierName: 'Bolt', totalValue: 150 }] } }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 'shop-1', shopName: 'Main street' }] }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true, hasAnyPermission: () => true }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'me', shopId: 'shop-1', companyId: 'c1' } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderAt = (url = '/landed-costs') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <LandedCostsPage />
    </MemoryRouter>,
  );

describe('LandedCostsPage (B3.4a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.one = draft;
    state.list = [draft];
  });

  it('opens a voucher from anywhere on its row', () => {
    renderAt();
    expect(screen.queryByTestId('landed-cost-detail')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('landed-cost-list')).getByText('Main street'));
    expect(screen.getByTestId('landed-cost-detail')).toBeInTheDocument();
  });

  it('makes a voucher over picked receipts with charges, by value or quantity', () => {
    renderAt();
    expect(screen.getByTestId('landed-cost-list')).toHaveTextContent('LCV00001Main street');
    fireEvent.click(screen.getByRole('button', { name: 'New landed cost' }));
    const form = screen.getByTestId('landed-cost-form');
    fireEvent.click(within(form).getByLabelText(/GR-1/));
    fireEvent.click(within(form).getByLabelText(/GR-2/));
    changeField(within(form).getByLabelText('Spread the charges'), { target: { value: 'QUANTITY' } });
    fireEvent.change(within(form).getByLabelText('Charge 1 description'), { target: { value: 'Freight' } });
    fireEvent.change(within(form).getByLabelText('Charge 1 amount'), { target: { value: '100' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add charge' }));
    fireEvent.change(within(form).getByLabelText('Charge 2 description'), { target: { value: 'Duty' } });
    fireEvent.change(within(form).getByLabelText('Charge 2 amount'), { target: { value: '25.5' } });
    changeField(within(form).getByLabelText('Charge 2 account'), { target: { value: 'bank' } });
    expect(within(form).getByTestId('landed-cost-total')).toHaveTextContent('125.50');
    fireEvent.click(within(form).getByRole('button', { name: 'Save draft' }));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        shopId: 'shop-1',
        allocation: 'QUANTITY',
        receiptIds: ['gr-1', 'gr-2'],
        charges: [{ description: 'Freight', amount: 100, accountId: undefined }, { description: 'Duty', amount: 25.5, accountId: 'bank' }],
      }),
      expect.anything(),
    );
  });

  it("shows how a draft's charges spread between stock on hand and goods sold, and posts it", () => {
    renderAt('/landed-costs?record=lc-1');
    const detail = screen.getByTestId('landed-cost-detail');
    expect(within(detail).getByTestId('landed-cost-charges')).toHaveTextContent('Freight → Expenses Included In Valuation');
    expect(within(detail).getByTestId('landed-cost-lines')).toHaveTextContent('GR-1 · TEE-S106');
    expect(detail).toHaveTextContent('adds ₹60.00 to the stock still on hand (and its cost) and ₹40.00 to Cost of Goods Sold');
    fireEvent.click(within(detail).getByRole('button', { name: 'Post' }));
    expect(post).toHaveBeenCalledWith('lc-1', expect.anything());
  });

  it('shows a posted voucher without changing it', () => {
    state.one = { ...draft, status: 'POSTED', preview: null, lines: [{ id: 'l1', amount: '100', stockAmount: '60', cogsAmount: '40', product: { productCode: 'TEE-S', description: 'Tee' }, grItem: { quantity: '10', lineValue: '300' } }] };
    renderAt('/landed-costs?record=lc-1');
    const detail = screen.getByTestId('landed-cost-detail');
    expect(detail).toHaveTextContent('Posted');
    expect(within(detail).getByTestId('landed-cost-lines')).toHaveTextContent('TEE-S10₹100.00₹60.00₹40.00');
    expect(within(detail).queryByRole('button', { name: 'Post' })).toBeNull();
    expect(within(detail).queryByRole('button', { name: 'Delete draft' })).toBeNull();
  });
});
