import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULT_MENU, type MenuItem } from '@/lib/canteen-menu';
import { PosPage } from './PosPage';

// The till charges what the server will: the price plus GST and cess (pos.service), or the sale is refused.

const post = vi.fn();
const profileState: { profiles: unknown[] } = { profiles: [] };
const products = [
  { id: 'p-shirt', productCode: 'SHIRT', description: 'Cotton shirt', uom: 'PCS', sellingPrice: 100, gstRate: 18, effectiveGstRate: 18, effectiveCessRate: 0, effectiveCessPerUnit: 0, currentStock: 10, plants: [{ shopId: 's-1', minStockLevel: 8 }] },
  { id: 'p-cola', productCode: 'COLA', description: 'Cola 1 L', sellingPrice: 50, gstRate: 28, effectiveGstRate: 28, effectiveCessRate: 12, effectiveCessPerUnit: 0, currentStock: 1 },
  { id: 'p-rice', productCode: 'RICE', description: 'Loose rice', sellingPrice: 60, gstRate: 0, effectiveGstRate: 0, reservedStock: 4, availableStock: 6 },
  { id: 'p-phone', productCode: 'PHONE', description: 'Phone', sellingPrice: 1000, gstRate: 0, effectiveGstRate: 0, isSerialised: true },
  // The till's service placeholder: never offered as a product.
  { id: 'p-svc', productCode: 'SVC-POS-S1', description: 'Service line (POS)', sellingPrice: 0, gstRate: 0, effectiveGstRate: 0 },
  { id: 'p-tee', productCode: 'TEE', description: 'Tee', sellingPrice: 200, gstRate: 5, effectiveGstRate: 5, effectiveCessRate: 0, effectiveCessPerUnit: 0, isTemplate: true },
];
const productFilters: unknown[] = [];
const teeVariant = (id: string, size: string, price: string) => ({ id, productCode: `TEE-${size}`, description: `Tee (${size})`, isActive: true, sellingPrice: price, stock: 5, variantValues: [{ attribute: { id: 'size', name: 'Size' }, value: { id: size, value: size, code: size, sortOrder: size === 'S' ? 0 : 1 } }] });
vi.mock('@/hooks/use-variants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-variants')>()),
  useProductVariants: () => ({ data: { productId: 'p-tee', isTemplate: true, template: null, values: [], variants: [teeVariant('v-s', 'S', '200'), teeVariant('v-m', 'M', '220')] } }),
}));

