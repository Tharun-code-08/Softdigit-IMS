import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductTaxList, ProductTaxQuery, ProductTaxRow } from '@/hooks/compliance/use-product-tax';
import { ProductTaxPage } from './ProductTaxPage';

// Compliance "Product tax": HSN code, own GST rate and taxable status in one list (they can also be set on the product form).

const updateMutate = vi.fn();
const asked: ProductTaxQuery[] = [];
const state: { data?: ProductTaxList; granted: string[] } = { granted: ['compliance:write', 'product:write'] };

vi.mock('@/hooks/compliance/use-product-tax', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-product-tax')>()),
  useProductTax: (query: ProductTaxQuery) => {
    asked.push(query);
    return { data: state.data, isLoading: false, error: null };
  },
  useUpdateProductTax: () => ({ mutate: updateMutate, isPending: false }),
}));
vi.mock('@/components/products/GstCategoryDialog', () => ({ GstCategoryDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog">GST by category dialog</div> : null) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => state.granted.includes(permission) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const product = (over: Partial<ProductTaxRow> = {}): ProductTaxRow => ({
  id: 'p1', productCode: 'SKU-1', description: 'Gold ring', category: 'Jewellery', hsnCode: null, gstRate: 18, taxPreference: 'TAXABLE',
  isActive: true, effectiveGstRate: '18', gstRateSource: 'PRODUCT', ...over,
});

const list = (items: ProductTaxRow[], over: Partial<ProductTaxList> = {}): ProductTaxList => ({
  items, meta: { page: 1, limit: 25, total: items.length, totalPages: 1 }, summary: { missingHsn: 1 }, ...over,
});

const open = () => render(<MemoryRouter><ProductTaxPage /></MemoryRouter>);

describe('Product tax', () => {
  beforeEach(() => {
    updateMutate.mockReset();
    asked.length = 0;
    state.granted = ['compliance:write', 'product:write'];
    state.data = list([product(), product({ id: 'p2', productCode: 'SKU-2', hsnCode: '7113', gstRate: 5, effectiveGstRate: '3', gstRateSource: 'HSN' })]);
  });

  it('lists each product with its HSN code, own rate and what documents charge', () => {
    open();
    const table = within(screen.getByTestId('product-tax'));
    expect(table.getByLabelText('HSN code for SKU-1')).toHaveValue('');
    expect(table.getByLabelText('HSN code for SKU-2')).toHaveValue('7113');
    expect(table.getByLabelText('GST rate for SKU-2')).toHaveAttribute('data-value', '5');
    expect(table.getByText('HSN rate in GST setup')).toBeInTheDocument();
    expect(screen.getByTestId('missing-hsn-count')).toHaveTextContent('1');
  });

  it('saves only what changed, with the HSN code as typed', () => {
    open();
    const save = screen.getByRole('button', { name: 'Save SKU-1' });
    expect(save).toBeDisabled();
    changeField(screen.getByLabelText('HSN code for SKU-1'), { target: { value: '7113' } });
    changeField(screen.getByLabelText('GST rate for SKU-1'), { target: { value: '3' } });
    fireEvent.click(save);
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate.mock.calls[0][0]).toEqual({ id: 'p1', change: { hsnCode: '7113', gstRate: 3 } });
  });

  it('clears an HSN code with an empty field and refuses a malformed one', () => {
    open();
    changeField(screen.getByLabelText('HSN code for SKU-2'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save SKU-2' }));
    expect(updateMutate.mock.calls[0][0]).toEqual({ id: 'p2', change: { hsnCode: null } });

    changeField(screen.getByLabelText('HSN code for SKU-1'), { target: { value: '71' } });
    expect(screen.getByText('4, 6 or 8 digits')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save SKU-1' })).toBeDisabled();
  });

  it('asks only for products with no HSN code when that filter is pressed', async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /No HSN code/ }));
    await waitFor(() => expect(asked.at(-1)).toMatchObject({ missingHsn: true, page: 1 }));
  });

  it('is read-only without compliance:write, and hides GST by category without product:write', () => {
    state.granted = ['compliance:read'];
    open();
    expect(screen.getByLabelText('HSN code for SKU-1')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('GST rate for SKU-1')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'GST by category' })).toBeNull();
  });

  it('opens GST by category for a user who may change products', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'GST by category' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('GST by category dialog');
  });

  it('says so when every product has an HSN code', () => {
    state.data = list([], { summary: { missingHsn: 0 } });
    open();
    fireEvent.click(screen.getByRole('button', { name: /No HSN code/ }));
    expect(screen.getByText('Every product has an HSN code.')).toBeInTheDocument();
  });
});
