import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PricingPage } from './PricingPage';
import { pickProduct } from '@/test/product-picker';

const state = { canEdit: true };
const mutates = {
  createList: vi.fn(),
  updateList: vi.fn(),
  removeList: vi.fn(),
  createItem: vi.fn(),
  updateItem: vi.fn(),
  removeItem: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  removeRule: vi.fn(),
  resolve: vi.fn(),
};
const lists = [
  { id: 'l-retail', name: 'Retail', kind: 'SELLING', currency: null, isDefault: true, shopId: null, customerId: null, isActive: true, _count: { items: 1 } },
  { id: 'l-ravi', name: 'Ravi wholesale', kind: 'SELLING', currency: null, isDefault: false, shopId: null, customerId: 'c-ravi', customer: { id: 'c-ravi', customerName: 'Ravi Traders' }, isActive: true, _count: { items: 0 } },
];
const items = [
  { id: 'i-1', priceListId: 'l-retail', productId: 'p-rice', uom: null, rate: '95.00', validFrom: '2026-11-01T00:00:00.000Z', validUpto: null, product: { id: 'p-rice', productCode: 'RICE-5', description: 'Rice 5 kg', uom: 'bag', sellingPrice: '100.00' } },
];
const rules = [
  {
    id: 'r-bulk',
    name: 'Bulk 10%',
    kind: 'SELLING',
    isActive: true,
    priority: 20,
    stackable: false,
    stopFurther: false,
    scope: 'PRODUCT',
    productId: 'p-rice',
    product: { id: 'p-rice', productCode: 'RICE-5', description: 'Rice 5 kg' },
    category: null,
    brand: null,
    customerId: null,
    shopId: null,
    minQty: '20.000',
    maxQty: null,
    minAmount: null,
    maxAmount: null,
    discountPercent: '10.0000',
    rate: null,
    freeQty: null,
    validFrom: null,
    validUpto: null,
  },
];
const products = [
  { id: 'p-rice', productCode: 'RICE-5', description: 'Rice 5 kg', uom: 'bag', category: 'Grocery', brand: 'Kaveri', sellingPrice: 100 },
  { id: 'p-oil', productCode: 'OIL-1', description: 'Oil 1 L', uom: 'pcs', category: 'Grocery', brand: 'Sun', sellingPrice: 150 },
];

