import { amount, checkAddProductAnswer } from './add-product-answer';

const offered = { categories: ['General', 'Rice & Grains'], units: ['NOS', 'PKT'], gst: ['0', '5', '18'], warehouses: ['w1', 'w2'], locations: ['l1', 'l2'] };
const good = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', unit: 'PKT', selling_price: '450', purchase_price: '380.50', gst_rate: '5', hsn_code: '10063010', warehouse: 'w1', storage_location: 'l1', opening_stock: '24' };

describe('checkAddProductAnswer', () => {
  it('accepts a complete answer and gives the values as numbers', () => {
    expect(checkAddProductAnswer(good, offered)).toEqual({
      ok: true,
      value: { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', unit: 'PKT', sellingPrice: 450, purchasePrice: 380.5, gstRate: 5, hsnCode: '10063010', warehouseId: 'w1', storageLocationId: 'l1', openingStock: 24 },
    });
  });

  it('optional fields may be empty: brand, HSN, storage location, opening stock', () => {
    const out = checkAddProductAnswer({ ...good, brand: '', hsn_code: '', storage_location: '', opening_stock: '' }, offered);
    expect(out).toEqual({ ok: true, value: expect.objectContaining({ openingStock: 0 }) });
    expect(out.ok && out.value).not.toHaveProperty('brand');
    expect(out.ok && out.value).not.toHaveProperty('hsnCode');
    expect(out.ok && out.value).not.toHaveProperty('storageLocationId');
  });

  it('matches a category and a unit without regard to case, using the offered spelling', () => {
    const out = checkAddProductAnswer({ ...good, category: 'rice & grains', unit: 'pkt' }, offered);
    expect(out).toMatchObject({ ok: true, value: { category: 'Rice & Grains', unit: 'PKT' } });
  });

  it('refuses a dropdown value that was not offered: category, unit, GST rate, warehouse, storage location', () => {
    const out = checkAddProductAnswer({ ...good, category: 'Weapons', unit: 'KG', gst_rate: '13', warehouse: 'someone-elses', storage_location: 'l99' }, offered);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.problems).toEqual(['Choose a category from the list.', 'Choose a unit from the list.', 'Choose a GST rate from the list.', 'Choose a warehouse from the list.', 'Choose a storage location from the list.']);
  });

  it('says every problem at once, and keeps what was right so the form can be opened again with it', () => {
    const out = checkAddProductAnswer({ ...good, name: 'x', selling_price: 'abc', purchase_price: '-5', hsn_code: '12' }, offered);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toEqual(['Product name is required (at least 2 letters).', 'Selling price must be a number, 0 or more.', 'Purchase price must be a number, 0 or more.', 'HSN code must be 4 to 8 digits.']);
    expect(out.prefill).toEqual({ category: 'Rice & Grains', brand: 'India Gate', unit: 'PKT', gstRate: 5, warehouseId: 'w1', openingStock: 24 });
  });

  it('the placeholder shown for a warehouse with no location is no choice', () => {
    const out = checkAddProductAnswer({ ...good, storage_location: 'none' }, offered);
    expect(out).toMatchObject({ ok: true });
    expect(out.ok && out.value).not.toHaveProperty('storageLocationId');
  });

  it('without a record of what was offered it still checks the shape, and the database decides the rest', () => {
    expect(checkAddProductAnswer(good, null)).toMatchObject({ ok: true, value: { category: 'Rice & Grains', unit: 'PKT', gstRate: 5 } });
    expect(checkAddProductAnswer({ ...good, gst_rate: '' }, null).ok).toBe(false);
    expect(checkAddProductAnswer({ ...good, category: '' }, null).ok).toBe(false);
  });

  it('is not fooled by values that are not text or numbers', () => {
    const out = checkAddProductAnswer({ name: { a: 1 }, category: ['General'], unit: null, selling_price: {}, purchase_price: [], gst_rate: true, warehouse: 5, opening_stock: {} }, offered);
    expect(out.ok).toBe(false);
  });

  it('accepts numbers as well as text', () => {
    expect(checkAddProductAnswer({ ...good, selling_price: 450, purchase_price: 380, gst_rate: 5, opening_stock: 0 }, offered)).toMatchObject({ ok: true, value: { sellingPrice: 450, gstRate: 5 } });
  });
});

describe('amount', () => {
  it.each([
    ['450', 450],
    ['1,250.50', 1250.5],
    ['₹ 380', 380],
    ['Rs. 99', 99],
    ['0', 0],
    [12.5, 12.5],
    ['0.0001', 0.0001],
  ])('reads %s as %s', (input, expected) => {
    expect(amount(input)).toBe(expected);
  });

  it.each([[''], ['abc'], ['-5'], ['1.23456'], ['1e5'], ['1,2,3x'], [-1], [Number.NaN], [Infinity], ['9999999999'], [null], [undefined], [{}]])('refuses %s', (input) => {
    expect(amount(input)).toBeNull();
  });
});
