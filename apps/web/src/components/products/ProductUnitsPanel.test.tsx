import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ProductUnitsPanel } from './ProductUnitsPanel';

const save = vi.fn();
const addStandard = vi.fn();
const PCS = { id: 'pcs', code: 'PCS', name: 'Pieces', wholeNumber: true, isActive: true };
const BOX = { id: 'box', code: 'BOX', name: 'Boxes', wholeNumber: true, isActive: true };
const CTN = { id: 'ctn', code: 'CTN', name: 'Cartons', wholeNumber: true, isActive: true };
const state = {
  uoms: [PCS, BOX, CTN] as unknown[],
  units: { productId: 'p1', stockUnit: 'PCS', units: [{ uomId: 'box', factor: '12', isPurchaseDefault: true, isSalesDefault: false, uom: BOX }] },
};
vi.mock('@/hooks/use-units', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-units')>()),
  useProductUnits: () => ({ data: state.units }),
  useUoms: () => ({ data: state.uoms }),
  useSaveProductUnits: () => ({ mutate: save, isPending: false }),
  useAddStandardUoms: () => ({ mutate: addStandard, isPending: false }),
  useCreateUom: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('ProductUnitsPanel (B3.1a)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.uoms = [PCS, BOX, CTN];
  });

  it("shows a product's other units: a box of 12 pieces it is bought in", () => {
    render(<ProductUnitsPanel productId="p1" canEdit={false} />);
    const panel = screen.getByTestId('product-units');
    expect(panel).toHaveTextContent('1 BOX = 12 PCS');
    expect(panel).toHaveTextContent('Bought in');
    expect(within(panel).queryByRole('button')).toBeNull();
  });

  it('adds a carton of 48 sold in, keeping one sales default, and saves the set', () => {
    render(<ProductUnitsPanel productId="p1" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const form = screen.getByTestId('product-units-form');
    // The stock unit isn't offered as another unit.
    expect(within(form).getByLabelText('Unit 1').querySelector('option[value="pcs"]')).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Add a unit' }));
    fireEvent.change(within(form).getByLabelText('Unit 2'), { target: { value: 'ctn' } });
    // Pieces are whole: half a carton of pieces is refused before saving.
    fireEvent.change(within(form).getByLabelText('PCS in unit 2'), { target: { value: '47.5' } });
    expect(within(form).getByRole('status')).toHaveTextContent('PCS is counted in whole numbers');
    expect(within(form).getByRole('button', { name: 'Save units' })).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('PCS in unit 2'), { target: { value: '48' } });
    fireEvent.click(within(screen.getByTestId('unit-row-1')).getByLabelText('Sell in this unit'));
    fireEvent.click(within(form).getByRole('button', { name: 'Save units' }));
    expect(save).toHaveBeenCalledWith(
      {
        productId: 'p1',
        units: [
          { uomId: 'box', factor: 12, isPurchaseDefault: true, isSalesDefault: false },
          { uomId: 'ctn', factor: 48, isPurchaseDefault: false, isSalesDefault: true },
        ],
      },
      expect.anything(),
    );
  });

  it('moves the purchase default when another unit takes it', () => {
    render(<ProductUnitsPanel productId="p1" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const form = screen.getByTestId('product-units-form');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a unit' }));
    fireEvent.change(within(form).getByLabelText('Unit 2'), { target: { value: 'ctn' } });
    fireEvent.change(within(form).getByLabelText('PCS in unit 2'), { target: { value: '48' } });
    fireEvent.click(within(screen.getByTestId('unit-row-1')).getByLabelText('Buy in this unit'));
    expect(within(screen.getByTestId('unit-row-0')).getByLabelText('Buy in this unit')).not.toBeChecked();
    expect(within(screen.getByTestId('unit-row-1')).getByLabelText('Buy in this unit')).toBeChecked();
  });

  it('offers the standard units when the company has none', () => {
    state.uoms = [];
    render(<ProductUnitsPanel productId="p1" canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add the standard units' }));
    expect(addStandard).toHaveBeenCalled();
  });
});
