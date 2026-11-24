import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ProductVariantsPanel } from './ProductVariantsPanel';
import type { ProductVariants } from '@/hooks/use-variants';

const generate = vi.fn();
const size = { id: 'size', name: 'Size', values: [{ id: 's', value: 'S', code: 'S' }, { id: 'm', value: 'M', code: 'M' }, { id: 'l', value: 'L', code: 'L' }] };
const colour = { id: 'colour', name: 'Colour', values: [{ id: 'red', value: 'Red', code: 'RED' }, { id: 'blue', value: 'Blue', code: 'BLUE' }] };
const state: { variants: ProductVariants } = { variants: { productId: 'p1', isTemplate: false, template: null, values: [], variants: [] } };
vi.mock('@/hooks/use-variants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-variants')>()),
  useProductVariants: () => ({ data: state.variants }),
  useAttributes: () => ({ data: [size, colour] }),
  useGenerateVariants: () => ({ mutate: generate, isPending: false }),
  useCreateAttribute: () => ({ mutate: vi.fn(), isPending: false }),
  useAddAttributeValues: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const v = (id: string, code: string, s: string, c: string) => ({
  id,
  productCode: code,
  description: code,
  isActive: true,
  sellingPrice: 100,
  variantValues: [
    { attribute: { id: 'colour', name: 'Colour' }, value: { id: c.toLowerCase(), value: c, code: c.toUpperCase() } },
    { attribute: { id: 'size', name: 'Size' }, value: { id: s.toLowerCase(), value: s, code: s } },
  ],
});

describe('ProductVariantsPanel (B3.2a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.variants = { productId: 'p1', isTemplate: false, template: null, values: [], variants: [] };
  });

  it('makes a size × colour matrix from a plain product', () => {
    render(<ProductVariantsPanel productId="p1" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Make variants' }));
    const form = screen.getByTestId('variant-generator');
    fireEvent.click(within(form).getByLabelText('S'));
    fireEvent.click(within(form).getByLabelText('M'));
    fireEvent.click(within(form).getByLabelText('Red'));
    fireEvent.click(within(form).getByLabelText('Blue'));
    expect(within(form).getByRole('status')).toHaveTextContent('4 combinations');
    fireEvent.click(within(form).getByRole('button', { name: 'Make variants' }));
    expect(generate).toHaveBeenCalledWith(
      { productId: 'p1', attributes: [{ attributeId: 'size', valueIds: ['s', 'm'] }, { attributeId: 'colour', valueIds: ['red', 'blue'] }] },
      expect.anything(),
    );
  });

  it("lists a template's variants and starts making more from their values", () => {
    state.variants = { productId: 'p1', isTemplate: true, template: null, values: [], variants: [v('v1', 'TEE-S-RED', 'S', 'Red'), v('v2', 'TEE-M-RED', 'M', 'Red')] };
    const open = vi.fn();
    render(<ProductVariantsPanel productId="p1" canEdit onOpenProduct={open} />);
    expect(screen.getByTestId('variant-list')).toHaveTextContent('TEE-S-REDColour Red, Size S');
    fireEvent.click(screen.getByRole('button', { name: 'TEE-M-RED' }));
    expect(open).toHaveBeenCalledWith('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Make more' }));
    const form = screen.getByTestId('variant-generator');
    expect(within(form).getByLabelText('S')).toBeChecked();
    expect(within(form).getByLabelText('Red')).toBeChecked();
    // Adding L: 3 sizes × 1 colour.
    fireEvent.click(within(form).getByLabelText('L'));
    expect(within(form).getByRole('status')).toHaveTextContent('3 combinations');
  });

  it("shows a variant's template and values", () => {
    state.variants = { productId: 'v1', isTemplate: false, template: { id: 'p1', productCode: 'TEE', description: 'Tee' }, values: v('v1', 'TEE-S-RED', 'S', 'Red').variantValues, variants: [] };
    const open = vi.fn();
    render(<ProductVariantsPanel productId="v1" canEdit onOpenProduct={open} />);
    expect(screen.getByTestId('product-variants')).toHaveTextContent('Colour Red, Size S of TEE');
    fireEvent.click(screen.getByRole('button', { name: 'TEE' }));
    expect(open).toHaveBeenCalledWith('p1');
  });
});
