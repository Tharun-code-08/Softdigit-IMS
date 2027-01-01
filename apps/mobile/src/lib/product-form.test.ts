import { describe, expect, it } from 'vitest';
import type { CompanyField } from './company-fields';
import { codeFromBarcode, emptyProduct, isAboveMrp, isEmptyProduct, productBody, productProblems, restoredProduct, sentProduct, shownProduct, suggestCode, unitChoices, type ProductForm, type ProductRules } from './product-form';

const grade: CompanyField = { fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: true, sortOrder: 0, writable: true };
const rules = (more: Partial<ProductRules> & { mandatory?: string[]; hidden?: string[]; own?: CompanyField[] } = {}): ProductRules => ({
  rates: more.rates ?? ['0', '0.25', '5', '12', '18'],
  company: { own: more.own ?? [], mandatory: new Set(more.mandatory), hidden: new Set(more.hidden) },
  makesCode: more.makesCode ?? false,
  hasSerials: more.hasSerials ?? false,
});
const PEN: ProductForm = { ...emptyProduct('s1'), name: 'Blue gel pen 0.5', category: 'Stationery', sellingPrice: '20', purchasePrice: '12.5', openingStock: '50', minStock: '10', hsnCode: '9608', expiryDate: '2030-12-31' };

describe('the code', () => {
  it('is made from the name, or from a scanned code', () => {
    expect(suggestCode('Blue gel pen 0.5')).toBe('BLUE-GEL-PEN-05');
    expect(suggestCode('  A4 paper (500 sheets) ')).toBe('A4-PAPER-500-SHEETS');
    expect(codeFromBarcode('890 1234/56-a')).toBe('890123456-A');
  });

  it('can be left empty where the server makes it', () => {
    expect(productBody(PEN, rules({ makesCode: true }))).not.toHaveProperty('productCode');
    expect(productBody({ ...PEN, code: 'pen-1' }, rules({ makesCode: true })).productCode).toBe('PEN-1');
    expect(productProblems({ ...PEN, name: 'நீல பேனா' }, rules({ makesCode: true }))).toEqual({});
  });

  it('is asked for when the phone has to make it and cannot', () => {
    expect(productProblems({ ...PEN, name: 'நீல பேனா' }, rules())).toEqual({ code: 'Type a code: none can be made from this name' });
    expect(productProblems({ ...PEN, code: 'bad code!' }, rules({ makesCode: true })).code).toMatch(/Letters, digits/);
  });
});

describe('what is sent', () => {
  it('is the product with its shop, opening stock and low-stock level', () => {
    expect(productProblems(PEN, rules())).toEqual({});
    expect(productBody(PEN, rules())).toEqual({
      productCode: 'BLUE-GEL-PEN-05', description: 'Blue gel pen 0.5', uom: 'pcs', category: 'Stationery', sellingPrice: 20, purchasePrice: 12.5, hsnCode: '9608',
      plants: [{ shopId: 's1', openingStock: 50, minStockLevel: 10, batchNumber: 'OPENING', expiryDate: '2030-12-31' }],
    });
  });

  it('has what was filled in besides, and nothing empty', () => {
    const body = productBody({ ...PEN, mrp: '25', brand: ' Reynolds ', isSerialised: true, warrantyMonths: '12' }, rules({ hasSerials: true }));
    expect(body).toMatchObject({ mrp: 25, brand: 'Reynolds', isSerialised: true, warrantyMonths: 12 });
    expect(Object.keys(productBody({ ...PEN, isSerialised: true, warrantyMonths: '12' }, rules()))).not.toContain('isSerialised');
  });

  it('has a GST rate only when one was picked, and none when it is not taxable', () => {
    expect(productBody(PEN, rules())).not.toHaveProperty('gstRate');
    expect(productBody({ ...PEN, gstRate: '0.25' }, rules()).gstRate).toBe(0.25);
    const free = productBody({ ...PEN, gstRate: '18', isTaxable: false }, rules());
    expect([free.taxPreference, 'gstRate' in free]).toEqual(['NON_TAXABLE', false]);
  });

  it('leaves the batch and the date away without opening stock', () => {
    expect(productBody({ ...PEN, openingStock: '0' }, rules()).plants).toEqual([{ shopId: 's1', openingStock: 0, minStockLevel: 10 }]);
    expect(productBody({ ...PEN, expiryDate: '', batchNumber: ' ' }, rules()).plants).toEqual([{ shopId: 's1', openingStock: 50, minStockLevel: 10 }]);
  });

  it('leaves out what the company hides, also when a draft still has it', () => {
    const hidden = rules({ hidden: ['hsnCode', 'brand'], mandatory: ['brand'] });
    const body = productBody({ ...PEN, hsnCode: '12', brand: 'X' }, hidden);
    expect(['hsnCode', 'brand'].filter((field) => field in body)).toEqual([]);
    expect(productProblems({ ...PEN, hsnCode: '12' }, hidden)).toEqual({});
  });
});

