import { parseCorrections } from './draft-corrections';
import { photoIntent } from './photo-intent';
import { applyDraftEdits, buildReadingDraft, draftBlockers, draftSummary, draftView, type DraftAction, type DraftEdit } from './reading-draft';
import type { MatchedLine, MatchedReading, ReadingKind } from './reading.types';

const shop = { id: 'shop-1', number: 'S1', name: 'Main shop' };
const line = (index: number, productId: string | null, rate: number | null): MatchedLine => ({
  index, written: `item ${index}`, english: `Item ${index}`, code: null, quantity: 2, unit: 'pcs', rate, amount: null, mrp: null, crossedOut: false, note: null, unclear: [],
  match: { productId, label: productId ? `Item ${index}` : null, code: null, uom: null, score: productId ? 1 : 0, method: productId ? 'name' : 'none', suggestions: [] }, issues: [],
});
const reading = (lines: MatchedLine[], kind: ReadingKind = 'SALES_ORDER', over: Partial<MatchedReading> = {}): MatchedReading => ({
  kind, language: 'en', legibility: 'clear', party: { name: 'Kumar Stores', phone: '9876543210', gstin: null, role: 'customer' }, date: null, reference: null, total: null,
  lines, transcript: '', notes: null, truncated: false, supplier: null, customer: null, ...over,
});
const catalog = new Map([['p1', { purchasePrice: 40, sellingPrice: 55, uom: 'pcs' }]]);
const base = { readingNumber: 3, shop, today: '2026-12-12', catalog, canCreateProducts: true };

