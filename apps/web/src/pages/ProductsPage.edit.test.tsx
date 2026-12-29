import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/authStore';
import { normalizeProduct, type Product } from '@/hooks/use-products';
import { ProductsPage } from './ProductsPage';

const updateMutateAsync = vi.fn();
const createMutateAsync = vi.fn();
const postComment = vi.hoisted(() => vi.fn());
const modulesOn = { serials: false };
let listedProducts: Product[] = [];
let linkedProduct: Product | undefined;

// Query hooks return the same data object between renders, as react-query does;
// a fresh array per render would re-run effects keyed on it forever.
const SHOPS = [{ id: 'shop-1', shopName: 'Main Plant', shopNumber: 'P1' }];
const LOCATIONS = [{ id: 'loc-1', shopId: 'shop-1', code: 'SL-01', name: 'Rack A', isActive: true }];
const CATEGORIES = [{ code: 'PUM', name: 'Pump', skuPrefix: 'PUM', defaultHsnCode: '' }];
const NO_HSN_RESULTS: unknown[] = [];
const NO_CUSTOM_FIELDS: unknown[] = [];
const GST_RULES = {
  effectiveFrom: '2025-09-22',
  slabs: [0, 5, 18, 40],
  disclaimer: 'Check the HSN code for your item.',
  itemRules: [{ id: 'item.aerated-drinks', rate: 40, label: 'Aerated, sweetened and energy drinks', keywords: ['cola'] }],
  categoryRules: [{ id: 'category.electronics', rate: 18, label: 'Electronics', keywords: ['electronics'] }],
  defaultRule: { id: 'default.standard', rate: 18, label: 'Standard rate', keywords: [] },
};