describe('what is wrong', () => {
  it('stands at each field, all of it at once', () => {
    expect(Object.keys(productProblems(emptyProduct(''), rules())).sort()).toEqual(['category', 'name', 'sellingPrice', 'shopId']);
    const wrong = productProblems({ ...PEN, unit: '', gstRate: '7', hsnCode: '123', openingStock: '1.2345', minStock: 'few' }, rules());
    expect(Object.keys(wrong).sort()).toEqual(['gstRate', 'hsnCode', 'minStock', 'openingStock', 'unit']);
    expect(productProblems({ ...PEN, warrantyMonths: '241' }, rules({ hasSerials: true }))).toEqual({ warrantyMonths: 'Whole months, up to 240' });
  });

  it('also names what the company asks for', () => {
    const asks = rules({ mandatory: ['brand', 'hsnCode'], own: [grade] });
    expect(productProblems({ ...PEN, hsnCode: '' }, asks)).toEqual({ brand: 'Brand is required', hsnCode: 'HSN code is required', 'own.grade': 'Grade is required' });
    expect(productBody({ ...PEN, own: { grade: 'A' } }, asks).customFields).toEqual({ grade: 'A' });
  });

  it('says a selling price above the MRP', () => {
    expect([isAboveMrp('20', '18'), isAboveMrp('20', '20'), isAboveMrp('20', '')]).toEqual([true, false, false]);
  });
});

describe('what was kept on the phone', () => {
  const start = emptyProduct('home');

  it('is read from an earlier version, which kept the shop beside the form', () => {
    const { shopId: _shop, own: _own, mrp: _mrp, brand: _brand, isTaxable: _taxable, ...earlier } = PEN;
    expect(restoredProduct({ form: { ...earlier, sellingPrice: '1,200' }, shopId: 's2' }, start)).toEqual({ ...PEN, shopId: 's2', sellingPrice: '1200' });
    expect(restoredProduct({ form: earlier, shopId: '' }, start).shopId).toBe('home');
    // It was typed by hand then, and this one is only half there.
    expect(restoredProduct({ form: { ...earlier, expiryDate: '2030-12' }, shopId: 's2' }, start).expiryDate).toBe('');
  });

  it('is read as it stands from this one, and nonsense is an empty form', () => {
    expect(restoredProduct({ ...PEN, own: { grade: 'A' } }, start)).toEqual({ ...PEN, own: { grade: 'A' } });
    expect(restoredProduct(null, start)).toEqual(start);
  });

  it('is nothing while only the shop, the unit or the category is chosen', () => {
    expect(isEmptyProduct({ ...start, unit: 'kg', category: 'Grocery' })).toBe(true);
    expect([isEmptyProduct({ ...start, mrp: '5' }), isEmptyProduct({ ...start, own: { grade: 'A' } })]).toEqual([false, false]);
  });

  it('is sent as it was when an earlier version had kept it of a scanned code', () => {
    const earlier = { productCode: '8901', description: 'Cola', uom: 'UNIT', category: 'GENERAL', purchasePrice: 0, sellingPrice: 40, shopId: 's1' };
    expect(sentProduct(earlier)).toEqual({ productCode: '8901', description: 'Cola', uom: 'UNIT', category: 'GENERAL', purchasePrice: 0, sellingPrice: 40, isActive: true, plants: [{ shopId: 's1', openingStock: 0, minStockLevel: 0 }] });
    expect(shownProduct(earlier)).toMatchObject({ shopId: 's1', code: '8901', name: 'Cola', unit: 'unit', sellingPrice: '40' });
    const now = productBody(PEN, rules());
    expect(sentProduct(now)).toBe(now);
  });
});

describe('the units', () => {
  it('are those of the company, with pieces and the chosen one among them', () => {
    const own = [{ code: 'KGS', name: 'Kilograms' }, { code: 'BOX', name: 'Boxes' }];
    expect(unitChoices(own, 'nos').map(({ value }) => value)).toEqual(['pcs', 'nos', 'kgs', 'box']);
    expect(unitChoices(own, 'KGS').map(({ value }) => value)).toEqual(['pcs', 'kgs', 'box']);
    expect(unitChoices([], 'pcs')).toHaveLength(9);
  });
});
