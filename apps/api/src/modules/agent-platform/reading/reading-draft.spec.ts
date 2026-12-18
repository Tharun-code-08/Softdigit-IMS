import { parseItemLines } from '../flows/item-lines';
import { parseCorrections } from './draft-corrections';
import { DraftEditError, applyDraftEdits, buildReadingDraft, draftBlockers, draftSummary, draftTotal, parseDraftEdits, slipFields, type ReadingDraft } from './reading-draft';
import type { MatchedLine, MatchedReading } from './reading.types';

const shop = { id: 'shop-1', number: 'S1', name: 'Main shop' };

function line(index: number, over: Partial<MatchedLine> & { productId?: string | null; label?: string | null } = {}): MatchedLine {
  const { productId = null, label = null, ...rest } = over;
  return {
    index,
    written: `item ${index}`,
    english: `Item ${index}`,
    code: null,
    quantity: 10,
    unit: 'bag',
    rate: 100,
    amount: null,
    mrp: null,
    crossedOut: false,
    note: null,
    unclear: [],
    match: { productId, label, code: null, uom: null, score: productId ? 1 : 0, method: productId ? 'name' : 'none', suggestions: [] },
    issues: [],
    ...rest,
  };
}

function reading(lines: MatchedLine[], over: Partial<MatchedReading> = {}): MatchedReading {
  return {
    kind: 'PURCHASE_ORDER',
    language: 'en',
    legibility: 'clear',
    party: { name: 'Ravi Traders', phone: null, gstin: null, role: 'supplier' },
    date: null,
    reference: null,
    total: null,
    lines,
    transcript: '',
    notes: null,
    truncated: false,
    supplier: { id: 'sup-1', label: 'Ravi Traders', score: 1, suggestions: [] },
    customer: null,
    ...over,
  };
}

const catalog = new Map([['p-sugar', { purchasePrice: 42, uom: 'kg' }]]);
const base = { readingNumber: 7, shop, today: '2026-12-10', catalog, canCreateProducts: true };

describe('an unused stock return draft', () => {
  const matched = reading(
    [
      line(1, { english: 'Rice', productId: 'p-rice', label: 'Rice (RICE)', quantity: 400, unit: 'g', rate: null, note: 'G | GI-00012' }),
      line(2, { english: 'Bolt', productId: 'p-bolt', label: 'Bolt (BOLT)', quantity: 5, unit: 'pcs', rate: null, note: 'damaged' }),
      line(3, { english: 'Tea', productId: 'p-tea', label: 'Tea (TEA)', quantity: 1, unit: 'kg', rate: null, note: null }),
    ],
    { kind: 'STOCK_RETURN', party: null, supplier: null },
  );
  const make = () => buildReadingDraft({ ...base, action: 'gi_return', matched, catalog: new Map() });

  it('reads each line\'s condition and goods issue off the slip, and asks only where the slip says nothing', () => {
    const draft = make();
    expect(draft.lines.map((l) => [l.condition, l.giRef])).toEqual([['GOOD', 'GI-00012'], ['DAMAGED', null], [null, null]]);
    expect(draftBlockers(draft)).toHaveLength(1);
    expect(draftBlockers(draft)[0]!.text).toContain('Line 3 (Tea)');
    expect(draftBlockers(draft)[0]!.text).toContain('good, opened, damaged or expired');
  });

  it('the person says the condition, or which issue, in plain words', () => {
    const fixed = applyDraftEdits(make(), [{ op: 'set', line: 3, field: 'condition', value: 'expired' }, { op: 'set', line: 2, field: 'giRef', value: 'GI-7' }], '2026-12-10');
    expect(fixed.lines.map((l) => l.condition)).toEqual(['GOOD', 'DAMAGED', 'EXPIRED']);
    expect(fixed.lines[1]!.giRef).toBe('GI-7');
    expect(draftBlockers(fixed)).toEqual([]);
    expect(() => applyDraftEdits(make(), [{ op: 'set', line: 1, field: 'condition', value: 'sticky' }], '2026-12-10')).toThrow(DraftEditError);
  });

  it('says what 400 g is, that damaged stock goes to damaged stock, and what the shelf becomes', () => {
    const draft = applyDraftEdits(make(), [{ op: 'set', line: 3, field: 'condition', value: 'good' }], '2026-12-10');
    draft.lines[0]!.back = { quantity: 0.4, unit: 'KG', outstanding: 1.6, after: 1.6 };
    draft.lines[1]!.back = { quantity: 5, unit: 'pcs', outstanding: 5, after: null };
    const text = draftSummary(draft);
    expect(text).toContain('Unused stock return draft');
    expect(text).toContain('Rice (RICE) — 400 g = 0.4 KG, good (stock becomes 1.6 KG), on GI-00012');
    expect(text).toContain('Bolt (BOLT) — 5 pcs, damaged (to damaged stock, not sellable)');
    expect(text).toContain('Reply *approve* to post this return');
  });

  it('slipFields takes the code and the issue number in any order, and the header number when it is a GI', () => {
    expect(slipFields('D | GI-12', null)).toEqual({ condition: 'DAMAGED', giRef: 'GI-12' });
    expect(slipFields('GI 5, opened but usable', null)).toEqual({ condition: 'OPENED', giRef: 'GI 5' });
    expect(slipFields('E', 'GI-00099')).toEqual({ condition: 'EXPIRED', giRef: 'GI-00099' });
    expect(slipFields(null, 'INV-4')).toEqual({ condition: null, giRef: null });
  });
});

