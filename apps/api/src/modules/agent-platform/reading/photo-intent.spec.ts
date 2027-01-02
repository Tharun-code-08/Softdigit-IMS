import { PHOTO_CHOICES, choiceId, parseChoice, photoIntent, suggestedActions } from './photo-intent';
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

  it('never makes an order or products of a slip that says money was paid', () => {
    for (const caption of ['', 'payment for PO 12', 'add these', 'record this']) expect(photoIntent(reading('PAYMENT_NOTE'), caption)).toEqual({ kind: 'chat' });
  });

  it('has nothing to draft from a paper with no lines', () => {
    expect(photoIntent(reading('PURCHASE_ORDER', 0), 'make a PO')).toEqual({ kind: 'chat' });
  });
});

describe('goods issue and the what-is-this menu', () => {
  it('makes a goods issue from a GI slip, or when the person says GI, whatever the paper looks like', () => {
    expect(photoIntent(reading('GOODS_ISSUE'), '')).toEqual({ kind: 'draft', action: 'goods_issue' });
    expect(photoIntent(reading('OTHER'), 'GI')).toEqual({ kind: 'draft', action: 'goods_issue' });
    expect(photoIntent(reading('STOCK_COUNT'), 'goods issue for production')).toEqual({ kind: 'draft', action: 'goods_issue' });
    expect(photoIntent(reading('GOODS_ISSUE'), 'what is the total?')).toEqual({ kind: 'chat' });
  });

  it('asks what a list is when the paper does not say, but not when the person did or asked a question', () => {
    expect(photoIntent(reading('OTHER'), '')).toEqual({ kind: 'ask' });
    expect(photoIntent(reading('RETURN_NOTE'), '')).toEqual({ kind: 'ask' });
    expect(photoIntent(reading('OTHER'), 'what is this?')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading('OTHER', 0), '')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading('EXPENSE_SLIP'), '')).toEqual({ kind: 'chat' });
  });

  it('suggests the papers a return or a delivery note is likely to be', () => {
    expect(suggestedActions('RETURN_NOTE')).toEqual(['gi_return', 'customer_return', 'supplier_return']);
    expect(suggestedActions('OTHER')).toEqual([]);
  });

  it('reads every row of the menu back to its paper, for this reading only', () => {
    for (const c of PHOTO_CHOICES) {
      expect(parseChoice(choiceId(9, c.action))).toEqual({ number: 9, action: c.action });
      expect(c.title.length).toBeLessThanOrEqual(24);
      expect(c.description.length).toBeLessThanOrEqual(72);
    }
    expect(parseChoice('reading 9 gi')).toEqual({ number: 9, action: 'goods_issue' });
    expect(parseChoice('reading 9 gr')).toEqual({ number: 9, action: 'supplier_bill' });
    expect(parseChoice('reading 9 xx')).toBeNull();
  });
});

describe('unused stock returns', () => {
  it('makes one from a return slip, or from the words, but not from a customer\'s or a supplier\'s return', () => {
    expect(photoIntent(reading('STOCK_RETURN'), '')).toEqual({ kind: 'draft', action: 'gi_return' });
    for (const said of ['unused stock return', 'return the extra stock', 'GI return', 'return them to the warehouse', 'leftover return']) {
      expect(photoIntent(reading('OTHER'), said)).toEqual({ kind: 'draft', action: 'gi_return' });
    }
    expect(photoIntent({ ...reading('OTHER'), party: { name: 'Ravi', phone: null, gstin: null, role: 'supplier' } }, 'supplier return')).toEqual({ kind: 'draft', action: 'supplier_return' });
    expect(photoIntent(reading('STOCK_RETURN'), 'how much is returned?')).toEqual({ kind: 'chat' });
  });

  it('is a row of the menu, after the papers a return slip could be mistaken for', () => {
    expect(PHOTO_CHOICES.some((c) => c.action === 'gi_return' && c.title === 'Unused stock return')).toBe(true);
    expect(PHOTO_CHOICES.length).toBeLessThanOrEqual(10);
    expect(parseChoice('reading 3 gir')).toEqual({ number: 3, action: 'gi_return' });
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