describe('a sales order or quotation draft from a reading', () => {
  it('takes the price on the paper, else the selling price (never the purchase price)', () => {
    const draft = buildReadingDraft({ ...base, action: 'sales_order', matched: reading([line(1, 'p1', null), line(2, 'p1', 60)]) });
    expect(draft.lines.map((l) => [l.rate, l.rateFromCatalog])).toEqual([[55, true], [60, false]]);
    expect(draftBlockers(draft)).toEqual([]);
    expect(draftView(draft)).toMatchObject({ customer: 'Kumar Stores', customerOnFile: false, total: 230 });
    expect(draftSummary(draft)).toContain('Customer: Kumar Stores (new: added when you approve)');
    expect(draftSummary(draft)).toContain('Reply *approve* to create this sales order');
  });

  it('says what is in stock for each line of a sales order, and warns when the order asks for more', () => {
    const draft = buildReadingDraft({ ...base, action: 'sales_order', matched: reading([line(1, 'p1', 60), line(2, 'p1', 60), line(3, 'p1', 60), line(4, null, 60)]) });
    draft.lines[0]!.inStock = 5;
    draft.lines[1]!.inStock = 1.5;
    draft.lines[2]!.inStock = 0;
    const summary = draftSummary(draft);
    expect(summary).toContain('(in stock: 5)');
    expect(summary).toContain('⚠️ only 1.5 in stock');
    expect(summary).toContain('⚠️ none in stock');
    // A shortage is a note, not a blocker: an order may be taken ahead of stock.
    expect(draftBlockers(draft)).toEqual(expect.not.arrayContaining([expect.objectContaining({ text: expect.stringContaining('stock') })]));
    // Unread, or a product not in the shop: nothing is said.
    draft.lines[0]!.inStock = null;
    expect(draftSummary(draft).split('\n').filter((l) => l.startsWith('1.'))[0]).not.toContain('stock');
    expect(draftSummary(draft).split('\n').filter((l) => l.startsWith('4.'))[0]).not.toContain('stock');
  });

  it('a quotation, which holds no stock, says nothing about it', () => {
    const draft = buildReadingDraft({ ...base, action: 'quotation', matched: reading([line(1, 'p1', 60)], 'QUOTATION_REQUEST') });
    draft.lines[0]!.inStock = 0;
    expect(draftSummary(draft)).not.toContain('stock');
  });

  it('uses the customer on file', () => {
    const matched = reading([line(1, 'p1', 60)], 'QUOTATION_REQUEST', { customer: { id: 'c1', label: 'Kumar Stores Pvt', score: 1, suggestions: [] } });
    const draft = buildReadingDraft({ ...base, action: 'quotation', matched });
    expect(draft.customer).toMatchObject({ id: 'c1', name: 'Kumar Stores Pvt' });
    expect(draftSummary(draft)).toContain('Quotation draft');
  });

  it('sells a new product only when the person may add one, and says so', () => {
    expect(buildReadingDraft({ ...base, action: 'sales_order', addNewProducts: true, canCreateProducts: true, matched: reading([line(1, null, 60)]) })).toMatchObject({ lines: [{ isNew: true }], requires: ['product:write'] });
    const draft = buildReadingDraft({ ...base, action: 'sales_order', addNewProducts: true, canCreateProducts: false, matched: reading([line(1, null, 60)]) });
    expect(draft.lines[0]!.isNew).toBe(false);
    expect(draft.requires).toEqual([]);
    expect(draftBlockers(draft).map((b) => b.text).join()).toContain('leave it out');
  });

  it('needs a customer, and takes a change of customer as a new one', () => {
    const draft = buildReadingDraft({ ...base, action: 'sales_order', matched: reading([line(1, 'p1', 60)], 'SALES_ORDER', { party: null }) });
    expect(draftBlockers(draft).map((b) => b.text)).toContain('Who is the customer? The paper does not say.');
    const named = applyDraftEdits(draft, [{ op: 'header', field: 'customer', value: 'Selvi' }], '2026-12-12');
    expect(named.customer).toEqual({ id: null, name: 'Selvi', phone: null, gstin: null });
    expect(draftBlockers(named)).toEqual([]);
    expect(() => applyDraftEdits(named, [{ op: 'header', field: 'supplier', value: 'X' }], '2026-12-12')).toThrow(/customer/);
  });

  it('reads plain-word price changes as the line price', () => {
    expect(parseCorrections('1 selling 70', 'sales_order')).toEqual([{ op: 'set', line: 1, field: 'rate', value: 70 }]);
    expect(parseCorrections('customer Selvi', 'quotation')).toEqual([{ op: 'header', field: 'customer', value: 'Selvi' }]);
  });

  it('decides from the paper first: "order this" on a customer order does not buy it', () => {
    const order = reading([line(1, 'p1', 60)]);
    expect(photoIntent(order, '')).toEqual({ kind: 'draft', action: 'sales_order' });
    expect(photoIntent(order, 'order this')).toEqual({ kind: 'draft', action: 'sales_order' });
    expect(photoIntent(order, 'make a quotation')).toEqual({ kind: 'draft', action: 'quotation' });
    expect(photoIntent(order, 'make a PO')).toEqual({ kind: 'draft', action: 'purchase_order' });
    expect(photoIntent(reading([line(1, 'p1', 60)], 'QUOTATION_REQUEST'), '')).toEqual({ kind: 'draft', action: 'quotation' });
    expect(photoIntent(reading([line(1, 'p1', 60)], 'PRODUCT_LIST'), 'quote for these')).toEqual({ kind: 'draft', action: 'quotation' });
  });
});

describe('a stock count draft from a reading', () => {
  const approvers = [{ id: 'u2', label: 'Selvi' }, { id: 'u3', label: 'Kumar' }];
  const asks = () => [{ field: 'approver' as const, label: 'Approver', question: 'Who should approve this count?', none: 'No one else.', options: approvers, chosen: null }];
  const build = (lines: MatchedLine[]) => buildReadingDraft({ ...base, action: 'stocktake', asks: asks(), matched: reading(lines, 'STOCK_COUNT', { party: null }) });

  it('asks who approves it every time, and shows no prices', () => {
    const draft = build([line(1, 'p1', 60)]);
    expect(draft.asks![0]!.chosen).toBeNull();
    expect(draftBlockers(draft).map((b) => b.text)).toEqual(['Who should approve this count? Choose one: Selvi, Kumar']);
    expect(draftSummary(draft)).not.toContain('₹');
    const chosen = applyDraftEdits(draft, parseCorrections('approver selvi', 'stocktake') as never, '2026-12-12');
    expect(chosen.asks![0]!.chosen).toEqual({ id: 'u2', label: 'Selvi' });
    expect(draftBlockers(chosen)).toEqual([]);
    expect(draftSummary(chosen)).toContain('send it for approval');
    expect(() => applyDraftEdits(draft, [{ op: 'header', field: 'approver', value: 'Nobody' }], '2026-12-12')).toThrow(/Selvi, Kumar/);
  });

  it('takes a counted zero, and will not count an unknown or twice-listed product', () => {
    const draft = build([line(1, 'p1', null), line(2, 'p1', null), line(3, null, null)]);
    expect(applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'quantity', value: 0 }], '2026-12-12').lines[0]!.quantity).toBe(0);
    const texts = draftBlockers(draft).map((b) => b.text).join('\n');
    expect(texts).toContain('the same product as line 1');
    expect(texts).toContain('Line 3 (Item 3): not in your products: leave it out');
    expect(() => applyDraftEdits(draft, [{ op: 'add_new_products' }], '2026-12-12')).toThrow(/already in your shop/);
  });

  it('is what a count sheet becomes, unless the person asks for something else', () => {
    const sheet = reading([line(1, 'p1', null)], 'STOCK_COUNT');
    expect(photoIntent(sheet, '')).toEqual({ kind: 'draft', action: 'stocktake' });
    expect(photoIntent(sheet, 'how many in total?')).toEqual({ kind: 'chat' });
    expect(photoIntent(reading([line(1, 'p1', null)], 'PRODUCT_LIST'), 'stock count')).toEqual({ kind: 'draft', action: 'stocktake' });
  });
});