describe('a goods issue draft from a GI slip', () => {
  const matched = reading(
    [
      line(1, { english: 'Rice', productId: 'p-rice', label: 'Rice (RICE)', quantity: 400, unit: 'g', rate: null }),
      line(2, { english: 'Bolt', productId: 'p-bolt', label: 'Bolt (BOLT)', quantity: 5, unit: 'pcs', rate: null }),
    ],
    { kind: 'GOODS_ISSUE', party: null, supplier: null },
  );
  const asks = [{ field: 'reason' as const, label: 'Purpose', question: 'What is this goods issue for?', none: '-', options: [{ id: 'Production', label: 'Production' }, { id: 'Damage', label: 'Damage' }], chosen: null }];
  const make = () => buildReadingDraft({ ...base, action: 'goods_issue', matched, asks, catalog: new Map() });

  it('keeps the unit as written, takes no prices, and waits for the purpose', () => {
    const draft = make();
    expect(draft.lines.map((l) => [l.quantity, l.unit, l.rate])).toEqual([[400, 'g', null], [5, 'pcs', null]]);
    expect(draftBlockers(draft).map((b) => b.text).join(' ')).toContain('What is this goods issue for?');
    const chosen = applyDraftEdits(draft, [{ op: 'header', field: 'reason', value: 'Production' }], '2026-12-10');
    expect(draftBlockers(chosen)).toEqual([]);
  });

  it('says what 400 g is in the product unit and what is left: 2 kg on hand leaves 1.6 kg', () => {
    const draft = applyDraftEdits(make(), [{ op: 'header', field: 'reason', value: 'Production' }], '2026-12-10');
    draft.lines[0]!.issue = { quantity: 0.4, unit: 'KG', left: 1.6 };
    draft.lines[1]!.issue = { quantity: 5, unit: 'pcs', left: 95 };
    const text = draftSummary(draft);
    expect(text).toContain('Goods issue draft');
    expect(text).toContain('Warehouse: Main shop');
    expect(text).toContain('Purpose: Production');
    expect(text).toContain('Rice (RICE) — 400 g = 0.4 KG (1.6 KG left)');
    expect(text).toContain('Bolt (BOLT) — 5 pcs (95 pcs left)');
    expect(text).toContain('the stock goes down at once');
  });

  it('refuses to be approved while a line is more than the warehouse holds', () => {
    const draft = applyDraftEdits(make(), [{ op: 'header', field: 'reason', value: 'Production' }], '2026-12-10');
    draft.lines[0]!.problem = 'only 0.3 KG in stock here, so 0.4 KG cannot be issued';
    expect(draftBlockers(draft).map((b) => b.text).join(' ')).toContain('only 0.3 KG in stock');
  });
});

