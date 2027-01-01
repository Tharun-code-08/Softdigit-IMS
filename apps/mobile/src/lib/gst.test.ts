import { describe, expect, it } from 'vitest';
import { GST_RATES, suggestGst, type GstRules } from './gst';

const rules: GstRules = {
  itemRules: [
    { id: 'soda', rate: 40, label: 'Aerated drinks', keywords: ['soda'] },
    { id: 'baking', rate: 18, label: 'Household cleaners', keywords: ['baking soda'] },
    { id: 'pencil', rate: 0, label: 'School things', keywords: ['pencil'] },
  ],
  categoryRules: [{ id: 'grocery', rate: 5, label: 'Grocery', keywords: ['grocery'] }],
  defaultRule: { id: 'default', rate: 18, label: 'Standard rate', keywords: [] },
};
const suggest = (name: string, category = '') => suggestGst(rules, { name, category, template: null })?.rate;

describe('GST on the product form', () => {
  it('offers every rate the server accepts', () => {
    expect(GST_RATES).toHaveLength(13);
  });

  it('suggests by the name, then the category, then the standard rate', () => {
    expect(suggest('Lime Soda 500ml', 'Grocery')).toBe(40);
    expect(suggest('Baking soda 100g')).toBe(18);
    expect(suggest('Pencils HB')).toBe(0);
    expect(suggest('Penne', 'Grocery')).toBe(5);
    expect(suggest('Widget')).toBe(18);
  });

  it('says nothing until the rules are known, and follows a template without GST', () => {
    expect(suggestGst(undefined, { name: 'Soda', category: '', template: null })).toBeNull();
    expect(suggestGst(undefined, { name: 'Soda', category: '', template: 'guest-house' })).toMatchObject({ rate: 0 });
  });
});
