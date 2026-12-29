import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import { type AssetCategory, type AssetReconciliationRow, type FixedAsset, type FixedAssetDetail, lifeLabel } from '@/hooks/accounting/use-assets';
import { FixedAssetsPage } from './FixedAssetsPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <FixedAssetsPage />
    </MemoryRouter>,
  );

const mutates = { save: vi.fn(), activate: vi.fn(), cancel: vi.fn(), remove: vi.fn(), run: vi.fn(), saveCategory: vi.fn(), addUsual: vi.fn(), dispose: vi.fn() };
const perms = { post: true, close: true };
const asked: { status?: string; categoryId?: string }[] = [];
let assets: FixedAsset[] = [];
let categories: AssetCategory[] = [];
let recon: AssetReconciliationRow[] = [];
let detail: FixedAssetDetail | undefined;

const ref = (id: string, code: string, name: string) => ({ id, code, name });
const account = (id: string, code: string, name: string, rootType: string, accountType: string | null) => ({ id, code, name, parentId: 'g', rootType, accountType, isGroup: false, isFrozen: false, isActive: true, templateKey: null });

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({
    data: [
      account('a-comp', '1205', 'Electronic Equipment', 'ASSET', 'FIXED_ASSET'),
      account('a-acc', '1208', 'Accumulated Depreciation', 'ASSET', 'ACCUMULATED_DEPRECIATION'),
      account('a-dep', '5214', 'Depreciation', 'EXPENSE', 'DEPRECIATION'),
      account('a-cash', '1131', 'Cash', 'ASSET', 'CASH'),
    ],
  }),
}));
vi.mock('@/hooks/accounting/use-assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-assets')>()),
  useAssetCategories: () => ({ data: categories }),
  useAssets: (filter: { status?: string; categoryId?: string }) => {
    asked.push(filter);
    return { data: assets, isLoading: false, isError: false };
  },
  useAsset: (id: string | null) => ({ data: id ? detail : undefined, isLoading: false }),
  useAssetBillLines: (categoryId: string) => ({
    data: categoryId ? [{ id: 'bl-1', billNumber: 'SBILL-00007', billDate: '2026-11-10', shopId: 's1', supplierName: 'Dell', description: 'Laptop', quantity: '1', cost: '60000.00', assets: 0 }] : [],
  }),
  useAssetReconciliation: () => ({ data: recon }),
  useSaveAsset: () => ({ mutate: mutates.save, isPending: false }),
  useActivateAsset: () => ({ mutate: mutates.activate, isPending: false }),
  useCancelAsset: () => ({ mutate: mutates.cancel, isPending: false }),
  useDeleteAsset: () => ({ mutate: mutates.remove, isPending: false }),
  useDisposeAsset: () => ({ mutate: mutates.dispose, isPending: false }),
  useRunDepreciation: () => ({ mutate: mutates.run, isPending: false }),
  useSaveAssetCategory: () => ({ mutate: mutates.saveCategory, isPending: false }),
  useAddUsualCategories: () => ({ mutate: mutates.addUsual, isPending: false }),
}));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main Shop' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_u: unknown, p: string) => (p === 'accounting:close' ? perms.close : perms.post) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const category = (over: Partial<AssetCategory> = {}): AssetCategory => ({
  id: 'c-1',
  name: 'Computers',
  assetAccount: ref('a-comp', '1205', 'Electronic Equipment'),
  accumulatedDepreciationAccount: ref('a-acc', '1208', 'Accumulated Depreciation'),
  depreciationAccount: ref('a-dep', '5214', 'Depreciation'),
  method: 'STRAIGHT_LINE',
  usefulLifeMonths: 36,
  residualPercent: '5.00',
  incomeTaxRate: '40.00',
  isActive: true,
  assets: 2,
  ...over,
});