describe('opening stock and price change drafts from a reading', () => {
  it('replaces stock with the figure on the paper, and shows what is there now', () => {
    const draft = buildReadingDraft({ ...base, action: 'opening_stock', matched: reading([line(1, 'p1', 60)], 'OPENING_STOCK', { party: null }) });
    draft.lines[0]!.was = 12;
    expect(draftBlockers(draft)).toEqual([]);
    expect(draftSummary(draft)).toContain('now 12, becomes 2 pcs');
    expect(draftSummary(draft)).toContain('replace the stock');
    expect(applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'quantity', value: 0 }], '2026-12-12').lines[0]!.quantity).toBe(0);
  });

  it('takes the paper price as the new selling price, for products already in the shop', () => {
    const draft = buildReadingDraft({ ...base, action: 'price_change', matched: reading([line(1, 'p1', 60), line(2, null, 70)], 'PRICE_LIST', { party: null }) });
    draft.lines[0]!.was = 55;
    expect(draftSummary(draft)).toContain('now ₹55, becomes ₹60');
    expect(draftBlockers(draft).map((b) => b.text)).toEqual(['Line 2 (Item 2): not in your products: leave it out']);
    expect(parseCorrections('1 price 65', 'price_change')).toEqual([{ op: 'set', line: 1, field: 'sellingPrice', value: 65 }]);
  });

  it('knows which is meant', () => {
    expect(photoIntent(reading([line(1, 'p1', 60)], 'OPENING_STOCK'), '')).toEqual({ kind: 'draft', action: 'opening_stock' });
    expect(photoIntent(reading([line(1, 'p1', 60)], 'PRICE_LIST'), '')).toEqual({ kind: 'draft', action: 'price_change' });
    expect(photoIntent(reading([line(1, null, 60)], 'PRICE_LIST'), '')).toEqual({ kind: 'ask' });
    expect(photoIntent(reading([line(1, null, 60)], 'PRODUCT_LIST'), 'update prices')).toEqual({ kind: 'draft', action: 'price_change' });
  });
});

