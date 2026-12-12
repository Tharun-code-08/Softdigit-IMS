import { choiceId, parseChoice, photoIntent } from './photo-intent';
import type { MatchedLine, MatchedReading, ReadingKind } from './reading.types';

const line = (index: number): MatchedLine => ({
  index, written: 'x', english: 'X', code: null, quantity: 1, unit: null, rate: null, amount: null, mrp: null, crossedOut: false, note: null, unclear: [],
  match: { productId: null, label: null, code: null, uom: null, score: 0, method: 'none', suggestions: [] }, issues: [],
});
const reading = (kind: ReadingKind, lines = 2): MatchedReading => ({
  kind, language: 'en', legibility: 'clear', party: null, date: null, reference: null, total: null,
  lines: Array.from({ length: lines }, (_, i) => line(i + 1)), transcript: '', notes: null, truncated: false, supplier: null, customer: null,
});

describe('photoIntent', () => {
  it('makes a purchase order from a paper that is one, and products from a product list, with no words needed', () => {
    expect(photoIntent(reading('PURCHASE_ORDER'), '')).toEqual({ kind: 'draft', action: 'purchase_order' });
    expect(photoIntent(reading('PRODUCT_LIST'), '')).toEqual({ kind: 'draft', action: 'add_products' });
  });

  it('asks when a list could be either', () => {
    expect(photoIntent(reading('PRICE_LIST'), '')).toEqual({ kind: 'ask' });
  });

  it('does what the person said, whatever the paper looks like', () => {
    expect(photoIntent(reading('PRODUCT_LIST'), 'make a PO')).toEqual({ kind: 'draft', action: 'purchase_order' });
    expect(photoIntent(reading('STOCK_COUNT'), 'order these')).toEqual({ kind: 'draft', action: 'purchase_order' });
    expect(photoIntent(reading('PURCHASE_ORDER'), 'add these as new products')).toEqual({ kind: 'draft', action: 'add_products' });
    expect(photoIntent(reading('OTHER'), 'purchase order please')).toEqual({ kind: 'draft', action: 'purchase_order' });
    expect(photoIntent(reading('PRICE_LIST'), 'PO')).toEqual({ kind: 'draft', action: 'purchase_order' });
  });

  it('leaves questions and other papers to the chat model', () => {
    expect(photoIntent(reading('PURCHASE_ORDER'), 'what is the total?')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading('PRODUCT_LIST'), 'read this out')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading('SUPPLIER_BILL'), 'what is the total?')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading('EXPENSE_SLIP'), 'thanks')).toEqual({ kind: 'chat' });
  });

  it('has nothing to draft from a paper with no lines', () => {
    expect(photoIntent(reading('PURCHASE_ORDER', 0), 'make a PO')).toEqual({ kind: 'chat' });
  });
});

describe('the products-or-PO buttons', () => {
  it('carry the reading number and read back to the same choice', () => {
    expect(choiceId(41, 'purchase_order')).toBe('reading 41 po');
    expect(parseChoice(choiceId(41, 'add_products'))).toEqual({ number: 41, action: 'add_products' });
    expect(parseChoice(' Reading #7 PO ')).toEqual({ number: 7, action: 'purchase_order' });
  });

  it('are not mistaken for ordinary words', () => {
    expect(parseChoice('make a po')).toBeNull();
    expect(parseChoice('reading 41')).toBeNull();
    expect(parseChoice('reading 41 po please')).toBeNull();
  });
});