const asset = (over: Partial<FixedAsset> = {}): FixedAsset => ({
  id: 'fa-1',
  assetNumber: 'FA-00001',
  name: 'Laptop',
  description: null,
  category: { id: 'c-1', name: 'Computers' },
  shop: { id: 's1', shopName: 'Main Shop' },
  purchaseDate: '2026-11-10',
  grossCost: '60000.00',
  residualValue: '3000.00',
  method: 'STRAIGHT_LINE',
  wdvRatePercent: null,
  usefulLifeMonths: 36,
  depreciationStartDate: '2026-11-10',
  depreciationEndDate: '2029-11-09',
  openingAccumulatedDepreciation: '0.00',
  accumulatedDepreciation: '1092.15',
  bookValue: '58907.85',
  bill: { itemId: 'bl-1', billId: 'b-1', billNumber: 'SBILL-00007' },
  incomeTaxOpeningWdv: null,
  disposal: null,
  status: 'ACTIVE',
  remarks: null,
  cancelReason: null,
  next: { id: 'l-2', periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: '1612.23', status: 'PENDING', note: null },
  ...over,
});

describe('FixedAssetsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asked.length = 0;
    perms.post = true;
    perms.close = true;
    categories = [category()];
    assets = [asset(), asset({ id: 'fa-2', assetNumber: 'FA-00002', name: 'Van', method: 'WRITTEN_DOWN_VALUE', wdvRatePercent: '34.36', status: 'DRAFT', grossCost: '800000.00', accumulatedDepreciation: '300000.00', bookValue: '500000.00', bill: null, next: null, usefulLifeMonths: 72 })];
    recon = [
      { account: ref('a-comp', '1205', 'Electronic Equipment'), kind: 'COST', register: '60000.00', ledger: '60000.00', difference: '0.00' },
      { account: ref('a-acc', '1208', 'Accumulated Depreciation'), kind: 'DEPRECIATION', register: '1092.15', ledger: '1092.15', difference: '0.00' },
    ];
    detail = undefined;
  });

  it('lists the register with book values and the next month, and totals the assets in use', () => {
    render();
    const [laptop, van] = within(screen.getByTestId('assets-table')).getAllByRole('row').slice(1);
    expect(laptop).toHaveTextContent('FA-00001 LaptopComputers · Main Shop · Straight line, 3 years · bill SBILL-00007');
    expect(laptop).toHaveTextContent('60,000.001,092.1558,907.851,612.23 on 31 Dec 2026In use');
    expect(van).toHaveTextContent('Written-down value 34.36% a year, 6 years');
    // Only the asset in use counts in the totals; a draft offers what a draft allows.
    expect(screen.getByTestId('assets-table')).toHaveTextContent('In use60,000.001,092.1558,907.85');
    fireEvent.click(within(van).getByRole('button', { name: /^Put into use/ }));
    expect(mutates.activate).toHaveBeenCalledWith('fa-2', expect.anything());
    expect(within(laptop).queryByRole('button', { name: /^Put into use/ })).not.toBeInTheDocument();

    fireEvent.click(within(laptop).getByRole('button', { name: /^Cancel/ }));
    changeField(within(laptop).getByLabelText('Why cancel'), { target: { value: 'Entered twice' } });
    fireEvent.click(within(laptop).getByRole('button', { name: 'Cancel asset' }));
    expect(mutates.cancel).toHaveBeenCalledWith({ id: 'fa-1', reason: 'Entered twice' }, expect.anything());

    changeField(screen.getByLabelText('Show assets'), { target: { value: 'ACTIVE' } });
    expect(asked.at(-1)).toEqual({ status: 'ACTIVE', categoryId: undefined });
    fireEvent.click(screen.getByRole('button', { name: 'Post depreciation due' }));
    expect(mutates.run).toHaveBeenCalled();
  });

  it('enters an asset from its bill line, leaving the category’s defaults to the server', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'New asset' }));
    const editor = screen.getByTestId('asset-editor');
    const save = within(editor).getByRole('button', { name: 'Save draft' });
    expect(save).toBeDisabled();
    changeField(within(editor).getByLabelText('Asset category'), { target: { value: 'c-1' } });
    // The bill line fills the name, cost, day bought and shop.
    changeField(within(editor).getByLabelText('Bill line'), { target: { value: 'bl-1' } });
    expect(within(editor).getByLabelText('Asset name')).toHaveValue('Laptop');
    expect(within(editor).getByLabelText('Asset cost')).toHaveValue('60000');
    expect(within(editor).getByLabelText('Residual value')).toHaveAttribute('placeholder', '3,000.00 (5%)');
    expect(within(editor).getByLabelText('Useful life months')).toHaveAttribute('placeholder', '36 (3 years)');
    expect(within(editor).queryByTestId('asset-problem')).not.toBeInTheDocument();
    fireEvent.click(save);
    expect(mutates.save).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          name: 'Laptop',
          categoryId: 'c-1',
          shopId: 's1',
          purchaseDate: '2026-11-10',
          grossCost: 60000,
          residualValue: undefined,
          method: undefined,
          usefulLifeMonths: undefined,
          depreciationStartDate: undefined,
          openingAccumulatedDepreciation: undefined,
          supplierBillItemId: 'bl-1',
          incomeTaxOpeningWdv: null,
          remarks: undefined,
        },
      },
      expect.anything(),
    );
  });

  it('shows an asset’s months with the book value after each', () => {
    detail = {
      ...asset(),
      schedule: [
        { id: 'l-1', periodStart: '2026-11-10', periodEnd: '2026-11-30', amount: '1092.15', status: 'POSTED', note: null },
        { id: 'l-2', periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: '1612.23', status: 'PENDING', note: 'The period of 2026-12-31 is locked' },
      ],
    };
    render();
    fireEvent.click(within(within(screen.getByTestId('assets-table')).getAllByRole('row')[1]).getByRole('button', { name: 'Months' }));
    const schedule = screen.getByTestId('asset-schedule');
    expect(schedule).toHaveTextContent('60,000.00 down to 3,000.00 from 10 Nov 2026 to 09 Nov 2029');
    expect(schedule).toHaveTextContent('10 Nov 2026 – 30 Nov 20261,092.1558,907.85Posted');
    expect(schedule).toHaveTextContent('1,612.2357,295.62To postThe period of 2026-12-31 is locked');
  });

  it('flags a register that differs from the books, and edits categories with the permission', () => {
    recon = [{ account: ref('a-comp', '1205', 'Electronic Equipment'), kind: 'COST', register: '60000.00', ledger: '45000.00', difference: '15000.00' }];
    const { unmount } = render();
    expect(screen.getByTestId('asset-reconciliation')).toHaveTextContent('1205 Electronic EquipmentCost60,000.0045,000.0015,000.00');
    expect(screen.getByText(/1 account\(s\) differ/)).toBeInTheDocument();
    expect(screen.getByTestId('asset-categories-table')).toHaveTextContent('Computers1205 Electronic Equipment5214 Depreciation / 1208 Accumulated DepreciationStraight line3 years5%40%2');
    fireEvent.click(screen.getByRole('button', { name: 'New category' }));
    const editor = screen.getByTestId('asset-category-editor');
    // Only accounts of the right kind are offered, and the depreciation accounts are filled in.
    expect(optionsOf(within(editor).getByLabelText('Fixed asset account'))).toEqual(['Choose…', '1205 Electronic Equipment']);
    expect(within(editor).getByLabelText('Accumulated depreciation account')).toHaveAttribute('data-value', 'a-acc');
    expect(within(editor).getByLabelText('Depreciation expense account')).toHaveAttribute('data-value', 'a-dep');
    changeField(within(editor).getByLabelText('Category name'), { target: { value: 'Servers' } });
    changeField(within(editor).getByLabelText('Fixed asset account'), { target: { value: 'a-comp' } });
    changeField(within(editor).getByLabelText('Category life months'), { target: { value: '72' } });
    changeField(within(editor).getByLabelText('Category Income Tax rate'), { target: { value: '40' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save category' }));
    expect(mutates.saveCategory).toHaveBeenCalledWith(
      {
        id: undefined,
        input: { name: 'Servers', assetAccountId: 'a-comp', accumulatedDepreciationAccountId: 'a-acc', depreciationAccountId: 'a-dep', method: 'STRAIGHT_LINE', usefulLifeMonths: 72, residualPercent: 5, incomeTaxRate: 40, isActive: true },
      },
      expect.anything(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add the usual categories' }));
    expect(mutates.addUsual).toHaveBeenCalled();
    unmount();

    perms.post = false;
    perms.close = false;
    render();
    expect(screen.queryByRole('button', { name: 'New asset' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New category' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Put into use/ })).not.toBeInTheDocument();
  });

  it('sells an asset into a cash or bank account, or scraps it, and shows what a disposal came to', () => {
    assets = [
      asset(),
      asset({ id: 'fa-3', assetNumber: 'FA-00003', name: 'Old van', status: 'DISPOSED', next: null, disposal: { date: '2026-11-12', kind: 'SALE', proceeds: '250000.00', gainLoss: '-30000.00', account: ref('a-cash', '1131', 'Cash'), remarks: 'Traded in' } }),
    ];
    render();
    const [laptop, van] = within(screen.getByTestId('assets-table')).getAllByRole('row').slice(1);
    expect(screen.getByTestId('disposal-FA-00003')).toHaveTextContent('Sold on 12 Nov 2026 for 2,50,000.00: a loss of 30,000.00 (Traded in)');
    expect(within(van).queryByRole('button', { name: /^Dispose/ })).not.toBeInTheDocument();

    fireEvent.click(within(laptop).getByRole('button', { name: /^Dispose/ }));
    const form = screen.getByTestId('dispose-form');
    expect(form).toHaveTextContent('Dispose of FA-00001 Laptop (book value 58,907.85)');
    const sell = within(form).getByRole('button', { name: 'Sell asset' });
    expect(sell).toBeDisabled();
    // Only cash and bank accounts are offered for the proceeds.
    expect(optionsOf(within(form).getByLabelText('Received into'))).toEqual(['Choose cash or bank…', '1131 Cash']);
    changeField(within(form).getByLabelText('Disposal date'), { target: { value: '2026-11-16' } });
    changeField(within(form).getByLabelText('Disposal proceeds'), { target: { value: '65000' } });
    expect(sell).toBeDisabled();
    changeField(within(form).getByLabelText('Received into'), { target: { value: 'a-cash' } });
    expect(within(form).getByTestId('dispose-outcome')).toHaveTextContent('About 6,092.15 of gain, or a little more.');
    fireEvent.click(sell);
    expect(mutates.dispose).toHaveBeenCalledWith({ id: 'fa-1', input: { disposalDate: '2026-11-16', kind: 'SALE', proceeds: 65000, accountId: 'a-cash', remarks: undefined } }, expect.anything());

    // Scrapped: nothing fetched, no account.
    changeField(within(form).getByLabelText('Disposal kind'), { target: { value: 'SCRAP' } });
    expect(within(form).queryByLabelText('Disposal proceeds')).not.toBeInTheDocument();
    expect(within(form).getByTestId('dispose-outcome')).toHaveTextContent('About 58,907.85 of loss, or a little less.');
    fireEvent.click(within(form).getByRole('button', { name: 'Scrap asset' }));
    expect(mutates.dispose).toHaveBeenLastCalledWith({ id: 'fa-1', input: { disposalDate: '2026-11-16', kind: 'SCRAP', proceeds: undefined, accountId: undefined, remarks: undefined } }, expect.anything());
  });

  it('writes a life in years and months', () => {
    expect([lifeLabel(36), lifeLabel(30), lifeLabel(8), lifeLabel(13)]).toEqual(['3 years', '2 years 6 months', '8 months', '1 year 1 month']);
  });

  it('shows an asset’s months when its row is clicked', () => {
    detail = { ...asset(), schedule: [] };
    render();
    expect(screen.queryByTestId('asset-schedule')).not.toBeInTheDocument();
    // The blank space beside the row's buttons is theirs, so a near miss does nothing.
    fireEvent.click(within(within(screen.getByTestId('assets-table')).getAllByRole('row')[1]).getByRole('button', { name: 'Months' }).closest('td')!);
    expect(screen.queryByTestId('asset-schedule')).not.toBeInTheDocument();
    fireEvent.click(within(within(screen.getByTestId('assets-table')).getAllByRole('row')[1]).getByText('1,092.15'));
    expect(screen.getByTestId('asset-schedule')).toBeInTheDocument();
  });
});