vi.mock('@/hooks/use-pricing', () => ({
  usePriceLists: () => ({ data: lists, isLoading: false }),
  usePricingRules: () => ({ data: rules, isLoading: false }),
  useItemPrices: (id: string | null) => ({ data: id === 'l-retail' ? items : [], isLoading: false }),
  useCreatePriceList: () => ({ mutate: mutates.createList, isPending: false }),
  useUpdatePriceList: () => ({ mutate: mutates.updateList, isPending: false }),
  useDeletePriceList: () => ({ mutate: mutates.removeList, isPending: false }),
  useCreateItemPrice: () => ({ mutate: mutates.createItem, isPending: false }),
  useUpdateItemPrice: () => ({ mutate: mutates.updateItem, isPending: false }),
  useDeleteItemPrice: () => ({ mutate: mutates.removeItem, isPending: false }),
  useCreatePricingRule: () => ({ mutate: mutates.createRule, isPending: false }),
  useUpdatePricingRule: () => ({ mutate: mutates.updateRule, isPending: false }),
  useDeletePricingRule: () => ({ mutate: mutates.removeRule, isPending: false }),
  useResolvePrices: () => ({ mutate: mutates.resolve, isPending: false }),
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: { items: products } }) }));
vi.mock('@/hooks/use-crm', () => ({
  useCrmNodes: () => ({
    data: [
      { id: 'g-all', name: 'All customers', parentId: null, isGroup: true, isActive: true },
      { id: 'g-wholesale', name: 'Wholesale', parentId: 'g-all', isGroup: false, isActive: true },
    ],
  }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c-ravi', customerName: 'Ravi Traders' }] }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's-1', shopName: 'MG Road' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => state.canEdit }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const render = (path = '/pricing') =>
  rtlRender(
    <MemoryRouter initialEntries={[path]}>
      <PricingPage />
    </MemoryRouter>,
  );

describe('PricingPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canEdit = true;
  });

  it('lists the price lists with who they are for, opens a list’s prices and adds one', () => {
    render();
    expect(screen.getByTestId('price-list-l-retail')).toHaveTextContent('Company default');
    expect(screen.getByTestId('price-list-l-ravi')).toHaveTextContent('Customer: Ravi Traders');
    fireEvent.click(within(screen.getByTestId('price-list-l-retail')).getByRole('button', { name: 'Prices' }));
    const prices = screen.getByTestId('item-prices');
    expect(within(prices).getByTestId('item-price-i-1')).toHaveTextContent('RICE-5 Rice 5 kg');
    expect(within(prices).getByTestId('item-price-i-1')).toHaveTextContent('95.00');
    expect(within(prices).getByTestId('item-price-i-1')).toHaveTextContent('From 1 Nov 2026');

    const form = screen.getByTestId('item-price-form');
    pickProduct(within(form).getByLabelText('Item price product'), 'OIL-1');
    fireEvent.change(within(form).getByLabelText('Item price rate'), { target: { value: '140' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add price' }));
    expect(mutates.createItem).toHaveBeenCalledWith({ listId: 'l-retail', productId: 'p-oil', uom: null, rate: 140, validFrom: null, validUpto: null }, expect.anything());
  });

  it('opens a list’s prices when its row is clicked, and closes them on the next click', () => {
    render();
    const row = screen.getByTestId('price-list-l-retail');
    fireEvent.click(within(row).getByText('Company default'));
    expect(screen.getByTestId('item-prices')).toBeInTheDocument();
    fireEvent.click(within(row).getByText('Company default'));
    expect(screen.queryByTestId('item-prices')).toBeNull();
  });

  it('adds a shop price list, and needs the shop first', () => {
    render();
    const form = screen.getByTestId('price-list-form');
    fireEvent.change(within(form).getByLabelText('Price list name'), { target: { value: 'MG Road' } });
    fireEvent.change(within(form).getByLabelText('Price list used for'), { target: { value: 'SHOP' } });
    const add = within(form).getByRole('button', { name: 'Add list' });
    expect(add).toBeDisabled();
    expect(form).toHaveTextContent('Choose the shop.');
    fireEvent.change(within(form).getByLabelText('Price list shop'), { target: { value: 's-1' } });
    fireEvent.click(add);
    expect(mutates.createList).toHaveBeenCalledWith({ name: 'MG Road', kind: 'SELLING', isDefault: false, shopId: 's-1', customerId: null, customerGroupId: null, isActive: true }, expect.anything());
  });

  it('shows the rules in words and adds a category rule', () => {
    render('/pricing?tab=rules');
    const bulk = screen.getByTestId('pricing-rule-r-bulk');
    expect(bulk).toHaveTextContent('RICE-5 Rice 5 kg');
    expect(bulk).toHaveTextContent('Quantity 20 or more');
    expect(bulk).toHaveTextContent('10% off');

    const form = screen.getByTestId('pricing-rule-form');
    fireEvent.change(within(form).getByLabelText('Rule name'), { target: { value: 'Grocery week' } });
    fireEvent.change(within(form).getByLabelText('Rule applies to'), { target: { value: 'CATEGORY' } });
    const add = within(form).getByRole('button', { name: 'Add rule' });
    expect(add).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Rule category'), { target: { value: 'Grocery' } });
    fireEvent.change(within(form).getByLabelText('Rule value'), { target: { value: '5' } });
    fireEvent.change(within(form).getByLabelText('Rule valid until'), { target: { value: '2026-11-30' } });
    fireEvent.click(add);
    expect(mutates.createRule).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Grocery week', scope: 'CATEGORY', category: 'Grocery', productId: null, discountPercent: 5, rate: null, freeQty: null, validUpto: '2026-11-30', priority: 0 }),
      expect.anything(),
    );
  });

  it('checks a price and says where it came from', () => {
    mutates.resolve.mockImplementation((_input, { onSuccess }) =>
      onSuccess({ date: '2026-11-23', lines: [{ key: '0', productId: 'p-rice', quantity: 20, baseRate: 95, baseSource: { type: 'PRICE_LIST', priceListId: 'l-retail' }, rate: 85.5, appliedRuleIds: ['r-bulk'], freeQty: 0 }] }),
    );
    render('/pricing?tab=check');
    const check = screen.getByTestId('price-check');
    pickProduct(within(check).getByLabelText('Check product'), 'RICE-5');
    fireEvent.change(within(check).getByLabelText('Check quantity'), { target: { value: '20' } });
    fireEvent.click(within(check).getByRole('button', { name: 'Check price' }));
    expect(mutates.resolve).toHaveBeenCalledWith({ customerId: undefined, shopId: undefined, date: undefined, lines: [{ productId: 'p-rice', quantity: 20 }] }, expect.anything());
    const result = screen.getByTestId('price-check-result');
    expect(result).toHaveTextContent('85.50 each');
    expect(result).toHaveTextContent('from “Retail”');
    expect(result).toHaveTextContent('Rules applied: “Bulk 10%”.');
  });

  it('adds a price list for a customer group, named by its place in the tree (B2.2)', () => {
    render();
    const form = screen.getByTestId('price-list-form');
    fireEvent.change(within(form).getByLabelText('Price list name'), { target: { value: 'Wholesale' } });
    fireEvent.change(within(form).getByLabelText('Price list used for'), { target: { value: 'GROUP' } });
    const groups = within(form).getByLabelText('Price list customer group');
    expect(within(groups).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a group…', 'All customers', 'All customers › Wholesale']);
    fireEvent.change(groups, { target: { value: 'g-wholesale' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add list' }));
    expect(mutates.createList).toHaveBeenCalledWith(expect.objectContaining({ name: 'Wholesale', isDefault: false, shopId: null, customerId: null, customerGroupId: 'g-wholesale' }), expect.anything());
  });

  it('lets someone without product:write read prices but not change them', () => {
    state.canEdit = false;
    render();
    expect(screen.getByTestId('price-list-l-retail')).toBeInTheDocument();
    expect(screen.queryByTestId('price-list-form')).toBeNull();
    expect(within(screen.getByTestId('price-list-l-retail')).queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});