// The server's canteen menus, one per branch, refusing a save made on an older version as the API does.
type SavedMenu = { items: MenuItem[]; version: number };
const menuServer = { menus: new Map<string, SavedMenu>(), saves: 0, down: false, refuse: false };
const branchOf = (url: string) => url.replace('/pos/menu/', '');
const menuGet = async (url: string) => {
  if (menuServer.down) throw new Error('Network Error');
  return { data: { success: true, data: structuredClone(menuServer.menus.get(branchOf(url)) ?? null) } };
};
const menuPut = async (url: string, body: { items: MenuItem[]; expectedVersion: number }) => {
  menuServer.saves += 1;
  if (menuServer.refuse) throw { response: { status: 500, data: { message: 'Not saved' } } };
  if ((menuServer.menus.get(branchOf(url))?.version ?? 0) !== body.expectedVersion) throw { response: { status: 409, data: {} } };
  const saved = { items: structuredClone(body.items), version: body.expectedVersion + 1 };
  menuServer.menus.set(branchOf(url), saved);
  return { data: { success: true, data: structuredClone(saved) } };
};
vi.mock('@/api/client', () => ({ api: { post: (...args: unknown[]) => post(...args), get: (url: string) => menuGet(url), put: (url: string, body: never) => menuPut(url, body) } }));
const productMeta: { total?: number } = {};
vi.mock('@/hooks/use-products', () => ({ useProducts: (filters: unknown) => { productFilters.push(filters); return { data: { items: products, meta: productMeta.total ? { total: productMeta.total } : undefined }, isLoading: false, isFetching: false }; } }));
// The company's business template: none (the standard till) unless a test switches on the Guest house one.
const templateState = { template: null as string | null };
vi.mock('@/hooks/use-business-template', () => ({
  GUEST_HOUSE_TEMPLATE: 'guest-house',
  useBusinessTemplate: () => ({ template: templateState.template, isLoading: false }),
  useIsGuestHouse: () => templateState.template === 'guest-house',
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-suggested-prices', () => ({ useSuggestedPrices: () => ({ active: false, suggestions: new Map(), canOverride: true }) }));
vi.mock('@/hooks/use-pos-profiles', () => ({ STANDARD_POS_METHODS: ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'], usePosProfiles: () => ({ data: profileState.profiles }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true, hasAnyPermission: () => true }));
const unitState: { units: unknown } = { units: undefined };
vi.mock('@/hooks/use-units', () => ({ useProductUnits: (id: string | null) => ({ data: id ? unitState.units : undefined }) }));
const shiftState: { shifts: unknown[] } = { shifts: [] };
vi.mock('@/hooks/use-pos-shifts', () => ({
  useOpenShifts: () => ({ data: shiftState.shifts, refetch: vi.fn() }),
  useOpenShift: () => ({ mutate: vi.fn(), isPending: false }),
  useCloseShift: () => ({ mutate: vi.fn(), isPending: false }),
}));
const printReceipt = vi.fn((_receipt: unknown) => true);
vi.mock('@/lib/pos-receipt', () => ({ printReceipt: (receipt: unknown) => printReceipt(receipt) }));
const authState = { shopId: 's-1' };
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', shopId: authState.shopId } }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
const moduleState = { serials: false };
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null, useModuleUsable: () => (key: string) => (key === 'serials' ? moduleState.serials : true) }));
const inStock = [{ id: 'sn-1', serial: 'PH-1' }, { id: 'sn-2', serial: 'PH-2' }];
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: () => ({ data: inStock }),
}));

const toastError = vi.fn();
const toastInfo = vi.fn();
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: (...args: unknown[]) => toastInfo(...args), error: (...args: unknown[]) => toastError(...args) } }));

