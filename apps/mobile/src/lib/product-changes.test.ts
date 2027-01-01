import { describe, expect, it } from 'vitest';
import type { CompanyField } from './company-fields';
import { clashesOf, onNewerRecord } from './kit/form-values';
import { changeProblems, changesPrice, clashQuestion, levelChanges, levelsRow, PRODUCT_SAME, productChanges, productEdit, realClashes, refusedRow, spelledAsTyped, versionOf, type ProductEdit } from './product-changes';
import type { Product } from './product-record';

const grade: CompanyField = { fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: true, sortOrder: 0, writable: true };
const weight: CompanyField = { fieldKey: 'weight', label: 'Weight', fieldType: 'number', required: false, sortOrder: 1, writable: true };
const PEN: Product = {
  id: 'p1', productCode: 'PEN-1', description: 'Blue pen', uom: 'pcs', category: 'Stationery', purchasePrice: 12.5, sellingPrice: 20, mrp: 25, gstRate: 12, taxPreference: 'TAXABLE', hsnCode: '9608', brand: 'Reynolds',
  isActive: true, isSerialised: false, warrantyMonths: null, updatedAt: '2027-01-01T10:00:00.000Z', customFields: { grade: 'A', weight: 7 },
  plants: [{ shopId: 's1', minStockLevel: 5, maxStockLevel: 50, reorderQty: null, isActive: true }, { shopId: 's2', minStockLevel: 0, maxStockLevel: null, reorderQty: 10, isActive: true }, { shopId: 'gone', minStockLevel: 1, isActive: false }],
};
const now = productEdit(PEN, [grade, weight]);
const context = (more: { hidden?: string[]; mandatory?: string[]; hasSerials?: boolean; canClear?: boolean } = {}) => ({
  rates: ['0', '5', '12', '18'],
  company: { own: [grade, weight], hidden: new Set(more.hidden), mandatory: new Set(more.mandatory) },
  makesCode: true,
  hasSerials: more.hasSerials ?? false,
  canClear: more.canClear ?? true,
});
const sent = (typed: Partial<ProductEdit>, more = {}) => productChanges(now, typed, context(more));

describe('the form of a product', () => {
  it('has its prices as somebody would type them, and the shops that keep it', () => {
    expect(now).toMatchObject({ sellingPrice: '20', purchasePrice: '12.50', mrp: '25', gstRate: '12', isTaxable: true, own: { grade: 'A', weight: '7' } });
    expect(now.levels).toEqual({ s1: { minStock: '5', maxStock: '50', reorderQty: '' }, s2: { minStock: '0', maxStock: '', reorderQty: '10' } });
  });

  it('is another version also when only a level was changed', () => {
    const [first, ...others] = PEN.plants ?? [];
    expect(versionOf({ ...PEN, plants: [{ ...first, maxStockLevel: 60 }, ...others] })).not.toBe(versionOf(PEN));
    expect(versionOf({ ...PEN, stockByShop: { s1: 3 } })).toBe(versionOf(PEN));
  });
});

describe('what is sent', () => {
  it('is only what differs', () => {
    expect(sent({ sellingPrice: '22.50' })).toEqual({ sellingPrice: 22.5 });
    expect(sent({ name: ' Blue  pen ', sellingPrice: '20.00', purchasePrice: '12.5', gstRate: '12', isActive: true })).toEqual({});
    expect(sent({ name: 'Blue pen 0.5', category: 'Pens', isTaxable: false, isActive: false })).toEqual({ description: 'Blue pen 0.5', category: 'Pens', taxPreference: 'NON_TAXABLE', isActive: false });
  });

  it('takes out with null, as an empty text would be read as not sent', () => {
    expect(sent({ mrp: '', hsnCode: ' ', brand: '' })).toEqual({ mrp: null, hsnCode: null, brand: null });
    expect(sent({ materialGroup: '' })).toEqual({});
  });

  it('leaves out what the company hides, and serial numbers while they are off', () => {
    expect(sent({ hsnCode: '4820', brand: 'Cello' }, { hidden: ['brand'] })).toEqual({ hsnCode: '4820' });
    expect(sent({ isSerialised: true, warrantyMonths: '12' })).toEqual({});
    expect(sent({ isSerialised: true, warrantyMonths: '12' }, { hasSerials: true })).toEqual({ isSerialised: true, warrantyMonths: 12 });
  });

  it('has only the answers that were touched', () => {
    expect(sent({ own: { weight: '8' } })).toEqual({ customFields: { weight: 8 } });
    expect(sent({ own: { weight: '', grade: 'A' } })).toEqual({ customFields: { weight: null } });
  });

  it('is confirmed when a price is among it', () => {
    expect([changesPrice(sent({ mrp: '' })), changesPrice(sent({ sellingPrice: '21' })), changesPrice(sent({ name: 'Pen' }))]).toEqual([true, true, false]);
  });
});

