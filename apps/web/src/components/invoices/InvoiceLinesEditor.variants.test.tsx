import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { emptyInvoiceLine, toInvoiceItems, type InvoiceLineDraft } from '@/lib/invoice-lines';
import type { Product } from '@/hooks/use-products';
import { InvoiceLinesEditor } from './InvoiceLinesEditor';
import { pickProduct, productOptions } from '@/test/product-picker';

vi.mock('@/hooks/use-units', () => ({ useProductUnits: () => ({ data: undefined }) }));
const variant = (id: string, size: string, price: string) => ({
  id,
  productCode: `TEE-${size}`,
  description: `Tee (${size})`,
  isActive: true,
  sellingPrice: price,
  stock: 3,
  variantValues: [{ attribute: { id: 'size', name: 'Size' }, value: { id: size, value: size, code: size, sortOrder: size === 'S' ? 0 : 1 } }],
});
vi.mock('@/hooks/use-variants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-variants')>()),
  useProductVariants: () => ({ data: { productId: 'tee', isTemplate: true, template: null, values: [], variants: [variant('tee-s', 'S', '199'), variant('tee-m', 'M', '209')] } }),
}));

const products = [
  { id: 'mug', productCode: 'MUG', description: 'Mug', uom: 'pcs', sellingPrice: 50, gstRate: 12 },
  { id: 'tee', productCode: 'TEE', description: 'Tee', uom: 'pcs', sellingPrice: 199, gstRate: 5, isTemplate: true },
] as unknown as Product[];

function Harness() {
  const [lines, setLines] = useState<InvoiceLineDraft[]>([{ ...emptyInvoiceLine(), productId: 'mug', description: 'Mug', unitPrice: '50' }, emptyInvoiceLine()]);
  return (
    <>
      <InvoiceLinesEditor lines={lines} onChange={setLines} products={products} units />
      <output data-testid="payload">{JSON.stringify(toInvoiceItems(lines))}</output>
    </>
  );
}

describe('InvoiceLinesEditor variants (B3.2c)', () => {
  it("opens a template's grid and puts the variants picked in its line's place", () => {
    render(<Harness />);
    expect(productOptions(screen.getByLabelText('Line 2 product'))).toContainEqual(expect.stringContaining('TEE — Tee · pick variants'));
    pickProduct(screen.getByLabelText('Line 2 product'), 'TEE');
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Quantity of Size S'), { target: { value: '2' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity of Size M'), { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('payload').textContent!)).toMatchObject([
      { productId: 'mug', quantity: 1 },
      { productId: 'tee-s', quantity: 2, unitPrice: 199, description: 'Tee (S)' },
      { productId: 'tee-m', quantity: 1, unitPrice: 209 },
    ]);
  });

  it('leaves the line as it was when the grid is closed', () => {
    render(<Harness />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'TEE');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Line 1 product')).toHaveValue('MUG — Mug');
  });
});
