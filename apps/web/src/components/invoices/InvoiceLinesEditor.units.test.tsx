import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { emptyInvoiceLine, toInvoiceItems, type InvoiceLineDraft } from '@/lib/invoice-lines';
import type { Product } from '@/hooks/use-products';
import { InvoiceLinesEditor } from './InvoiceLinesEditor';
import { pickProduct } from '@/test/product-picker';

const BOX = { id: 'box', code: 'BOX', name: 'Boxes', wholeNumber: true, isActive: true };
vi.mock('@/hooks/use-units', () => ({
  useProductUnits: (id: string | null) => ({ data: id ? { productId: id, stockUnit: 'PCS', units: [{ uomId: 'box', factor: '12', isPurchaseDefault: false, isSalesDefault: false, uom: BOX }] } : undefined }),
}));

const products = [{ id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'pcs', sellingPrice: 50, gstRate: 0 }] as unknown as Product[];

function Harness({ units }: { units: boolean }) {
  const [lines, setLines] = useState<InvoiceLineDraft[]>([emptyInvoiceLine()]);
  return (
    <>
      <InvoiceLinesEditor lines={lines} onChange={setLines} products={products} units={units} />
      <output data-testid="payload">{JSON.stringify(toInvoiceItems(lines))}</output>
    </>
  );
}

describe('InvoiceLinesEditor units (B3.1c-2)', () => {
  it('sells a product line in another unit, at the rate for that unit', () => {
    render(<Harness units />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'SKU-1');
    fireEvent.change(screen.getByLabelText('Line 1 unit'), { target: { value: 'BOX' } });
    expect(screen.getByLabelText('Line 1 unit price')).toHaveValue('600');
    expect(JSON.parse(screen.getByTestId('payload').textContent!)[0]).toMatchObject({ productId: 'p1', quantity: 1, unitPrice: 600, uom: 'BOX' });
  });

  it('has no unit column on credit notes (they stay in the stock unit)', () => {
    render(<Harness units={false} />);
    pickProduct(screen.getByLabelText('Line 1 product'), 'SKU-1');
    expect(screen.queryByLabelText('Line 1 unit')).toBeNull();
  });
});
