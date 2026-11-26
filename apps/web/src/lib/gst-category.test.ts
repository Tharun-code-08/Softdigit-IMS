import { describe, expect, it } from 'vitest';
import { gstSuggestionHint, matchGstRule, suggestGstRate, type GstCategoryRules } from './gst-category';

/** A slice of the API's tables (GET /products/gst-category-rules). */
const RULES: GstCategoryRules = {
  effectiveFrom: '2025-09-22',
  slabs: [0, 5, 18, 40],
  disclaimer: 'Check the HSN code for your item.',
  itemRules: [
    { id: 'item.aerated-drinks', rate: 40, label: 'Aerated, sweetened and energy drinks', keywords: ['cola', 'soda', 'soft drink'] },
    { id: 'item.electronics', rate: 18, label: 'Electronics and appliances', keywords: ['usb', 'cable', 'batteries'] },
    { id: 'item.household-cleaning', rate: 18, label: 'Detergents and household cleaners', keywords: ['cleaner', 'baking soda'] },
    { id: 'item.dairy-products', rate: 5, label: 'Butter, ghee, cheese and milk products', keywords: ['butter'] },
    { id: 'item.sugar-tea-coffee', rate: 5, label: 'Sugar, tea and coffee', keywords: ['sugar', 'tea'] },
    { id: 'item.personal-care', rate: 5, label: 'Soap, shampoo, toothpaste and hair oil', keywords: ['toothpaste'] },
    { id: 'item.fresh-dairy', rate: 0, label: 'Milk, curd, paneer and eggs', keywords: ['milk', 'butter milk'] },
    { id: 'item.books-school', rate: 0, label: 'Books, notebooks, maps, pencils and crayons', keywords: ['notebook', 'pencil'] },
    { id: 'item.stationery', rate: 18, label: 'Pens and other stationery', keywords: ['pen'] },
  ],
  categoryRules: [
    { id: 'category.fresh-produce', rate: 0, label: 'Fruits & Vegetables', keywords: ['fruit', 'vegetable'] },
    { id: 'category.grocery', rate: 5, label: 'Grocery', keywords: ['grocery'] },
    { id: 'category.beverages', rate: 5, label: 'Beverages', keywords: ['beverage'] },
    { id: 'category.electronics', rate: 18, label: 'Electronics', keywords: ['electronics'] },
  ],
  defaultRule: { id: 'default.standard', rate: 18, label: 'Standard rate', keywords: [] },
};

describe('suggestGstRate (client mirror)', () => {
  it.each([
    ['Sugar 1kg', 'Grocery', 5],
    ['Ceylon Tea', 'Beverages', 5],
    ['Cola 500ml', 'Beverages', 40],
    ['USB-C Charging Cable', 'Electronics', 18],
    ['AA Batteries', 'Electronics', 18],
    ['Fresh Milk', 'Dairy', 0],
    ['Butter', 'Dairy', 5],
    ['Toothpaste', 'Household', 5],
    ['A5 Notebook', 'Stationery', 0],
    ['Gizmo', 'Others', 18],
  ] as const)('%s (%s) -> %i%%', (description, category, rate) => {
    expect(suggestGstRate(RULES, { description, category }).rate).toBe(rate);
  });

  it('checks the item name before the category', () => {
    expect(suggestGstRate(RULES, { description: 'Cola', category: 'Grocery' })).toMatchObject({ rate: 40, source: 'item' });
    expect(suggestGstRate(RULES, { description: 'Assorted', category: 'Fruits & Vegetables' })).toMatchObject({
      rate: 0,
      source: 'category',
      label: 'Fruits & Vegetables',
    });
  });

  it('prefers multi-word keywords and matches whole words only', () => {
    expect(suggestGstRate(RULES, { description: 'Butter Milk', category: '' }).rate).toBe(0);
    expect(suggestGstRate(RULES, { description: 'Baking Soda', category: '' }).rate).toBe(18);
    expect(suggestGstRate(RULES, { description: 'HB Pencil', category: '' }).rate).toBe(0);
    expect(matchGstRule('Penguin plush', RULES.itemRules)).toBeNull();
  });

  it('falls back to the default rule', () => {
    expect(suggestGstRate(RULES, {})).toMatchObject({ rate: 18, source: 'default', ruleId: 'default.standard' });
  });

  it('writes the hint shown under the GST field', () => {
    expect(gstSuggestionHint(suggestGstRate(RULES, { description: 'Widget', category: 'Electronics' }))).toBe(
      '18% — Electronics (suggested from the category)',
    );
    expect(gstSuggestionHint(suggestGstRate(RULES, { description: 'Cola', category: 'Beverages' }))).toBe(
      '40% — Aerated, sweetened and energy drinks (suggested from the item name)',
    );
    expect(gstSuggestionHint(suggestGstRate(RULES, { description: 'Gizmo', category: 'Misc' }))).toBe(
      '18% — Standard rate (no category rule matched)',
    );
  });
});