// A walk-in sale needs the buyer's name: these tests sell to one named "Ravi" unless told otherwise.
const renderPage = (walkInName: string | null = 'Ravi') => {
  const view = render(
    <MemoryRouter>
      <PosPage />
    </MemoryRouter>,
  );
  const nameField = screen.queryByLabelText(/Customer's name/);
  if (walkInName !== null && nameField) fireEvent.change(nameField, { target: { value: walkInName } });
  return view;
};
const totals = () => screen.getByTestId('pos-totals');

describe('PosPage totals', () => {
  beforeEach(() => {
    post.mockReset();
    toastError.mockReset();
    post.mockResolvedValue({ data: { data: { invoice: { id: 'inv-1', invoiceNumber: 'INV-1' } } } });
    profileState.profiles = [];
    shiftState.shifts = [];
    templateState.template = null;
  });

  it('lists only products with stock on hand, 30 at a time, and shows more on request', () => {
    productMeta.total = 95;
    try {
      renderPage(null);
      expect(productFilters.at(-1)).toMatchObject({ stockStatus: 'available', limit: 30 });
      expect(screen.getByTestId('pos-product-count')).toHaveTextContent('of 95 products in stock');
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      expect(productFilters.at(-1)).toMatchObject({ stockStatus: 'available', limit: 60 });
    } finally {
      delete productMeta.total;
    }
  });

  it("asks a walk-in buyer's name (mobile optional) and sends it with the sale, with no menu or timing", async () => {
    renderPage(null);
    expect(screen.queryByTestId('pos-canteen-menu')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Timing')).not.toBeInTheDocument();
    expect(screen.getByTestId('pos-walk-in')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(post).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Enter the walk-in customer's name");
    fireEvent.change(screen.getByLabelText(/Customer's name/), { target: { value: ' Ravi Kumar ' } });
    fireEvent.change(screen.getByLabelText(/Mobile number/), { target: { value: '98765 43210' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ walkIn: true, walkInName: 'Ravi Kumar', walkInPhone: '98765 43210' });
    expect(post.mock.calls[0][1]).not.toHaveProperty('customerId');
    expect(post.mock.calls[0][1]).not.toHaveProperty('remarks');
  });

  it('sells to the walk-in customer, not the till\'s default, when the till starts on walk-in', async () => {
    profileState.profiles = [
      { id: 'p1', name: 'Counter 1', shopId: 's-1', priceListId: null, priceList: null, paymentMethods: ['CASH'], defaultCustomerId: 'c-walk', defaultCustomer: { id: 'c-walk', customerName: 'Walk-in customer', customerCode: 'WALK-IN' }, receiptFormat: 'THERMAL_58', receiptFooter: null, isDefault: true, isActive: true, shop: { id: 's-1', shopName: 'MG Road' } },
    ];
    renderPage('Meena');
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ walkIn: true, walkInName: 'Meena' });
    expect(post.mock.calls[0][1]).not.toHaveProperty('customerId');
    expect(post.mock.calls[0][1]).not.toHaveProperty('walkInPhone');
  });

  it('adds GST to the total, and takes exactly that as payment', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    expect(within(totals()).getByText('Before tax').nextSibling).toHaveTextContent('200');
    expect(within(totals()).getByText('GST').nextSibling).toHaveTextContent('36');
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('236');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ payments: [{ method: 'CASH', amount: 236 }], lines: [{ productId: 'p-shirt', quantity: 2 }] });
  });

  it('works out the change to give back, refuses a short amount, and charges only the total', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.change(screen.getByLabelText('Amount received'), { target: { value: '200' } });
    expect(screen.getByTestId('pos-change')).toHaveTextContent('Short by ₹36');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Amount received'), { target: { value: '300' } });
    expect(screen.getByTestId('pos-change')).toHaveTextContent('Change to give back₹64');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ payments: [{ method: 'CASH', amount: 236 }] });
  });

  it('removes the ticked items from the cart, or one item with its delete button', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    expect(screen.getByRole('button', { name: 'Remove selected' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Select Cotton shirt'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected (1)' }));
    expect(screen.queryByLabelText('Quantity for Cotton shirt')).not.toBeInTheDocument();
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('60');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Loose rice' }));
    expect(screen.getByText('Your cart is empty.')).toBeInTheDocument();
  });

  it('sells in the stock unit: the cart has a quantity beside each name and no unit field', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    expect(screen.queryByLabelText('Unit for Cotton shirt')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity for Cotton shirt'), { target: { value: '3' } });
    expect(within(totals()).getByText('Before tax').nextSibling).toHaveTextContent('300');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].lines[0]).toEqual({ productId: 'p-shirt', quantity: 3, discountAmount: 0 });
  });

  it("lists templates without their variants, and sells the sizes picked from a template's grid (B3.2b)", async () => {
    productFilters.length = 0;
    renderPage();
    expect(productFilters.at(-1)).toMatchObject({ hideVariants: true });
    fireEvent.change(screen.getByLabelText('Search by product or barcode'), { target: { value: 'tee' } });
    // A search finds variants too.
    expect(productFilters.at(-1)).toMatchObject({ search: 'tee', hideVariants: false });
    fireEvent.click(screen.getByRole('button', { name: /^Tee.*Pick a variant/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Quantity of Size S'), { target: { value: '2' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity of Size M'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // 2 × 200 + 220 = 620 before tax, 5% GST (the template's) on top.
    expect(within(totals()).getByText('Before tax').nextSibling).toHaveTextContent('620');
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('651');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ lines: [{ productId: 'v-s', quantity: 2 }, { productId: 'v-m', quantity: 1 }] });
  });

  it('says how much of a product is free and how much is reserved for orders (B3.5a)', () => {
    renderPage();
    const tiles = screen.getAllByTestId('pos-reserved');
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toHaveTextContent('6 free · 4 reserved for orders');
    expect(tiles[0].closest('button')).toHaveTextContent('Loose rice');
  });

  it("includes the cess of a product's HSN rate, and charges no GST on an exempt product", () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Cola 1 L/ }));
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    // Cola: 50 + 28% GST (14) + 12% cess (6) = 70; rice: 60, no GST.
    expect(within(totals()).getByText('GST and cess').nextSibling).toHaveTextContent('20');
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('130');
  });

  it("sells through the till's profile: its methods, and a receipt to print (B4a)", async () => {
    profileState.profiles = [
      { id: 'p1', name: 'Counter 1', shopId: 's-1', priceListId: 'l1', priceList: { id: 'l1', name: 'Counter offer' }, paymentMethods: ['CASH', 'UPI'], defaultCustomerId: null, receiptFormat: 'THERMAL_58', receiptFooter: 'Thank you', isDefault: true, isActive: true, shop: { id: 's-1', shopName: 'MG Road' } },
    ];
    renderPage();
    expect(screen.getByTestId('pos-profile-picker')).toHaveTextContent('Till: Counter 1 · prices from Counter offer');
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ posProfileId: 'p1', payments: [{ method: 'CASH', amount: 60 }] });
    expect(await screen.findByRole('button', { name: 'Print receipt INV-1' })).toBeInTheDocument();
  });

  it('holds the sale on a till that needs a shift until one is open, and shows the open shift (B4b)', () => {
    const till = { id: 'p1', name: 'Counter 1', shopId: 's-1', priceListId: null, paymentMethods: [], defaultCustomerId: null, receiptFormat: 'THERMAL_80', receiptFooter: null, isDefault: true, isActive: true, requiresShift: true };
    profileState.profiles = [till];
    const { unmount } = renderPage();
    expect(screen.getByTestId('pos-shift')).toHaveTextContent('No shift is open on Counter 1. This till needs an open shift to sell.');
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    expect(screen.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
    unmount();

    shiftState.shifts = [{ id: 'sh1', shopId: 's-1', posProfileId: 'p1', status: 'OPEN', openingCash: '500', openedAt: '2026-11-23T03:30:00.000Z', openedByName: 'Asha', salesCount: 2, salesTotal: '236', paymentTotals: { CASH: 118, UPI: 118 }, cashSales: '118', expectedCash: '618' }];
    renderPage();
    expect(screen.getByTestId('pos-shift')).toHaveTextContent('Asha');
    expect(screen.getByTestId('pos-shift')).toHaveTextContent('Cash expected ₹618.00');
    fireEvent.click(screen.getByRole('button', { name: /Loose rice/ }));
    expect(screen.getByRole('button', { name: 'Complete sale' })).toBeEnabled();
  });

  it('sells a serialised product with the serials picked from stock (B3.7b)', async () => {
    moduleState.serials = true;
    try {
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Phone/ }));
      const picker = screen.getByTestId('serial-picker');
      expect(picker).toHaveTextContent('0 of 1 chosen');
      fireEvent.click(within(picker).getByRole('button', { name: 'PH-2' }));
      expect(picker).toHaveTextContent('1 of 1 chosen');
      fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0][1]).toMatchObject({ lines: [{ productId: 'p-phone', quantity: 1, serialNumbers: ['PH-2'] }] });
    } finally {
      moduleState.serials = false;
    }
  });

  it('asks for no serials with the serials module off', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Phone/ }));
    expect(screen.queryByTestId('serial-picker')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].lines[0]).not.toHaveProperty('serialNumbers');
  });

  it('shows the stock left on each product and in the cart, counting what is already in the cart', () => {
    renderPage();
    const shirt = screen.getByRole('button', { name: /^Cotton shirt/ });
    expect(within(shirt).getByTestId('pos-stock-left')).toHaveTextContent('10 PCS left');
    fireEvent.click(shirt);
    fireEvent.click(shirt);
    // 8 left is at the shop's minimum: amber.
    expect(within(shirt).getByTestId('pos-stock-left')).toHaveTextContent('8 PCS left');
    expect(within(shirt).getByTestId('pos-stock-left').className).toContain('amber');
    expect(screen.getByTestId('pos-cart-stock-left')).toHaveTextContent('8 PCS left');
    const cola = screen.getByRole('button', { name: /^Cola 1 L/ });
    fireEvent.click(cola);
    expect(within(cola).getByTestId('pos-stock-left')).toHaveTextContent('No stock left');
    fireEvent.click(cola);
    expect(within(cola).getByTestId('pos-stock-left')).toHaveTextContent('1 more than in stock');
    expect(within(cola).getByTestId('pos-stock-left').className).toContain('destructive');
    // Free / reserved stock: what is left to sell.
    expect(within(screen.getByRole('button', { name: /Loose rice/ })).getByTestId('pos-stock-left')).toHaveTextContent('6 left');
    expect(screen.queryByRole('button', { name: /Service line \(POS\)/ })).not.toBeInTheDocument();
  });

  it('sells a service line with everything on it typed at the till, and no stock', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Service line' }));
    const line = screen.getByTestId('pos-service-line');
    expect(within(line).queryByTestId('pos-cart-stock-left')).not.toBeInTheDocument();
    fireEvent.change(within(line).getByLabelText('Service description'), { target: { value: 'Fitting charges' } });
    fireEvent.change(within(line).getByLabelText('Quantity for Fitting charges'), { target: { value: '2' } });
    fireEvent.change(within(line).getByLabelText('Price for Fitting charges'), { target: { value: '250' } });
    fireEvent.change(within(line).getByLabelText('SAC or HSN for Fitting charges'), { target: { value: '998714' } });
    fireEvent.change(within(line).getByLabelText('Unit for Fitting charges'), { target: { value: 'hrs' } });
    // 2 × 250 at the default 18%.
    expect(within(totals()).getByText('Before tax').nextSibling).toHaveTextContent('500');
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('590');
    fireEvent.change(within(line).getByLabelText('GST for Fitting charges'), { target: { value: '5' } });
    fireEvent.change(within(line).getByLabelText('Discount for Fitting charges'), { target: { value: '50' } });
    // (500 − 50) + 5% = 472.50.
    expect(within(totals()).getByText('Before tax').nextSibling).toHaveTextContent('450');
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('472.5');
    fireEvent.click(screen.getByRole('button', { name: /^Cotton shirt/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].lines).toEqual([
      { service: { description: 'Fitting charges', unitPrice: 250, gstRate: 5, uom: 'hrs', hsnCode: '998714' }, quantity: 2, discountAmount: 50 },
      { productId: 'p-shirt', quantity: 1, discountAmount: 0 },
    ]);
    expect(post.mock.calls[0][1].payments).toEqual([{ method: 'CASH', amount: 590.5 }]);
  });

  it('will not sell a service line until it says what the service is', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Service line' }));
    fireEvent.change(screen.getByLabelText('Price for Service'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(post).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('Service line: Describe the service');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Service' }));
    expect(screen.getByText('Your cart is empty.')).toBeInTheDocument();
  });
});