// Radix primitives (Select, Switch) measure themselves; jsdom has no ResizeObserver.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId }: { kind: string; recordId: string }) => <div data-testid="comments-panel">{kind}:{recordId}</div>,
}));
vi.mock('@/components/products/ProductUnitsPanel', () => ({ ProductUnitsPanel: () => null }));
vi.mock('@/components/products/ProductVariantsPanel', () => ({ ProductVariantsPanel: () => null }));
vi.mock('@/lib/comment-outbox', async (original) => ({ ...(await original<typeof import('@/lib/comment-outbox')>()), postComment }));
vi.mock('@/hooks/use-business-template', () => ({ useIsGuestHouse: () => false }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-products', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/use-products')>();
  const idle = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    ...actual,
    useProducts: () => ({
      data: { items: listedProducts, data: listedProducts, meta: { total: listedProducts.length, page: 1, limit: 25, totalPages: 1 } },
      isLoading: false,
      isError: false,
    }),
    useProduct: () => ({ data: linkedProduct, isError: false }),
    useProductDeletionImpact: () => ({ data: undefined, isLoading: false }),
    useCreateProduct: () => ({ mutateAsync: createMutateAsync, isPending: false }),
    useUpdateProduct: () => ({ mutateAsync: updateMutateAsync, isPending: false }),
    useDeleteProduct: idle,
    useBulkProductImport: idle,
  };
});
vi.mock('@/hooks/use-shops', () => ({
  useShops: () => ({ data: SHOPS }),
}));
vi.mock('@/hooks/use-storage-locations', () => ({
  useStorageLocations: () => ({ data: LOCATIONS, isLoading: false }),
}));
vi.mock('@/hooks/use-product-categories', () => ({
  useProductCategories: () => ({ categories: CATEGORIES, addCategory: vi.fn() }),
  buildProductCategoryEntry: vi.fn(),
}));
vi.mock('@/hooks/use-gst-category-rules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-gst-category-rules')>()),
  useGstCategoryRules: () => ({ data: GST_RULES }),
}));
vi.mock('@/hooks/use-gst-hsn-search', () => ({
  useGstHsnSearch: () => ({ data: NO_HSN_RESULTS, isFetching: false, isError: false }),
}));
vi.mock('@/hooks/use-custom-fields', () => {
  const form = {
    fields: [],
    values: {},
    errors: {},
    setValue: vi.fn(),
    reset: vi.fn(),
    validate: () => true,
    payload: () => ({}),
    showApiErrors: () => false,
  };
  return {
    useCustomFields: () => NO_CUSTOM_FIELDS,
    useCustomFieldForm: () => form,
    withCustomFieldColumns: (columns: unknown) => columns,
  };
});
vi.mock('@/components/shared/custom-field-filters', () => ({
  CustomFieldFilters: () => null,
  customFieldFilterParam: () => undefined,
}));
vi.mock('@/components/shared/custom-fields-section', () => ({
  CustomFieldsSection: () => null,
  CustomFieldValuesList: () => null,
}));
vi.mock('@/components/shared/column-picker', () => ({ ColumnPicker: () => null }));
vi.mock('@/hooks/use-table-columns', () => ({
  useTableColumns: (_key: string, columns: unknown[]) => ({ visible: columns, all: columns }),
}));
vi.mock('@/hooks/use-module-config', () => ({
  useModuleFields: () => ({ isHidden: () => false, isRequired: () => false, missing: () => [] }),
  useCustomModuleLabel: () => () => null,
  useModuleUsable: () => (key: string) => (key === 'serials' ? modulesOn.serials : true),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/products/ProductImageUpload', () => ({ ProductImageUpload: () => null }));

/** Saved before batch/expiry were captured, with a legacy upper-case unit. */
function legacyProduct(): Product {
  return normalizeProduct({
    id: 'prod-1',
    productCode: 'PUM001',
    description: 'Widget',
    uom: 'PCS',
    category: 'Pump',
    hsnCode: '8431',
    materialGroup: null,
    drawingReference: null,
    brand: 'Bosch',
    taxPreference: 'TAXABLE',
    gstRate: 18,
    purchasePrice: 10,
    sellingPrice: 12,
    isActive: true,
    plants: [
      {
        id: 'plant-1',
        shopId: 'shop-1',
        storageLocationId: 'loc-1',
        openingStock: 5,
        batchNumber: null,
        expiryDate: null,
        minStockLevel: 1,
        maxStockLevel: 10,
        reorderQty: 3,
        isActive: true,
      },
    ],
    specifications: [],
    stockByShop: { 'shop-1': 5 },
    totalStock: 5,
    createdAt: '2026-06-13T00:00:00.000Z',
    updatedAt: '2026-06-13T00:00:00.000Z',
  });
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/products']}>
        <ProductsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openEditSheet() {
  renderPage();
  fireEvent.click(screen.getByRole('button', { name: 'Edit product' }));
  return screen.findByRole('dialog');
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ProductsPage edit product', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listedProducts = [legacyProduct()];
    useAuthStore.setState({
      user: { id: 'u1', name: 'Owner', email: 'o@example.com', role: 'OWNER', shopId: null, companyId: 'c1' } as never,
    });
  });

  it('loads the stored values, including a legacy plant without batch/expiry', async () => {
    const sheet = await openEditSheet();

    expect(within(sheet).getByLabelText('Product Name *')).toHaveValue('Widget');
    expect(within(sheet).getByLabelText('HSN Code')).toHaveValue('8431');
    // A 4-digit code is fine for the product, but the e-invoice portal needs 6 or 8 digits.
    expect(within(sheet).getByTestId('hsn-short-hint')).toHaveTextContent('E-invoices need the 6- or 8-digit code.');
    fireEvent.change(within(sheet).getByLabelText('HSN Code'), { target: { value: '84314900' } });
    await waitFor(() => expect(within(sheet).queryByTestId('hsn-short-hint')).toBeNull());
    expect(within(sheet).getByLabelText('Brand')).toHaveValue('Bosch');
    expect(within(sheet).getByLabelText('Selling Price *')).toHaveValue(12);
    expect(within(sheet).getByLabelText('Cost Price *')).toHaveValue(10);
    // Legacy "PCS" is shown as the matching option instead of an empty select.
    expect(within(sheet).getByRole('combobox', { name: 'Unit of Measure' })).toHaveTextContent('Piece (pcs)');
    // The saved plant keeps its plant and posted opening stock.
    expect(within(sheet).getByRole('combobox', { name: 'Plant 1' })).toBeDisabled();
    expect(within(sheet).getByLabelText('Opening Stock')).toHaveValue(5);
    expect(within(sheet).getByLabelText('Opening Stock')).toBeDisabled();
    expect(within(sheet).getByLabelText('Batch No.')).toHaveValue('');
    expect(within(sheet).getByLabelText('Expiry Date')).toHaveValue('');
    expect(within(sheet).getByLabelText('Min Stock')).toHaveValue(1);
    expect(within(sheet).getByLabelText('Max Stock')).toHaveValue(10);
    expect(within(sheet).getByLabelText('Reorder Qty')).toHaveValue(3);
  });

  it('marks a product serialised with a warranty when the serials module is on (B3.7a)', async () => {
    modulesOn.serials = true;
    try {
      updateMutateAsync.mockResolvedValue({});
      const sheet = await openEditSheet();
      expect(within(sheet).getByTestId('product-serial-fields')).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole('switch', { name: 'Serialised' }));
      fireEvent.change(within(sheet).getByLabelText('Warranty (months)'), { target: { value: '12' } });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Update Product' }));
      await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
      expect(updateMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'prod-1', isSerialised: true, warrantyMonths: 12 }));
    } finally {
      modulesOn.serials = false;
    }
  });

  it('shows no serial fields, and sends none, with the serials module off', async () => {
    updateMutateAsync.mockResolvedValue({});
    const sheet = await openEditSheet();
    expect(within(sheet).queryByTestId('product-serial-fields')).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Update Product' }));
    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync.mock.calls[0][0]).not.toHaveProperty('isSerialised');
  });

  it('saves an unchanged legacy product once, with its values and plant id, then reports success', async () => {
    const save = deferred<Product>();
    updateMutateAsync.mockReturnValue(save.promise);
    const sheet = await openEditSheet();
    const submit = within(sheet).getByRole('button', { name: 'Update Product' });

    fireEvent.click(submit);
    fireEvent.click(submit);

    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
    expect(updateMutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'prod-1',
        productCode: 'PUM001',
        description: 'Widget',
        uom: 'pcs',
        category: 'Pump',
        hsnCode: '8431',
        brand: 'Bosch',
        purchasePrice: 10,
        sellingPrice: 12,
        gstRate: 18,
        isActive: true,
        plants: [
          expect.objectContaining({
            id: 'plant-1',
            shopId: 'shop-1',
            storageLocationId: 'loc-1',
            openingStock: 5,
            batchNumber: undefined,
            expiryDate: undefined,
            minStockLevel: 1,
            maxStockLevel: 10,
            reorderQty: 3,
          }),
        ],
      }),
    );
    // No success message before the API answers, and the button is locked meanwhile.
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(submit).toBeDisabled());
    fireEvent.click(submit);
    expect(updateMutateAsync).toHaveBeenCalledTimes(1);

    save.resolve(legacyProduct());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Product updated successfully'));
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Update Product' })).not.toBeInTheDocument());
  });

  it('shows the API error, no success message, and keeps the form open for a retry', async () => {
    updateMutateAsync.mockRejectedValue({
      response: { status: 400, data: { error: { message: 'Plant assignment does not match this product and plant.' } } },
    });
    const sheet = await openEditSheet();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Update Product' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Plant assignment does not match this product and plant.'),
    );
    expect(toast.success).not.toHaveBeenCalled();
    const retry = within(sheet).getByRole('button', { name: 'Update Product' });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(2));
  });

  it('keeps the saved GST % until the name changes, then follows the category suggestion', async () => {
    const sheet = await openEditSheet();
    const gst = within(sheet).getByLabelText('Default GST %');
    expect(gst).toHaveValue(18);
    expect(within(sheet).getByTestId('gst-suggestion-hint')).toHaveTextContent('18% — Standard rate');

    fireEvent.change(within(sheet).getByLabelText('Product Name *'), { target: { value: 'Cola 500ml' } });

    await waitFor(() => expect(gst).toHaveValue(40));
    expect(within(sheet).getByTestId('gst-suggestion-hint')).toHaveTextContent(
      '40% — Aerated, sweetened and energy drinks (suggested from the item name)',
    );
  });

  it('leaves a GST % typed by hand alone and offers the suggestion instead', async () => {
    const sheet = await openEditSheet();
    const gst = within(sheet).getByLabelText('Default GST %');
    fireEvent.change(gst, { target: { value: '5' } });
    fireEvent.change(within(sheet).getByLabelText('Product Name *'), { target: { value: 'Cola 500ml' } });

    const useSuggestion = await within(sheet).findByRole('button', { name: 'Use 40%' });
    expect(gst).toHaveValue(5);
    fireEvent.click(useSuggestion);
    await waitFor(() => expect(gst).toHaveValue(40));
  });

  it('offers "GST by category" to users who can edit products', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'GST by category' })).toBeInTheDocument();
  });

  it('hides "GST by category" from users who cannot edit products', () => {
    useAuthStore.setState({
      user: { id: 'u2', name: 'Viewer', email: 'v@example.com', role: 'VIEWER', permissions: ['product:read'], shopId: 'shop-1', companyId: 'c1' } as never,
    });
    renderPage();
    expect(screen.queryByRole('button', { name: 'GST by category' })).toBeNull();
  });

  it('blocks the save with a visible message when a product with required expiry dates gets a new plant with stock but no batch/expiry', async () => {
    listedProducts = [
      normalizeProduct({
        ...legacyProduct(),
        expiryTracking: 'MANDATORY',
        // A plant row without an id behaves as one added in this form.
        plants: [{ ...legacyProduct().plants[0], id: undefined }],
      }),
    ];
    const sheet = await openEditSheet();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Update Product' }));

    expect(await within(sheet).findByText('Batch is required: this product’s expiry dates are required')).toBeInTheDocument();
    expect(within(sheet).getByText('Expiry is required: this product’s expiry dates are required')).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Some fields need attention'));
    expect(updateMutateAsync).not.toHaveBeenCalled();
  });
});

