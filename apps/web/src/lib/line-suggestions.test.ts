import { describe, expect, it } from 'vitest';
import type { PricedLine } from '@/hooks/use-pricing';
import { applySuggestions, freeOffers, isOffSuggestion, lineRate, suggestionRequest } from './line-suggestions';

const s = (key: string, over: Partial<PricedLine> = {}): [string, PricedLine] => [
  key,
  { key, productId: 'rice', quantity: 1, baseRate: 100, baseSource: { type: 'PRODUCT' }, rate: 90, appliedRuleIds: [], freeQty: 0, ...over },
];

describe('line suggestions', () => {
  it('asks only about priced lines with a product and a quantity, keyed by position', () => {
    expect(
      suggestionRequest([
        { productId: 'rice', quantity: '2', unitPrice: '' },
        { productId: '', quantity: '1', unitPrice: '' },
        { productId: 'oil', quantity: '0', unitPrice: '' },
        { productId: 'rice', quantity: '1', unitPrice: '0', isFree: true },
        { productId: 'oil', quantity: '3', unitPrice: '' },
      ]),
    ).toEqual([
      { key: '0', productId: 'rice', quantity: 2 },
      { key: '4', productId: 'oil', quantity: 3 },
    ]);
  });

  it('fills the suggestion where the rate was not changed by hand, and reports no change otherwise', () => {
    const lines = [
      { productId: 'rice', quantity: '1', unitPrice: '100' },
      { productId: 'rice', quantity: '1', unitPrice: '80', priceManual: true },
      { productId: 'rice', quantity: '1', unitPrice: '0', isFree: true },
      { productId: 'oil', quantity: '1', unitPrice: '150' },
    ];
    const suggestions = new Map([s('0'), s('1'), s('2'), s('3')]);
    expect(applySuggestions(lines, suggestions)!.map((l) => l.unitPrice)).toEqual(['90.00', '80', '0', '150']);
    expect(applySuggestions([{ productId: 'rice', quantity: '1', unitPrice: '90.00' }], new Map([s('0')]))).toBeNull();
  });

  it('flags a rate off its suggestion', () => {
    expect(isOffSuggestion({ productId: 'rice', quantity: '1', unitPrice: '85' }, s('0')[1])).toBe(true);
    expect(isOffSuggestion({ productId: 'rice', quantity: '1', unitPrice: '90' }, s('0')[1])).toBe(false);
    expect(isOffSuggestion({ productId: 'rice', quantity: '1', unitPrice: '0', isFree: true }, s('0')[1])).toBe(false);
    expect(isOffSuggestion({ productId: 'rice', quantity: '1', unitPrice: '85' }, undefined)).toBe(false);
  });

  it('offers the free units the lines earn that no free line takes yet', () => {
    const lines = [
      { productId: 'rice', quantity: '10', unitPrice: '100' },
      { productId: 'rice', quantity: '10', unitPrice: '100' },
    ];
    const suggestions = new Map([s('0', { freeQty: 1 }), s('1', { freeQty: 1 })]);
    expect(freeOffers(lines, suggestions)).toEqual([{ productId: 'rice', quantity: 2 }]);
    expect(freeOffers([...lines, { productId: 'rice', quantity: '1', unitPrice: '0', isFree: true }], suggestions)).toEqual([{ productId: 'rice', quantity: 1 }]);
    expect(freeOffers([...lines, { productId: 'rice', quantity: '2', unitPrice: '0', isFree: true }], suggestions)).toEqual([]);
  });

  it('asks in stock units and suggests per line unit for a line in another unit (B3.1c)', () => {
    // 2 boxes of 12: asked about 24, and 90 a piece is 1,080 a box.
    const box = { productId: 'rice', quantity: '2', unitPrice: '0', uomFactor: 12 };
    expect(suggestionRequest([box])).toEqual([{ key: '0', productId: 'rice', quantity: 24 }]);
    const suggestions = new Map([s('0')]);
    expect(applySuggestions([box], suggestions)).toEqual([{ ...box, unitPrice: '1080.00' }]);
    expect(isOffSuggestion({ ...box, unitPrice: '1080' }, suggestions.get('0'))).toBe(false);
    expect(isOffSuggestion({ ...box, unitPrice: '1000' }, suggestions.get('0'))).toBe(true);
    expect(lineRate(box, 8.33)).toBe(99.96);
    expect(lineRate({ productId: 'rice', quantity: '1', unitPrice: '0' }, 8.33)).toBe(8.33);
  });

  it("names a line's unit in the request, and uses the lists' rate for that unit when there is one (B3.1c-3)", () => {
    const box = { productId: 'rice', quantity: '1', unitPrice: '0', uomFactor: 12, uom: 'BOX' };
    expect(suggestionRequest([box])).toEqual([{ key: '0', productId: 'rice', quantity: 12, entryUom: 'BOX', factor: 12 }]);
    const [, priced] = s('0', { rate: 158.33, entryRate: 1900 });
    // 1,900 a box, not 12 × 158.33.
    expect(lineRate(box, priced)).toBe(1900);
    expect(applySuggestions([box], new Map([['0', priced]]))).toEqual([{ ...box, unitPrice: '1900.00' }]);
    expect(lineRate({ productId: 'rice', quantity: '1', unitPrice: '0' }, priced)).toBe(158.33);
  });
});