describe('PosPage on the Guest house template', () => {
  beforeEach(() => {
    templateState.template = 'guest-house';
    authState.shopId = 's-1';
    printReceipt.mockClear();
    post.mockReset();
    toastError.mockReset();
    toastInfo.mockReset();
    Object.assign(menuServer, { menus: new Map(), saves: 0, down: false, refuse: false });
    post.mockResolvedValue({ data: { data: { invoice: { id: 'inv-1', invoiceNumber: 'INV-1' } } } });
    profileState.profiles = [];
    shiftState.shifts = [];
    localStorage.clear();
  });

  const openTill = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const till = () => <QueryClientProvider client={client}><MemoryRouter><PosPage /></MemoryRouter></QueryClientProvider>;
    const view = render(till());
    const workIn = async (shopId: string) => {
      authState.shopId = shopId;
      view.rerender(till());
      await screen.findByTestId('pos-canteen-menu');
    };
    const refresh = () => act(() => client.refetchQueries({ queryKey: ['pos-menu'] }));
    return { ...view, workIn, refresh };
  };
  const renderMenu = async () => {
    const till = openTill();
    await screen.findByTestId('pos-canteen-menu');
    return till;
  };
  const tea = () => screen.getByRole('button', { name: /^Tea/ });
  const priceOnServer = (shopId: string, id = 'tea') => menuServer.menus.get(shopId)?.items.find((item) => item.id === id)?.price;
  const menuWith = (id: string, price: number) => DEFAULT_MENU.map((item) => (item.id === id ? { ...item, price } : item));
  const typePrice = (label: string, value: string) => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.blur(screen.getByLabelText(label));
  };
  const editMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Edit menu' }));
  const doneEditing = () => fireEvent.click(screen.getByRole('button', { name: 'Done' }));

  it('shows only the canteen menu, not the products, and sells at the executive price with no GST', async () => {
    await renderMenu();
    expect(screen.getByTestId('pos-canteen-menu')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cotton shirt/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Tea/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Tea/ }));
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('14.14');
    // No GST on the menu: only the total is shown.
    expect(within(totals()).queryByText('GST')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tea/ })).toHaveTextContent('2');
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].lines).toEqual([
      expect.objectContaining({ quantity: 2, service: expect.objectContaining({ description: 'Tea (140 ml)', unitPrice: 7.07, gstRate: 0 }) }),
    ]);
  });

  it('takes a walk-in sale with no name or mobile number, and the parcel timing from the clock', async () => {
    await renderMenu();
    expect(screen.getByLabelText("Customer's name (optional)")).not.toBeRequired();
    fireEvent.click(screen.getByRole('button', { name: /^Coffee/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(toastError).not.toHaveBeenCalled();
    expect(post.mock.calls[0][1]).toMatchObject({ walkIn: true, remarks: expect.stringMatching(/^POS sale · .+ \(\d+:\d\d [AP]M – \d+:\d\d [AP]M\)$/) });
    // Nobody was named, so the bill says it was a token customer.
    expect(post.mock.calls[0][1]).toMatchObject({ walkInName: 'Token customer' });
    expect(post.mock.calls[0][1]).not.toHaveProperty('walkInPhone');
  });

  const customerBox = () => screen.getByRole('combobox', { name: 'Customer' });
  const pickCustomer = async (name: string) => {
    fireEvent.keyDown(customerBox(), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name }));
  };
  const sell = async (times = 1) => {
    fireEvent.click(tea());
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(times));
    await screen.findByRole('button', { name: /^Print receipt/ });
  };

  it('starts on the token customer and offers the sale types, which go on the sale and its bill', async () => {
    await renderMenu();
    expect(customerBox()).toHaveTextContent('Token customer');
    fireEvent.keyDown(customerBox(), { key: 'ArrowDown' });
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Token customer', 'Executive Sales', 'Stoppage Sales', 'Other Sales']);
    fireEvent.click(screen.getByRole('option', { name: 'Executive Sales' }));
    await sell();
    expect(post.mock.calls[0][1]).toMatchObject({ walkIn: true, walkInName: 'Executive Sales' });
    expect(post.mock.calls[0][1]).not.toHaveProperty('customerId');
    fireEvent.click(screen.getByRole('button', { name: /^Print receipt/ }));
    expect(printReceipt).toHaveBeenCalledWith(expect.objectContaining({ buyer: expect.objectContaining({ name: 'Executive Sales' }), timing: expect.stringMatching(/\(\d+:\d\d [AP]M – /) }));
    // The next sale is to a token customer again.
    expect(customerBox()).toHaveTextContent('Token customer');

    await pickCustomer('Stoppage Sales');
    fireEvent.change(screen.getByLabelText("Customer's name (optional)"), { target: { value: ' Ravi ' } });
    await sell(2);
    expect(post.mock.calls[1][1]).toMatchObject({ walkInName: 'Stoppage Sales · Ravi' });
  });

  it('sends the parcel timing the cashier picks by hand', async () => {
    await renderMenu();
    fireEvent.change(screen.getByLabelText('Timing'), { target: { value: 'lunch' } });
    expect(screen.getByTestId('pos-parcel-status')).toHaveTextContent('Picked by hand: Lunch.');
    fireEvent.click(screen.getByRole('button', { name: /^Meals/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ remarks: 'POS sale · Lunch (12:30 PM – 1:30 PM)' });
  });

  it('shows each cart item on one line with only its name, quantity and price', async () => {
    await renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /^Idly/ }));
    const line = screen.getByTestId('pos-service-line');
    expect(line).toHaveTextContent('Idly');
    expect(within(line).getByLabelText(/^Quantity for Idly/)).toHaveValue(1);
    expect(within(line).getByLabelText(/^Price for Idly/)).toHaveValue(9.39);
    for (const gone of [/^Unit for/, /^GST for/, /^Discount for/, /^SAC or HSN for/]) expect(within(line).queryByLabelText(gone)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Select all items')).not.toBeInTheDocument();

    fireEvent.click(within(line).getByRole('button', { name: /^One more Idly/ }));
    expect(within(line).getByLabelText(/^Quantity for Idly/)).toHaveValue(2);
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('18.78');
    expect(screen.getByTestId('pos-cart-bar')).toHaveTextContent('2 items');
    fireEvent.change(within(line).getByLabelText(/^Price for Idly/), { target: { value: '10' } });
    expect(within(totals()).getByText('Total').nextSibling).toHaveTextContent('20.00');

    fireEvent.click(within(line).getByRole('button', { name: /^One less Idly/ }));
    fireEvent.click(within(line).getByRole('button', { name: /^One less Idly/ }));
    expect(screen.queryByTestId('pos-service-line')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pos-cart-bar')).not.toBeInTheDocument();
  });

  it('sells a typed item with no GST', async () => {
    await renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Other item' }));
    fireEvent.change(screen.getByLabelText('Service description'), { target: { value: 'Parcel cover' } });
    fireEvent.change(screen.getByLabelText('Price for Parcel cover'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].lines).toEqual([expect.objectContaining({ quantity: 1, service: expect.objectContaining({ description: 'Parcel cover', unitPrice: 2, gstRate: 0 }) })]);
  });

  it('adds a new item to the menu and keeps it', async () => {
    const { unmount } = await renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByLabelText('New item name'), { target: { value: 'Vadai' } });
    fireEvent.change(screen.getByLabelText('New item price'), { target: { value: '8.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: /^Vadai/ })).toBeInTheDocument();
    unmount();
    // Another computer: nothing of the menu is kept in this browser.
    localStorage.clear();
    await renderMenu();
    expect(screen.getByRole('button', { name: /^Vadai/ })).toHaveTextContent('₹8.50');
  });

  it('changes a price only in the branch it was edited in', async () => {
    const { workIn } = await renderMenu();
    editMenu();
    typePrice('Price of Tea', '12');
    await waitFor(() => expect(priceOnServer('s-1')).toBe(12));

    // The other branch opens on its own price, also when the menu was still being edited.
    await workIn('s-2');
    expect(tea()).toHaveTextContent('₹7.07');
    editMenu();
    expect(screen.getByLabelText('Price of Tea')).toHaveValue(7.07);
    typePrice('Price of Tea', '9');
    await waitFor(() => expect(priceOnServer('s-2')).toBe(9));

    await workIn('s-1');
    expect(tea()).toHaveTextContent('₹12.00');
    expect(priceOnServer('s-1')).toBe(12);
  });

  it('shares this computer’s menu only when asked to', async () => {
    localStorage.setItem('pos-canteen-menu:u-1', JSON.stringify(menuWith('tea', 10)));
    await renderMenu();
    expect(tea()).toHaveTextContent('₹10.00');
    expect(menuServer.saves).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Share this menu' }));
    await waitFor(() => expect(screen.queryByTestId('pos-menu-share')).not.toBeInTheDocument());
    expect(priceOnServer('s-1')).toBe(10);
  });

  it('takes the menu another computer shared first, instead of replacing it', async () => {
    await renderMenu();
    menuServer.menus.set('s-1', { items: menuWith('tea', 15), version: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Share this menu' }));
    await waitFor(() => expect(tea()).toHaveTextContent('₹15.00'));
    expect(menuServer.menus.get('s-1')?.version).toBe(1);
    expect(toastInfo).toHaveBeenCalledTimes(1);
  });

  it('shows a price changed on another computer, and keeps it when a change is made here', async () => {
    menuServer.menus.set('s-1', { items: [...DEFAULT_MENU], version: 1 });
    const { refresh } = await renderMenu();
    expect(screen.queryByTestId('pos-menu-share')).not.toBeInTheDocument();
    menuServer.menus.set('s-1', { items: menuWith('tea', 8), version: 2 });
    await refresh();
    await waitFor(() => expect(tea()).toHaveTextContent('₹8.00'));

    // Changed again elsewhere while the prices are open here: both changes stay.
    editMenu();
    await act(async () => {});
    menuServer.menus.set('s-1', { items: menuWith('tea', 9), version: 3 });
    typePrice('Price of Coffee', '20');
    await waitFor(() => expect(priceOnServer('s-1', 'coffee')).toBe(20));
    expect(priceOnServer('s-1')).toBe(9);
    doneEditing();
    await waitFor(() => expect(tea()).toHaveTextContent('₹9.00'));
  });

  it('saves nothing when a price box is left as it was, and saves quick changes one after another', async () => {
    await renderMenu();
    editMenu();
    fireEvent.focus(screen.getByLabelText('Price of Tea'));
    fireEvent.blur(screen.getByLabelText('Price of Tea'));
    typePrice('Price of Tea', '');
    expect(screen.getByLabelText('Price of Tea')).toHaveValue(7.07);
    await act(async () => {});
    expect(menuServer.saves).toBe(0);

    typePrice('Price of Tea', '12');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Coffee from the menu' }));
    await waitFor(() => expect(menuServer.menus.get('s-1')?.version).toBe(2));
    expect(priceOnServer('s-1')).toBe(12);
    expect(priceOnServer('s-1', 'coffee')).toBeUndefined();
  });

  it('puts the saved price back when a change could not be saved', async () => {
    await renderMenu();
    editMenu();
    menuServer.refuse = true;
    typePrice('Price of Tea', '12');
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText('Price of Tea')).toHaveValue(7.07));
  });

  it('shows no prices when the menu cannot be loaded, until it can', async () => {
    menuServer.down = true;
    openTill();
    expect(await screen.findByText('The menu could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Tea/ })).not.toBeInTheDocument();
    menuServer.down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /^Tea/ })).toBeInTheDocument();
  });

  it('takes menu items out of the cart when the branch changes, and keeps typed items', async () => {
    const { workIn } = await renderMenu();
    fireEvent.click(tea());
    fireEvent.click(screen.getByRole('button', { name: 'Other item' }));
    fireEvent.change(screen.getByLabelText('Service description'), { target: { value: 'Parcel cover' } });
    expect(screen.getAllByTestId('pos-service-line')).toHaveLength(2);
    expect(toastInfo).not.toHaveBeenCalled();

    await workIn('s-2');
    expect(screen.getAllByTestId('pos-service-line')).toHaveLength(1);
    expect(screen.getByLabelText('Service description')).toHaveValue('Parcel cover');
    expect(toastInfo).toHaveBeenCalledTimes(1);
  });
});
