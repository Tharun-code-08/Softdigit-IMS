import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { VariantGridDialog } from './VariantGridDialog';
import type { VariantRow } from '@/hooks/use-variants';

const state: { variants: VariantRow[]; asked: unknown[] } = { variants: [], asked: [] };
vi.mock('@/hooks/use-variants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-variants')>()),
  useProductVariants: (id: string, shopId?: string) => {
    state.asked.push([id, shopId]);
    return { data: { productId: id, isTemplate: true, template: null, values: [], variants: state.variants }, isLoading: false };
  },
}));

const sizes: Record<string, number> = { S: 0, M: 1, L: 2 };
const v = (id: string, values: Record<string, string>, stock = 0, isActive = true): VariantRow => ({
  id,
  productCode: `TEE-${Object.values(values).join('-')}`,
  description: `Tee (${Object.values(values).join(', ')})`,
  isActive,
  sellingPrice: '100',
  stock,
  variantValues: Object.entries(values).map(([name, value]) => ({
    attribute: { id: name.toLowerCase(), name },
    value: { id: `${name}:${value}`, value, code: value.toUpperCase(), sortOrder: name === 'Size' ? sizes[value] : 0 },
  })),
});
const template = { id: 'tee', productCode: 'TEE', description: 'Tee' };

describe('VariantGridDialog (B3.2b)', () => {
  beforeEach(() => {
    state.asked = [];
  });

  it('lays two attributes out as a grid, sizes in their order, and adds the quantities entered', () => {
    state.variants = [
      v('l-red', { Colour: 'Red', Size: 'L' }),
      v('s-red', { Colour: 'Red', Size: 'S' }, 4),
      v('m-red', { Colour: 'Red', Size: 'M' }, 2),
      v('s-blue', { Colour: 'Blue', Size: 'S' }, 0, false),
    ];
    const onAdd = vi.fn();
    const onClose = vi.fn();
    render(<VariantGridDialog template={template} shopId="shop-1" onClose={onClose} onAdd={onAdd} />);
    expect(state.asked[0]).toEqual(['tee', 'shop-1']);
    const grid = screen.getByTestId('variant-grid');
    // Colour down (Blue, Red), Size across in sort order (S, M, L).
    expect([...grid.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Colour \\ Size', 'S', 'M', 'L']);
    expect([...grid.querySelectorAll('tbody th')].map((th) => th.textContent)).toEqual(['Blue', 'Red']);
    // Blue M and L were never made; Blue S is inactive.
    expect(within(grid).getAllByText('—')).toHaveLength(2);
    expect(screen.getByLabelText('Quantity of Colour Blue, Size S')).toBeDisabled();
    expect(within(grid).getByText('4 in stock')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Quantity of Colour Red, Size S'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Quantity of Colour Red, Size L'), { target: { value: '1' } });
    expect(screen.getByRole('status')).toHaveTextContent('4 in 2 variants');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledWith([
      { variant: expect.objectContaining({ id: 'l-red' }), quantity: 1 },
      { variant: expect.objectContaining({ id: 's-red' }), quantity: 3 },
    ]);
    expect(onClose).toHaveBeenCalled();
  });

  it('puts one attribute in a single row, and three or more in a list', () => {
    state.variants = [v('m', { Size: 'M' }), v('s', { Size: 'S' })];
    const { unmount } = render(<VariantGridDialog template={template} onClose={vi.fn()} onAdd={vi.fn()} />);
    expect([...screen.getByTestId('variant-grid').querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['S', 'M']);
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    unmount();

    state.variants = [v('x', { Colour: 'Red', Fit: 'Slim', Size: 'S' })];
    render(<VariantGridDialog template={template} onClose={vi.fn()} onAdd={vi.fn()} />);
    expect(screen.getByTestId('variant-grid').tagName).toBe('UL');
    expect(screen.getByLabelText('Quantity of Colour Red, Fit Slim, Size S')).toBeInTheDocument();
  });

  it('renders nothing (and loads nothing) while closed', () => {
    const { container } = render(<VariantGridDialog template={null} onClose={vi.fn()} onAdd={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    expect(state.asked).toEqual([]);
  });
});
