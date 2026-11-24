import { describe, expect, it } from 'vitest';
import { placeVariantLines } from './variant-lines';
import type { VariantRow } from '@/hooks/use-variants';

type Line = { id: string; qty: number; unit?: string };
const v = (id: string): VariantRow => ({ id, productCode: id, description: id, isActive: true, sellingPrice: 1, variantValues: [] });
const how = {
  existing: (line: Line, id: string) => line.id === id && !line.unit,
  add: (line: Line, qty: number) => ({ ...line, qty: line.qty + qty }),
  make: (variant: VariantRow, qty: number) => ({ id: variant.id, qty }),
  empty: () => ({ id: '', qty: 1 }),
};

describe('placeVariantLines (B3.2c)', () => {
  it("replaces the picked line with new variant lines, adding to ones already there in the stock unit", () => {
    const lines: Line[] = [{ id: 's', qty: 1 }, { id: 'm', qty: 1, unit: 'BOX' }, { id: 'tee', qty: 1 }, { id: 'cap', qty: 1 }];
    expect(placeVariantLines(lines, 2, [{ variant: v('s'), quantity: 2 }, { variant: v('m'), quantity: 3 }, { variant: v('l'), quantity: 1 }], how)).toEqual([
      { id: 's', qty: 3 },
      { id: 'm', qty: 1, unit: 'BOX' },
      { id: 'm', qty: 3 },
      { id: 'l', qty: 1 },
      { id: 'cap', qty: 1 },
    ]);
  });

  it('appends when the line is gone, and never leaves no line', () => {
    expect(placeVariantLines([{ id: 'cap', qty: 1 }], -1, [{ variant: v('s'), quantity: 1 }], how)).toEqual([{ id: 'cap', qty: 1 }, { id: 's', qty: 1 }]);
    expect(placeVariantLines([{ id: 's', qty: 1 }, { id: '', qty: 1 }], 1, [{ variant: v('s'), quantity: 1 }], how)).toEqual([{ id: 's', qty: 2 }]);
    expect(placeVariantLines([{ id: '', qty: 1 }], 0, [], how)).toEqual([{ id: '', qty: 1 }]);
  });
});
