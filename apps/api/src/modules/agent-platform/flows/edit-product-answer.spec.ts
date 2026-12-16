import { checkEditProductAnswer, diffFromBefore, type EditAnswer, type EditBefore } from './edit-product-answer';

const offered = { categories: ['General', 'Rice & Grains'], gst: ['0', '5', '18'] };
const good = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', selling_price: '450', purchase_price: '380', gst_rate: '5', hsn_code: '10063010', status: 'active' };
const before: EditBefore = { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', sellingPrice: 450, purchasePrice: 380, gstRate: 5, hsnCode: '10063010', active: true };

describe('checkEditProductAnswer', () => {
  it('accepts a complete answer', () => {
    expect(checkEditProductAnswer(good, offered)).toEqual({ ok: true, value: { name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', sellingPrice: 450, purchasePrice: 380, gstRate: 5, hsnCode: '10063010', active: true } });
  });

  it('GST rate and HSN code may be left empty, and brand too', () => {
    const out = checkEditProductAnswer({ ...good, gst_rate: '', hsn_code: '', brand: '' }, offered);
    expect(out).toEqual({ ok: true, value: expect.objectContaining({ gstRate: null, hsnCode: null, brand: '' }) });
  });

  it('refuses what was not offered, and says every problem at once, keeping what was fine', () => {
    const out = checkEditProductAnswer({ ...good, category: 'Weapons', gst_rate: '13', status: 'deleted', selling_price: 'abc', name: 'x', hsn_code: '12' }, offered);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.problems).toEqual(['Product name is required (at least 2 letters).', 'Choose a category from the list.', 'Selling price must be a number, 0 or more.', 'Choose a GST rate from the list.', 'HSN code must be 4 to 8 digits.', 'Choose Active or Inactive.']);
    expect(out.prefill).toEqual({ brand: 'India Gate', purchasePrice: 380 });
  });

  it('matches the category without regard to case, using the offered spelling; status likewise', () => {
    expect(checkEditProductAnswer({ ...good, category: 'general', status: 'INACTIVE' }, offered)).toMatchObject({ ok: true, value: { category: 'General', active: false } });
  });

  it('has no product in it to trust: a product id sent anyway is ignored', () => {
    const out = checkEditProductAnswer({ ...good, product_id: 'someone-elses', productId: 'x' }, offered);
    expect(out).toMatchObject({ ok: true });
    expect(JSON.stringify(out)).not.toContain('someone-elses');
  });

  it('without a record of what was offered it still checks the shape', () => {
    expect(checkEditProductAnswer(good, null)).toMatchObject({ ok: true });
    expect(checkEditProductAnswer({ ...good, category: '' }, null).ok).toBe(false);
  });
});

describe('diffFromBefore: only what the person changed from what they saw', () => {
  const answer = (over: Partial<EditAnswer> = {}): EditAnswer => ({ name: 'Premium Basmati Rice 5kg', category: 'Rice & Grains', brand: 'India Gate', sellingPrice: 450, purchasePrice: 380, gstRate: 5, hsnCode: '10063010', active: true, ...over });

  it('nothing changed is no change at all', () => {
    expect(diffFromBefore(answer(), before)).toEqual({ changes: {}, notChanged: [] });
  });

  it('each field that differs becomes one change, named as the update draft reads it', () => {
    const out = diffFromBefore(answer({ name: 'Basmati Rice 5kg Premium', category: 'General', brand: 'Daawat', sellingPrice: 470, purchasePrice: 390.5, gstRate: 18, hsnCode: '1006', active: false }), before);
    expect(out.changes).toEqual({ description: 'Basmati Rice 5kg Premium', category: 'General', brand: 'Daawat', selling_price: 470, purchase_price: 390.5, gst_rate: 18, hsn_code: '1006', is_active: false });
    expect(out.notChanged).toEqual([]);
  });

  it('a price edited to the same figure is not a change (no float noise)', () => {
    expect(diffFromBefore(answer({ sellingPrice: 450.00001 }), { ...before, sellingPrice: 450 }).changes).toEqual({});
  });

  it('measures from what the person saw, so a change made by someone else meanwhile is not undone', () => {
    // The person saw 450 and left it; the product is 500 now. The answer still says 450. No change to the price.
    expect(diffFromBefore(answer({ name: 'New name' }), before).changes).toEqual({ description: 'New name' });
  });

  it('a field left empty is said, not silently dropped: a brand and an HSN code cannot be emptied here', () => {
    const out = diffFromBefore(answer({ brand: '', hsnCode: null }), before);
    expect(out.changes).toEqual({});
    expect(out.notChanged).toHaveLength(2);
    expect(out.notChanged[0]).toContain('Brand');
    expect(out.notChanged[1]).toContain('HSN code');
  });

  it('an empty GST rate keeps the rate, and empty things that were empty need no note', () => {
    const none: EditBefore = { ...before, brand: '', gstRate: null, hsnCode: '' };
    expect(diffFromBefore(answer({ brand: '', gstRate: null, hsnCode: null }), none)).toEqual({ changes: {}, notChanged: [] });
  });

  it('reactivating is a change', () => {
    expect(diffFromBefore(answer({ active: true }), { ...before, active: false }).changes).toEqual({ is_active: true });
  });
});
