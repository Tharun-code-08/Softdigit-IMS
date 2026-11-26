import {
  GST_CATEGORY_RULES,
  GST_ITEM_RULES,
  GST_SLABS,
  GST_SUGGESTION_DISCLAIMER,
  gstCategoryRulesPayload,
  matchGstRule,
  suggestGstRate,
} from './category-gst-rules';

describe('suggestGstRate (GST 2.0 slabs)', () => {
  const cases: Array<[description: string, category: string, rate: number]> = [
    ['Sugar 1kg', 'Grocery', 5],
    ['Rice', 'Grocery', 0],
    ['Aashirvaad Atta 5kg', 'Grocery', 0],
    ['Fresh Milk 500ml', 'Dairy', 0],
    ['Butter 100g', 'Dairy', 5],
    ['Coconut Oil 1L', 'Grocery', 5],
    ['Ceylon Tea', 'Beverages', 5],
    ['Cola 500ml', 'Beverages', 40],
    ['USB-C Charging Cable', 'Electronics', 18],
    ['AA Batteries (pack of 4)', 'Electronics', 18],
    ['Multi-surface Cleaner', 'Household', 18],
    ['Toothpaste 150g', 'Household', 5],
    ['A5 Notebook', 'Stationery', 0],
    ['Cigarettes', 'Others', 40],
    ['Widget', 'Others', 18],
  ];

  it.each(cases)('%s (%s) -> %i%%', (description, category, rate) => {
    expect(suggestGstRate({ description, category }).rate).toBe(rate);
  });

  it('prefers a multi-word keyword over a single word', () => {
    expect(suggestGstRate({ description: 'Butter Milk 200ml', category: 'Dairy' }).rate).toBe(0);
    expect(suggestGstRate({ description: 'Baking Soda 100g', category: 'Grocery' }).rate).toBe(18);
  });

  it('matches whole words only', () => {
    // "pen" must not match "pencil".
    expect(suggestGstRate({ description: 'HB Pencil', category: 'Stationery' }).rate).toBe(0);
    expect(suggestGstRate({ description: 'Ball Pen Blue', category: 'Stationery' }).rate).toBe(18);
  });

  it('falls back to the category rule, then the default', () => {
    const byCategory = suggestGstRate({ description: 'Assorted pack', category: 'Fruits & Vegetables' });
    expect(byCategory.rate).toBe(0);
    expect(byCategory.source).toBe('category');

    const byDefault = suggestGstRate({ description: 'Gizmo', category: 'Unlisted' });
    expect(byDefault).toMatchObject({ rate: 18, ruleId: 'default.standard', source: 'default' });
  });

  it('reads item words in a custom category name', () => {
    expect(suggestGstRate({ description: 'Classic', category: 'Soft drinks' }).rate).toBe(40);
  });

  it('explains the match', () => {
    const s = suggestGstRate({ description: 'Cola 500ml', category: 'Beverages' });
    expect(s).toMatchObject({ ruleId: 'item.aerated-drinks', source: 'item' });
    expect(s.reason).toContain('cola');
    expect(s.label).toBeTruthy();
  });

  it('ignores empty input and the HSN code', () => {
    expect(suggestGstRate({}).rate).toBe(18);
    expect(suggestGstRate({ description: 'Rice', category: 'Grocery', hsnCode: '1006' }).rate).toBe(0);
    expect(matchGstRule('', GST_ITEM_RULES)).toBeNull();
  });

  it('only suggests the current slabs and has unique rule ids', () => {
    const rules = [...GST_ITEM_RULES, ...GST_CATEGORY_RULES];
    expect(GST_SLABS).toEqual([0, 5, 18, 40]);
    for (const rule of rules) expect(GST_SLABS).toContain(rule.rate);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
  });

  it('exposes the tables and disclaimer for display', () => {
    const payload = gstCategoryRulesPayload();
    expect(payload.disclaimer).toBe(GST_SUGGESTION_DISCLAIMER);
    expect(payload.slabs).toEqual([0, 5, 18, 40]);
    expect(payload.categoryRules.length).toBeGreaterThan(0);
    expect(payload.itemRules.length).toBeGreaterThan(0);
  });
});