describe('a purchase order draft from a reading', () => {
  const matched = reading([
    line(1, { english: 'Sugar 50kg', productId: 'p-sugar', label: 'Sugar 50kg (SUG-1)', quantity: 10, rate: 1200 }),
    line(2, { english: 'Tea 250g', quantity: 20, rate: 70 }),
    line(3, { english: 'Old stock', crossedOut: true }),
  ]);

  it('takes the figures from the paper, not from the chat model, and leaves out crossed-out lines', () => {
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched });
    expect(draft.lines.map((l) => [l.index, l.quantity, l.rate, l.removed])).toEqual([[1, 10, 1200, false], [2, 20, 70, false], [3, 10, 100, true]]);
    expect(draft.supplier).toEqual({ id: 'sup-1', name: 'Ravi Traders' });
    expect(draftTotal(draft)).toBe(10 * 1200 + 20 * 70);
  });

  it('blocks approval for a product that is not in the shop until it is added or picked', () => {
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched });
    const blockers = draftBlockers(draft);
    expect(blockers.map((b) => b.line)).toContain(2);
    expect(blockers.find((b) => b.line === 2)?.text).toMatch(/not in your products/);
    expect(draftSummary(draft)).toContain('Fix these before approving');
  });

  it('adds the unknown products with the order when told to, and then needs their selling price', () => {
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched, addNewProducts: true });
    expect(draft.requires).toEqual(['product:write']);
    expect(draftBlockers(draft).map((b) => b.text).join(' ')).toMatch(/selling price/);
    const fixed = applyDraftEdits(draft, [{ op: 'selling_price_same_as_purchase' }], base.today);
    expect(draftBlockers(fixed)).toEqual([]);
    expect(fixed.lines[1]).toMatchObject({ isNew: true, sellingPrice: 70 });
    expect(draftSummary(fixed)).toContain('Reply *approve*');
  });

  it('does not offer to create products for a person who may not', () => {
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched, addNewProducts: true, canCreateProducts: false });
    expect(draft.lines[1]!.isNew).toBe(false);
    expect(draft.requires).toEqual([]);
  });

  it("fills a missing rate from the product's own price and says so", () => {
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([line(1, { productId: 'p-sugar', label: 'Sugar', rate: null })]) });
    expect(draft.lines[0]).toMatchObject({ rate: 42, rateFromCatalog: true });
    expect(draftSummary(draft)).toContain('(your price)');
  });

  it('blocks on what the reading was not sure of until the person fixes or confirms the line', () => {
    const unsure = reading([
      line(1, {
        productId: 'p-sugar',
        label: 'Sugar',
        quantity: 10,
        issues: [{ code: 'unclear', fields: ['quantity'] }],
      }),
      line(2, { productId: 'p-sugar', label: 'Sugar', quantity: 5, rate: 10, amount: 80, issues: [{ code: 'amount_mismatch', expected: 50, written: 80 }] }),
    ]);
    const draft = buildReadingDraft({ ...base, action: 'purchase_order', matched: unsure });
    expect(draftBlockers(draft)).toHaveLength(2);
    expect(draftBlockers(draft)[0]!.text).toContain('(read 10)');
    const typed = applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'quantity', value: 12 }, { op: 'confirm', line: 2 }], base.today);
    expect(draftBlockers(typed)).toEqual([]);
    expect(typed.version).toBe(draft.version + 1);
  });
});

describe('an add-products draft from a reading', () => {
  const list = reading(
    [line(1, { english: 'Parle-G 100g', rate: 10, quantity: null }), line(2, { english: 'Sugar', productId: 'p-sugar', label: 'Sugar 50kg', rate: 44 }), line(3, { english: 'Biscuit', rate: null, quantity: null })],
    { kind: 'PRODUCT_LIST', supplier: null },
  );

  it('reads a product list price as the selling price, creates only what is new and needs a price for the rest', () => {
    const draft = buildReadingDraft({ ...base, action: 'add_products', matched: list });
    expect(draft.lines[0]).toMatchObject({ isNew: true, sellingPrice: 10, rate: null });
    expect(draft.lines[1]).toMatchObject({ isNew: false, productId: 'p-sugar' });
    expect(draftBlockers(draft).map((b) => b.line)).toEqual([3]);
    expect(draftSummary(draft)).toContain('already in your products');
  });

  it('reads the price on a bill as the buying price when asked', () => {
    const draft = buildReadingDraft({ ...base, action: 'add_products', matched: list, priceIs: 'purchase' });
    expect(draft.lines[0]).toMatchObject({ rate: 10, sellingPrice: null });
    const same = applyDraftEdits(draft, [{ op: 'selling_price_same_as_purchase' }], base.today);
    expect(same.lines[0]!.sellingPrice).toBe(10);
  });
});

