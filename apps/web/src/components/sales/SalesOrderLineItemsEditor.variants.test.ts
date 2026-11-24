import { describe, expect, it } from 'vitest';
import { emptySalesLine, withVariantLines } from './SalesOrderLineItemsEditor';
import type { Product } from '@/hooks/use-products';
import type { VariantRow } from '@/hooks/use-variants';

const product = (id: string, extra: Partial<Product> = {}) => ({ id, productCode: id.toUpperCase(), description: id, uom: 'PCS', sellingPrice: 100, gstRate: 12, effectiveGstRate: 12, ...extra }) as Product;
const variant = (id: string, price: string): VariantRow => ({ id, productCode: id.toUpperCase(), description: id, isActive: true, sellingPrice: price, variantValues: [] });

describe('withVariantLines (B3.2b)', () => {
  const template = product('tee', { isTemplate: true });

  it("puts the variants picked in the template line's place, at their own prices with the GST", () => {
    const items = [{ ...emptySalesLine(), productId: 'mug', quantity: '2' }, emptySalesLine(), { ...emptySalesLine(), productId: 'cap' }];
    const next = withVariantLines(items, 1, template, [{ variant: variant('tee-s', '199'), quantity: 3 }, { variant: variant('tee-m', '209'), quantity: 1 }], [template], 'INTRA_STATE');
    expect(next.map((l) => [l.productId, l.quantity, l.unitPrice])).toEqual([
      ['mug', '2', '0'],
      ['tee-s', '3', '199'],
      ['tee-m', '1', '209'],
      ['cap', '1', '0'],
    ]);
    // The variant's GST comes from its template when it isn't in the catalog (the generator copies it).
    expect(next[1]).toMatchObject({ uom: 'PCS', uomFactor: 1, cgstPercent: '6', sgstPercent: '6' });
  });

  it('adds to a variant already on the order in its stock unit, and keeps a line', () => {
    const items = [{ ...emptySalesLine(), productId: 'tee-s', quantity: '2' }, { ...emptySalesLine(), productId: 'tee-m', quantity: '1', uom: 'BOX', uomFactor: 12 }, emptySalesLine()];
    const next = withVariantLines(items, 2, template, [{ variant: variant('tee-s', '199'), quantity: 3 }, { variant: variant('tee-m', '209'), quantity: 1 }], [template, product('tee-m', { gstRate: 5, effectiveGstRate: 5 })], 'INTER_STATE');
    expect(next.map((l) => [l.productId, l.quantity, l.uomFactor ?? 1])).toEqual([
      ['tee-s', '5', 1],
      ['tee-m', '1', 12],
      // The boxes line stays; the pieces come as a new line, with the variant's own catalog GST.
      ['tee-m', '1', 1],
    ]);
    expect(next[2].igstPercent).toBe('5');
    expect(withVariantLines([emptySalesLine()], 0, template, [{ variant: variant('tee-s', '1'), quantity: 1 }], [], 'INTRA_STATE')).toHaveLength(1);
    expect(withVariantLines([{ ...emptySalesLine(), productId: 'tee-s' }, emptySalesLine()], 1, template, [{ variant: variant('tee-s', '1'), quantity: 1 }], [], 'INTRA_STATE')).toEqual([{ ...emptySalesLine(), productId: 'tee-s', quantity: '2' }]);
  });
});