describe('the levels of a shop', () => {
  it('go shop by shop, and only those that differ', () => {
    expect(levelChanges(now.levels, { s1: { minStock: '8', maxStock: '50.0' }, s2: { reorderQty: '' } })).toEqual([{ shopId: 's1', changes: { minStockLevel: 8 } }, { shopId: 's2', changes: { reorderQty: null } }]);
    expect(levelChanges(now.levels, { s1: { minStock: '' }, s2: { minStock: '' }, gone: { minStock: '4' } })).toEqual([{ shopId: 's1', changes: { minStockLevel: 0 } }]);
  });

  it('are checked together with what the shop has already', () => {
    expect(changeProblems(now, { levels: { s1: { minStock: '60' } } }, context())).toEqual({ 'levels.s1.maxStock': 'Max stock level must be greater than or equal to min stock level' });
    expect(changeProblems(now, { levels: { s1: { minStock: '60', maxStock: '' } } }, context())).toEqual({});
    expect(changeProblems(now, { levels: { s1: { minStock: 'ten' }, gone: { minStock: 'ten' } } }, context())).toEqual({ 'levels.s1.minStock': 'A number with at most 3 decimals' });
  });

  it('can be changed on an older server, and not taken out', () => {
    expect(Object.keys(changeProblems(now, { levels: { s1: { maxStock: '' }, s2: { maxStock: '' } } }, context({ canClear: false })))).toEqual(['levels.s1.maxStock']);
    expect(levelsRow('PEN-1', 'S-001', { minStockLevel: 8, maxStockLevel: null, reorderQty: 5 })).toEqual({ productCode: 'PEN-1', shopNumber: 'S-001', minStock: 8, reorderQty: 5 });
    expect(refusedRow({ updated: 0, errors: [{ row: 1, message: 'Product not found: PEN-1' }] })).toBe('Product not found: PEN-1');
    expect(refusedRow({ updated: 1, errors: [] })).toBeNull();
  });
});

describe('what is wrong', () => {
  const problems = (typed: Partial<ProductEdit>, more = {}) => changeProblems(now, typed, context(more));

  it('is looked for in what was typed', () => {
    expect(problems({ sellingPrice: '', purchasePrice: '', hsnCode: '123' })).toEqual({ sellingPrice: 'Enter the selling price', purchasePrice: 'Enter the purchase price, or 0', hsnCode: 'HSN code must be 4, 6, or 8 digits' });
    // An old code that nobody has touched stands in nobody's way.
    expect(changeProblems({ ...now, hsnCode: '123', category: '' }, { name: 'Red pen' }, context())).toEqual({});
  });

  it('is also what the company asks for', () => {
    expect(problems({ brand: '' }, { mandatory: ['brand', 'materialGroup'] })).toEqual({ brand: 'Brand is required' });
    // The server asks for its own required fields at every change, also for those that nobody has touched.
    const before = productEdit({ ...PEN, customFields: null }, [grade]);
    expect(changeProblems(before, { name: 'Red pen' }, context())).toEqual({ 'own.grade': 'Grade is required' });
    expect(changeProblems(before, { levels: { s1: { minStock: '6' } } }, context())).toEqual({});
  });
});