describe('editing a draft', () => {
  const draft: ReadingDraft = buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([line(1, { productId: 'p-sugar', label: 'Sugar' }), line(2, { productId: 'p-sugar', label: 'Sugar' })]) });

  it('changes, removes and restores lines, and raises the version each time', () => {
    const a = applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'quantity', value: 3 }, { op: 'remove', line: 2 }], base.today);
    expect(a.lines.map((l) => [l.quantity, l.removed])).toEqual([[3, false], [10, true]]);
    expect(draftTotal(a)).toBe(300);
    const b = applyDraftEdits(a, [{ op: 'restore', line: 2 }], base.today);
    expect(b.version).toBe(3);
    expect(draft.lines[0]!.quantity).toBe(10); // the original is untouched
  });

  it('refuses a change that makes no sense, with a sentence the person can read', () => {
    expect(() => applyDraftEdits(draft, [{ op: 'set', line: 9, field: 'quantity', value: 1 }], base.today)).toThrow('There is no line 9');
    expect(() => applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'quantity', value: 0 }], base.today)).toThrow(DraftEditError);
    expect(() => applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'rate', value: -5 }], base.today)).toThrow(/rate must be/);
    expect(() => applyDraftEdits(draft, [{ op: 'header', field: 'date', value: '2027-01-01' }], base.today)).toThrow(/future/);
    expect(() => applyDraftEdits(draft, [], base.today)).toThrow(DraftEditError);
  });

  it('needs a supplier, and a typed one replaces the one on file', () => {
    const none = buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([line(1, { productId: 'p-sugar', label: 'Sugar' })], { party: null, supplier: null }) });
    expect(draftBlockers(none).map((b) => b.text)).toEqual(['Who is the supplier? The paper does not say.']);
    const named = applyDraftEdits(none, [{ op: 'header', field: 'supplier', value: ' Ravi Traders ' }], base.today);
    expect(draftBlockers(named)).toEqual([]);
    expect(named.supplier).toEqual({ id: null, name: 'Ravi Traders' });
  });

  it('accepts ₹ and commas in typed figures', () => {
    const a = applyDraftEdits(draft, [{ op: 'set', line: 1, field: 'rate', value: '₹1,250.50' }], base.today);
    expect(a.lines[0]!.rate).toBe(1250.5);
  });

  it('lets a person pick another product for a line and then it no longer needs adding', () => {
    const unmatched = buildReadingDraft({ ...base, action: 'purchase_order', matched: reading([line(1)]) });
    const picked = applyDraftEdits(unmatched, [{ op: 'use_product', line: 1, productId: 'p-sugar', label: 'Sugar 50kg' }], base.today);
    expect(draftBlockers(picked)).toEqual([]);
    expect(picked.lines[0]).toMatchObject({ productId: 'p-sugar', isNew: false });
  });
});

describe('edits from untrusted input', () => {
  it('lets only known shapes through', () => {
    expect(parseDraftEdits([{ op: 'set', line: 2, field: 'quantity', value: 4 }, { op: 'confirm' }])).toEqual([{ op: 'set', line: 2, field: 'quantity', value: 4 }, { op: 'confirm' }]);
    for (const bad of [null, [], 'x', [{ op: 'drop_table' }], [{ op: 'set', line: 1, field: 'productId', value: 1 }], [{ op: 'set', line: 'a', field: 'quantity', value: 1 }], [{ op: 'header', field: 'stockroom', value: 'x' }], [{ op: 'use_product', line: 1 }]]) {
      expect(() => parseDraftEdits(bad)).toThrow(DraftEditError);
    }
  });
});

describe('a list written in Tamil', () => {
  it('keeps the Tamil name of a new product, and its Tamil unit', () => {
    const { lines } = parseItemLines('அரிசி 5kg, 10 கிலோ, 450\nபருப்பு x 2 பாக்கெட் @ 90');
    expect(lines).toEqual([
      expect.objectContaining({ name: 'அரிசி 5kg', quantity: 10, unit: 'கிலோ', rate: 450 }),
      expect.objectContaining({ name: 'பருப்பு', quantity: 2, unit: 'பாக்கெட்', rate: 90 }),
    ]);
    expect(parseCorrections('3 qty 20 கிலோ', 'add_products')).toEqual([{ op: 'set', line: 3, field: 'quantity', value: 20 }, { op: 'set', line: 3, field: 'unit', value: 'கிலோ' }]);
  });
});

describe('a Tamil item on a photographed list', () => {
  const built = (action: 'add_products' | 'stocktake') =>
    buildReadingDraft({ action, matched: reading([line(1, { written: 'அரிசி 5kg', english: 'Rice 5kg' })]), readingNumber: 1, shop, today: '2026-12-17', catalog: new Map(), canCreateProducts: true });

  it('is added under its Tamil name', () => expect(built('add_products').lines[0]).toMatchObject({ name: 'அரிசி 5kg', isNew: true }));

  it('shows the words on the paper where only existing products can be used', () => expect(built('stocktake').lines[0]!.name).toBe('அரிசி 5kg'));
});