describe('notes made against a record', () => {
  it('knows which note it is, and leaves it to the assistant when the paper does not say whose it is', () => {
    const note = (kind: ReadingKind, role: 'customer' | 'supplier' | 'unknown') => reading([line(1, 'p1', 60)], kind, { party: { name: 'X', phone: null, gstin: null, role } });
    expect(photoIntent(note('RETURN_NOTE', 'customer'), '')).toEqual({ kind: 'draft', action: 'customer_return' });
    expect(photoIntent(note('RETURN_NOTE', 'supplier'), '')).toEqual({ kind: 'draft', action: 'supplier_return' });
    expect(photoIntent(note('RETURN_NOTE', 'unknown'), '')).toEqual({ kind: 'ask' });
    expect(photoIntent(note('DELIVERY_NOTE', 'customer'), '')).toEqual({ kind: 'draft', action: 'delivery_note' });
    expect(photoIntent(note('DELIVERY_NOTE', 'supplier'), '')).toEqual({ kind: 'ask' });
    expect(photoIntent(note('SUPPLIER_BILL', 'supplier'), '')).toEqual({ kind: 'draft', action: 'supplier_bill' });
  });

  it('names the shop it goes to, as every list that is about the goods of one shop', () => {
    const lineOf = (action: DraftAction, kind: ReadingKind) => draftSummary(buildReadingDraft({ ...base, action, matched: reading([line(1, 'p1', 60)], kind) })).split('\n').filter((l) => l.startsWith('Warehouse: '));
    for (const [action, kind] of [['supplier_bill', 'SUPPLIER_BILL'], ['delivery_note', 'DELIVERY_NOTE'], ['customer_return', 'RETURN_NOTE'], ['supplier_return', 'RETURN_NOTE'], ['stocktake', 'STOCK_COUNT']] as const) {
      expect({ action, lines: lineOf(action, kind) }).toEqual({ action, lines: [`Warehouse: ${base.shop.name}`] });
    }
    // A price is the same in every shop.
    expect(lineOf('price_change', 'PRICE_LIST')).toEqual([]);
  });

  it('needs the party on file before anything else', () => {
    const draft = buildReadingDraft({ ...base, action: 'delivery_note', matched: reading([line(1, 'p1', 60)], 'DELIVERY_NOTE') });
    expect(draftBlockers(draft).map((b) => b.text)).toEqual(['"Kumar Stores" is not one of your customers. Give the name as it is on file.']);
  });
});

describe('choosing in plain words, as on WhatsApp', () => {
  const bill = () =>
    buildReadingDraft({
      ...base,
      action: 'supplier_bill',
      asks: [
        { field: 'document', label: 'Goods receipt', question: 'Which?', none: '', options: [{ id: 'g1', label: 'GR-00012 (2026-12-10)' }, { id: 'g2', label: 'GR-00120 (2026-12-11)' }, { id: 'new', label: 'Receive these goods now (new goods receipt)' }], chosen: null },
        { field: 'location', label: 'Storage location', question: 'Where?', none: '', options: [{ id: 'l1', label: 'Main Store' }, { id: 'l2', label: 'Back room' }], chosen: null },
        { field: 'reason', label: 'Reason', question: 'Why?', none: '', options: [{ id: 'DAMAGED', label: 'Damaged' }, { id: 'EXCESS', label: 'Excess' }], chosen: null },
      ],
      matched: reading([line(1, 'p1', 60)], 'SUPPLIER_BILL'),
    });
  const say = (text: string) => applyDraftEdits(bill(), parseCorrections(text, 'supplier_bill') as DraftEdit[], '2026-12-12').asks!.map((a) => a.chosen?.id);

  it.each([
    ['receive now', 'new'],
    ['receive the goods', 'new'],
    ['receipt GR-12', 'g1'],
    ['receipt 120', 'g2'],
    ['against gr-00012', 'g1'],
  ])('"%s" picks the receipt', (text, id) => expect(say(text)[0]).toBe(id));

  it('picks a location and a reason by name', () => {
    expect(say('location back room')[1]).toBe('l2');
    expect(say('reason damaged')[2]).toBe('DAMAGED');
  });
});

describe('a product list and a purchase order', () => {
  const list = () => buildReadingDraft({ ...base, action: 'add_products', matched: reading([line(1, null, 60)], 'PRODUCT_LIST') });

  it('records quantities as opening stock only when asked', () => {
    expect(draftSummary(list())).toContain('not recorded as stock');
    const on = applyDraftEdits(list(), parseCorrections('record opening stock', 'add_products') as DraftEdit[], '2026-12-12');
    expect(on.openingStock).toBe(true);
    expect(draftSummary(on)).toContain('opening stock 2');
    expect(draftView(on).openingStock).toBe(true);
    expect(() => applyDraftEdits(buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([line(1, 'p1', 60)], 'PURCHASE_ORDER') }), [{ op: 'record_opening_stock', value: true }], '2026-12-12')).toThrow('product list');
  });

  it('asks the person to check a product picked from close names, until they pick one themselves', () => {
    const guessed = line(1, 'p1', 60);
    guessed.match.method = 'ai';
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([guessed], 'PURCHASE_ORDER') });
    expect(draftSummary(draft)).toContain('Closest matches, please check');
    const picked = applyDraftEdits(draft, [{ op: 'use_product', line: 1, productId: 'p2', label: 'Other' }], '2026-12-12');
    expect(draftSummary(picked)).not.toContain('Closest matches');
  });
});

