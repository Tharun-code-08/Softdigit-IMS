import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { GstCategoryDialog } from './GstCategoryDialog';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const RULES = {
  effectiveFrom: '2025-09-22',
  slabs: [0, 5, 18, 40],
  disclaimer: 'Suggested from the category and item name under the GST rates in force since 22 Sep 2025; check the HSN code for your item.',
  itemRules: [{ id: 'item.aerated-drinks', rate: 40, label: 'Aerated, sweetened and energy drinks', keywords: ['cola'] }],
  categoryRules: [{ id: 'category.grocery', rate: 5, label: 'Grocery', keywords: ['grocery'] }],
  defaultRule: { id: 'default.standard', rate: 18, label: 'Standard rate', keywords: [] },
};

const change = (i: number) => ({
  id: `p${i}`,
  productCode: `SKU${i}`,
  description: `Sugar ${i}kg`,
  category: 'Grocery',
  from: 18,
  to: 5,
  label: 'Sugar, tea and coffee',
});

const PREVIEW = { dryRun: true, total: 20, changed: 12, unchanged: 8, changes: Array.from({ length: 12 }, (_, i) => change(i + 1)) };

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);

function renderDialog(onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <GstCategoryDialog open onOpenChange={onOpenChange} />
    </QueryClientProvider>,
  );
  return { onOpenChange, invalidate };
}

describe('GstCategoryDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    get.mockResolvedValue({ data: { success: true, data: RULES } });
    post.mockImplementation(async (_url: string, body?: unknown) => {
      const dryRun = (body as { dryRun?: boolean })?.dryRun;
      return { data: { success: true, data: dryRun ? PREVIEW : { ...PREVIEW, dryRun: false } } };
    });
  });

  it('lists the rules with the disclaimer and previews the changes (dry run)', async () => {
    renderDialog();

    const rules = await screen.findByTestId('gst-rules-table');
    expect(within(rules).getByText('Grocery')).toBeInTheDocument();
    expect(within(rules).getByText('Aerated, sweetened and energy drinks')).toBeInTheDocument();
    expect(within(rules).getByText('40%')).toBeInTheDocument();
    expect(screen.getByText(/check the HSN code for your item/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/products/gst-category-rules');

    expect(await screen.findByRole('status')).toHaveTextContent('12 of 20 products will change.');
    expect(post).toHaveBeenCalledWith('/products/gst-rates/apply-category-rules', { dryRun: true });
    const preview = screen.getByTestId('gst-preview-table');
    // The first ten rows, code, name and from -> to.
    expect(within(preview).getAllByRole('row')).toHaveLength(11);
    expect(within(preview).getByText('SKU1')).toBeInTheDocument();
    expect(within(preview).getByText('Sugar 1kg')).toBeInTheDocument();
    expect(within(preview).getAllByText('18% → 5%')).toHaveLength(10);
    expect(screen.getByText('and 2 more')).toBeInTheDocument();
  });

  it('applies to all products, reports the count and refreshes the product lists', async () => {
    const { onOpenChange, invalidate } = renderDialog();
    await screen.findByRole('status');

    fireEvent.click(screen.getByRole('button', { name: 'Apply to all products' }));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/products/gst-rates/apply-category-rules', { dryRun: false }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('GST rate updated on 12 products'));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['products'] });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('has nothing to apply when every product already has its rate', async () => {
    post.mockResolvedValue({ data: { success: true, data: { dryRun: true, total: 3, changed: 0, unchanged: 3, changes: [] } } });
    renderDialog();
    expect(await screen.findByRole('status')).toHaveTextContent('All 3 products already have their category rate.');
    expect(screen.getByRole('button', { name: 'Apply to all products' })).toBeDisabled();
  });

  it('shows an error when applying fails', async () => {
    renderDialog();
    await screen.findByRole('status');
    post.mockRejectedValueOnce({ response: { status: 403, data: { error: { message: 'Forbidden' } } } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to all products' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});