describe('a product that is open', () => {
  it('shows its comments', async () => {
    useAuthStore.setState({ user: { id: 'u1', role: 'OWNER', permissions: [], companyId: 'c1' } as never });
    linkedProduct = normalizeProduct({ id: 'p9', productCode: 'PUM-1', description: 'Widget', category: 'PUM', uom: 'PCS', isActive: true, plants: [] } as never);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/products?record=p9']}>
          <ProductsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('comments-panel')).toHaveTextContent('products:p9');
    linkedProduct = undefined;
  });
});

describe('a new product', () => {
  it('sends the comment with it once it is made', async () => {
    useAuthStore.setState({ user: { id: 'u1', role: 'OWNER', permissions: [], companyId: 'c1', shopId: 'shop-1' } as never });
    createMutateAsync.mockResolvedValue(legacyProduct());
    postComment.mockResolvedValue({ sent: true, failed: 0 });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/products/new']}>
          <ProductsPage createOnly />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('Product Name *'), { target: { value: 'Gasket' } });
    fireEvent.change(screen.getByLabelText('Selling Price *'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Cost Price *'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Sample in rack A' } });
    // The styled dropdowns open from the keyboard in jsdom.
    const choose = (label: string, option: string) => {
      fireEvent.keyDown(screen.getByLabelText(label), { key: 'Enter' });
      fireEvent.click(screen.getByRole('option', { name: option }));
    };
    choose('Category *', 'Pump');
    choose('Plant *', 'Main Plant (P1)');
    fireEvent.submit(screen.getByLabelText('Product Name *').closest('form')!);
    await waitFor(() => expect(postComment).toHaveBeenCalledWith('products', legacyProduct().id, expect.objectContaining({ body: 'Sample in rack A' }), expect.any(Function)));
  });
});

describe('a row of the product list', () => {
  beforeEach(() => {
    listedProducts = [legacyProduct()];
    useAuthStore.setState({ user: { id: 'u1', role: 'OWNER', permissions: [], companyId: 'c1', shopId: null } as never });
  });

  const row = () => within(screen.getByRole('row', { name: /PUM001/ }));

  it.each([
    ['a plain cell of the row', () => row().getByText('Widget')],
    ['View product', () => row().getByRole('button', { name: 'View product' })],
  ])('opens the product from %s', async (_, find) => {
    renderPage();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(find());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Widget' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('comments-panel')).toHaveTextContent('products:prod-1');
  });

  it('leaves Edit product to its own job', async () => {
    renderPage();
    fireEvent.click(row().getByRole('button', { name: 'Edit product' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('button', { name: 'Update Product' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Widget', hidden: true })).toBeNull();
  });
});