describe('when the product was read again', () => {
  const later = productEdit({ ...PEN, sellingPrice: 22.5, customFields: { grade: 'B', weight: 7 } }, [grade, weight]);

  it('knows that a change has arrived', () => {
    expect(onNewerRecord(later, { sellingPrice: '22.50', own: { grade: 'B' } }, PRODUCT_SAME)).toEqual({});
    expect(onNewerRecord(now, { levels: { s1: { minStock: '5' } } }, PRODUCT_SAME)).toEqual({});
    expect(onNewerRecord(now, { levels: { s1: { minStock: '6' } }, own: { grade: 'C' } }, PRODUCT_SAME)).toEqual({ levels: { s1: { minStock: '6' } }, own: { grade: 'C' } });
  });

  it('knows that it has arrived also when it is spelled another way', () => {
    const saved = productEdit({ ...PEN, description: 'Red pen', sellingPrice: 22.5, customFields: { grade: 'B', weight: 8 }, plants: [{ shopId: 's1', minStockLevel: 0, maxStockLevel: 60, reorderQty: null }] }, [grade, weight]);
    const typed: Partial<ProductEdit> = { name: 'Red pen ', sellingPrice: '22.5', own: { grade: 'B', weight: '8.0' }, levels: { s1: { minStock: '', maxStock: '60.0' } } };
    expect(Object.keys(onNewerRecord(saved, typed, PRODUCT_SAME))).toEqual(['name', 'sellingPrice', 'own', 'levels']);
    expect(onNewerRecord(spelledAsTyped(saved, typed, context()), typed, PRODUCT_SAME)).toEqual({});
  });

  it('still knows what has not arrived', () => {
    const typed: Partial<ProductEdit> = { sellingPrice: '23', own: { grade: 'C' }, levels: { s1: { minStock: '6' } } };
    expect(spelledAsTyped(now, typed, context())).toEqual(now);
    expect(Object.keys(onNewerRecord(spelledAsTyped(now, typed, context()), typed, PRODUCT_SAME))).toEqual(['sellingPrice', 'own', 'levels']);
  });

  it('does not take a point away while somebody types', () => {
    expect(onNewerRecord(now, { sellingPrice: '20.' }, PRODUCT_SAME)).toEqual({ sellingPrice: '20.' });
  });

  it('asks about what both have changed, with both values', () => {
    const typed = { sellingPrice: '19', own: { grade: 'C' } };
    expect(clashesOf(now, later, typed, PRODUCT_SAME)).toEqual(['sellingPrice', 'own']);
    expect(clashQuestion(['sellingPrice'], later, { ...later, sellingPrice: '19' })).toBe('Selling price was changed to ₹22.50 meanwhile. Save ₹19?');
    expect(clashQuestion(['sellingPrice', 'own'], later, { ...later, ...typed })).toBe('Somebody else has changed meanwhile: Selling price (now ₹22.50), Additional fields. Save what you typed?');
  });

  it('asks nothing about the level of another shop, or another field of the company', () => {
    const other = productEdit({ ...PEN, customFields: { grade: 'A', weight: 9 }, plants: [{ shopId: 's1', minStockLevel: 5, maxStockLevel: 50, reorderQty: null }, { shopId: 's2', minStockLevel: 3, maxStockLevel: null, reorderQty: 10 }] }, [grade, weight]);
    const both = (typed: Partial<ProductEdit>) => realClashes(clashesOf(now, other, typed, PRODUCT_SAME), typed, now, other);
    expect(clashesOf(now, other, { levels: { s1: { minStock: '8' } }, own: { grade: 'C' } }, PRODUCT_SAME)).toEqual(['levels', 'own']);
    expect(both({ levels: { s1: { minStock: '8' } }, own: { grade: 'C' } })).toEqual([]);
    expect(both({ levels: { s2: { minStock: '8' } }, own: { weight: '8' } })).toEqual(['levels', 'own']);
    // A shop that does not keep the product any more.
    expect(realClashes(['levels'], { levels: { s2: { minStock: '8' } } }, now, { ...now, levels: { s1: now.levels.s1 } })).toEqual(['levels']);
  });

  it('asks nothing when both wrote the same', () => {
    expect(clashQuestion(['sellingPrice'], later, { ...later, sellingPrice: '22.5' })).toBeNull();
  });
});
