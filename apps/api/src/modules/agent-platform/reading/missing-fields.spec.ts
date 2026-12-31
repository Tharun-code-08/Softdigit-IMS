import { ADD_NEW, editsForAnswers, KEEP, LEAVE_OUT, missingFields, type MissingField } from './missing-fields';
import { applyDraftEdits, buildReadingDraft, draftBlockers, type DraftAction, type ReadingDraft } from './reading-draft';
import type { MatchedLine, MatchedReading, ReadingKind } from './reading.types';

const shop = { id: 'shop-1', number: 'S1', name: 'Main shop' };
const TODAY = '2026-12-17';
type LineOver = Partial<MatchedLine> & { productId?: string | null; suggestions?: Array<{ id: string; label: string }> };
const line = (index: number, over: LineOver = {}): MatchedLine => {
  const { productId = `p${index}`, suggestions = [], ...rest } = over;
  return {
    index, written: `item ${index}`, english: `Item ${index}`, code: null, quantity: 2, unit: 'pcs', rate: 50, amount: null, mrp: null, crossedOut: false, note: null, unclear: [],
    match: { productId, label: productId ? `Item ${index}` : null, code: null, uom: null, score: productId ? 1 : 0, method: productId ? 'name' : 'none', suggestions: suggestions.map((s) => ({ id: s.id, label: s.label, score: 0.6 })) as never },
    issues: [],
    ...rest,
  };
};
const reading = (kind: ReadingKind, lines: MatchedLine[], over: Partial<MatchedReading> = {}): MatchedReading => ({
  kind, language: 'en', legibility: 'clear', party: { name: 'Kumar Stores', phone: null, gstin: null, role: 'customer' }, date: null, reference: null, total: null,
  lines, transcript: '', notes: null, truncated: false, supplier: null, customer: null, ...over,
});
const catalog = new Map(Array.from({ length: 9 }, (_, i) => [`p${i + 1}`, { purchasePrice: 40, sellingPrice: 55, uom: 'pcs' }]));
const draft = (action: DraftAction, kind: ReadingKind, lines: MatchedLine[], over: Partial<MatchedReading> = {}, extra: Partial<Parameters<typeof buildReadingDraft>[0]> = {}): ReadingDraft =>
  buildReadingDraft({ action, matched: reading(kind, lines, over), readingNumber: 3, shop, today: TODAY, catalog, canCreateProducts: true, ...extra });

/** Fills every field with a valid answer, as a person would. */
function answerAll(fields: MissingField[]): string[] {
  return fields.map((f) => {
    if (f.kind === 'party') return f.side === 'customer' ? 'Kumar Stores' : 'Anand Foods';
    if (f.kind === 'ask') return f.options[0]!.id;
    if (f.kind === 'figure') return f.current !== null ? String(f.current) : '5';
    if (f.kind === 'product') return f.choices[0]?.id ?? (f.allowNew ? ADD_NEW : LEAVE_OUT);
    if (f.kind === 'leave_out') return LEAVE_OUT;
    if (f.kind === 'condition') return 'GOOD';
    return 'Basmati rice 5kg';
  });
}

/** After the edits, what annotate would do with a party name that is on file (the pure draft cannot look it up). */
function asOnFile(d: ReadingDraft): ReadingDraft {
  if (d.customer?.name && !d.customer.id) d.customer.id = 'cust-1';
  if (d.supplier.name && !d.supplier.id) d.supplier.id = 'sup-1';
  return d;
}

/** Fills the form, as many rounds as it takes (a product added as new asks its selling price next), at most three. */
const fillAndCheck = (d: ReadingDraft) => {
  let next = d;
  let rounds = 0;
  for (; rounds < 3; rounds += 1) {
    const fields = missingFields(next, { canCreateProducts: true });
    if (!fields.length) break;
    const { edits, problems } = editsForAnswers(fields, answerAll(fields));
    expect(problems).toEqual([]);
    if (!edits.length) break;
    next = asOnFile(applyDraftEdits(next, edits, TODAY));
  }
  return { next, rounds, blockers: draftBlockers(next) };
};

describe('missingFields: returned stock asks the condition, per line', () => {
  const slip = () => draft('gi_return', 'STOCK_RETURN', [line(1, { note: 'G' }), line(2, { note: null }), line(3, { note: 'damaged | GI-5' }), line(4, { note: null })], { party: null });

  it('asks only for the lines whose condition the slip left out, with the four things it can be', () => {
    const d = applyDraftEdits(slip(), [{ op: 'remove', line: 4 }], TODAY);
    const fields = missingFields(d, { canCreateProducts: false });
    expect(fields).toEqual([{ kind: 'condition', line: 2, name: 'Item 2', why: 'what condition did it come back in?' }]);
    expect(draftBlockers(d).map((b) => b.line)).toEqual([2]);
  });

  it('GOOD, OPENED, DAMAGED and EXPIRED are the answers; anything else is refused with the line it is about', () => {
    const fields = missingFields(slip(), { canCreateProducts: false });
    expect(fields.map((f) => f.kind)).toEqual(['condition', 'condition']);
    expect(editsForAnswers(fields, ['DAMAGED', 'EXPIRED']).edits).toEqual([{ op: 'set', line: 2, field: 'condition', value: 'DAMAGED' }, { op: 'set', line: 4, field: 'condition', value: 'EXPIRED' }]);
    expect(editsForAnswers(fields, ['MAYBE', 'GOOD']).problems).toEqual([expect.stringContaining('Line 2')]);
  });

  it('one filled-in form leaves nothing blocking', () => {
    const { blockers } = fillAndCheck(slip());
    expect(blockers).toEqual([]);
  });
});

describe('missingFields: one field per thing the person can fill, nothing else', () => {
  it('a complete draft needs nothing', () => {
    const d = draft('purchase_order', 'PURCHASE_ORDER', [line(1), line(2)], { party: { name: 'Anand Foods', phone: null, gstin: null, role: 'supplier' } });
    expect(draftBlockers(d)).toEqual([]);
    expect(missingFields(d, { canCreateProducts: true })).toEqual([]);
  });

  it('a purchase order: the supplier, a quantity, a rate, an unknown product (pick, new, or leave out), a new product’s selling price', () => {
    const d = draft('purchase_order', 'PURCHASE_ORDER', [
      line(1, { quantity: null }),
      line(2, { productId: null, english: 'Rce 5kg', suggestions: [{ id: 'p7', label: 'Rice 5kg' }] }),
      line(3, { productId: 'p20', rate: null }),
    ], { party: null });
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields.map((f) => [f.kind, 'line' in f ? f.line : null, 'field' in f ? f.field : null])).toEqual([
      ['party', null, null], ['figure', 1, 'quantity'], ['product', 2, null], ['figure', 3, 'rate'],
    ]);
    expect(fields[2]).toMatchObject({ kind: 'product', choices: [{ id: 'p7', label: 'Rice 5kg' }], allowNew: true });
    expect(missingFields(d, { canCreateProducts: false })[2]).toMatchObject({ allowNew: false });
    expect(fillAndCheck(d).blockers).toEqual([]);
  });

  it('a product added as new on a purchase order then needs its selling price, asked on the next round', () => {
    const d = draft('purchase_order', 'PURCHASE_ORDER', [line(1, { productId: null, english: 'New thing' })], { party: { name: 'Anand', phone: null, gstin: null, role: 'supplier' } });
    const first = missingFields(d, { canCreateProducts: true });
    expect(first).toEqual([expect.objectContaining({ kind: 'product', line: 1, allowNew: true })]);
    const { edits } = editsForAnswers(first, [ADD_NEW]);
    const next = applyDraftEdits(d, edits, TODAY);
    expect(missingFields(next, { canCreateProducts: true })).toEqual([expect.objectContaining({ kind: 'figure', line: 1, field: 'sellingPrice' })]);
    expect(fillAndCheck(next).blockers.filter((b) => !/where|location|store/i.test(b.text))).toEqual([]);
  });

  it('a sales order: the customer, a quantity, a price, an unknown product (pick, add when allowed, or leave out)', () => {
    const d = draft('sales_order', 'SALES_ORDER', [line(1, { quantity: null }), line(2, { productId: null, suggestions: [] })], { party: null });
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields.map((f) => f.kind)).toEqual(['party', 'figure', 'product']);
    expect(fields[2]).toMatchObject({ allowNew: true, choices: [] });
    expect(missingFields(d, { canCreateProducts: false })[2]).toMatchObject({ allowNew: false });
    expect(fillAndCheck(d).blockers).toEqual([]);
  });

  it('a stock count: the counted quantity, where 0 is a real count', () => {
    const d = draft('stocktake', 'STOCK_COUNT', [line(1, { quantity: null })], { party: null });
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields).toEqual([expect.objectContaining({ kind: 'figure', field: 'quantity', allowZero: true, why: 'the counted quantity is missing' })]);
    const { edits, problems } = editsForAnswers(fields, ['0']);
    expect(problems).toEqual([]);
    expect(draftBlockers(applyDraftEdits(d, edits, TODAY))).toEqual([]);
  });

  it('a customer return with no customer on file asks the customer first, and nothing that depends on them yet', () => {
    const d = draft('customer_return', 'RETURN_NOTE', [line(1, { productId: 'p20', rate: null })], { party: null });
    d.asks = [{ field: 'document', label: 'Invoice', question: 'Which invoice is this against?', none: 'none', options: [{ id: 'inv-1', label: 'INV-1' }], chosen: null }];
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields.map((f) => f.kind)).toEqual(['party', 'figure']);
    expect(fields[0]).toMatchObject({ side: 'customer', newAllowed: false });
    d.customer = { id: 'cust-1', name: 'Kumar Stores', phone: null, gstin: null };
    expect(missingFields(d, { canCreateProducts: true }).map((f) => f.kind)).toEqual(['ask', 'figure']);
    expect(fillAndCheck(d).blockers).toEqual([]);
  });

  it('a party named on the paper but not on file is asked, showing the name read', () => {
    const d = draft('supplier_return', 'RETURN_NOTE', [line(1)], { party: { name: 'Anad Fods', phone: null, gstin: null, role: 'supplier' } });
    expect(missingFields(d, { canCreateProducts: true })[0]).toMatchObject({ kind: 'party', side: 'supplier', current: 'Anad Fods', newAllowed: false, why: expect.stringContaining('“Anad Fods” is not one of your suppliers') });
  });

  it('a price change asks the new price; new products ask their selling price', () => {
    const pc = draft('price_change', 'PRICE_LIST', [line(1, { rate: null })], { party: null });
    pc.lines[0]!.sellingPrice = null;
    expect(missingFields(pc, { canCreateProducts: true })).toEqual([expect.objectContaining({ kind: 'figure', field: 'sellingPrice', why: 'the new price is missing' })]);
    const ap = draft('add_products', 'PRODUCT_LIST', [line(1, { productId: null, rate: null })], { party: null });
    expect(missingFields(ap, { canCreateProducts: true }).map((f) => [f.kind, 'field' in f ? f.field : null])).toContainEqual(['figure', 'sellingPrice']);
  });

  it('a line that cannot go on (inactive, a repeat of another line) can only be left out', () => {
    const d = draft('stocktake', 'STOCK_COUNT', [line(1), line(2, { productId: 'p1' }), line(3)], { party: null });
    d.lines[2]!.problem = 'no longer active: leave it out';
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields).toEqual([
      expect.objectContaining({ kind: 'leave_out', line: 2, why: 'the same product as line 1' }),
      expect.objectContaining({ kind: 'leave_out', line: 3, why: 'no longer active: leave it out' }),
    ]);
    expect(fillAndCheck(d).blockers).toEqual([]);
    // Keeping it leaves the draft blocked, as it should.
    const { edits } = editsForAnswers(fields, [KEEP, KEEP]);
    expect(edits).toEqual([]);
  });

  it('what the reading was unsure of is asked with what it read, to confirm or correct, and only once', () => {
    const d = draft('purchase_order', 'PURCHASE_ORDER', [line(1, { quantity: null, issues: [{ code: 'unclear', fields: ['quantity', 'name'] }] as never })], { party: { name: 'Anand', phone: null, gstin: null, role: 'supplier' } });
    const fields = missingFields(d, { canCreateProducts: true });
    expect(fields.filter((f) => f.kind === 'figure' && f.field === 'quantity')).toHaveLength(1);
    expect(fields.map((f) => f.kind)).toEqual(['name', 'figure']);
    expect(fillAndCheck(d).blockers).toEqual([]);
  });

  it('a choice with nothing to choose from, and a draft-wide problem, are left to the summary: no field can fix them', () => {
    const d = draft('stocktake', 'STOCK_COUNT', [line(1)], { party: null });
    d.asks = [{ field: 'approver', label: 'Approver', question: 'Who should approve this count?', none: 'No one else can approve', options: [], chosen: null }];
    expect(draftBlockers(d).length).toBeGreaterThan(0);
    expect(missingFields(d, { canCreateProducts: true })).toEqual([]);
  });

  it('on many drafts at once: filling every field leaves nothing a field could have fixed', () => {
    const kinds: Array<[DraftAction, ReadingKind]> = [['purchase_order', 'PURCHASE_ORDER'], ['sales_order', 'SALES_ORDER'], ['quotation', 'QUOTATION_REQUEST'], ['stocktake', 'STOCK_COUNT'], ['opening_stock', 'OPENING_STOCK'], ['customer_return', 'RETURN_NOTE'], ['supplier_return', 'RETURN_NOTE'], ['delivery_note', 'DELIVERY_NOTE'], ['supplier_bill', 'SUPPLIER_BILL']];
    for (const [action, kind] of kinds) {
      const d = draft(action, kind, [line(1, { quantity: null }), line(2, { productId: null, suggestions: [{ id: 'p8', label: 'Item 8' }] }), line(3, { productId: 'p20', rate: null }), line(4, { productId: 'p1' })], { party: null });
      const { blockers } = fillAndCheck(d);
      expect({ action, blockers }).toEqual({ action, blockers: [] });
    }
  });
});

describe('editsForAnswers', () => {
  const fields: MissingField[] = [
    { kind: 'figure', line: 1, name: 'Sugar', field: 'quantity', current: null, allowZero: false, why: '' },
    { kind: 'figure', line: 2, name: 'Salt', field: 'quantity', current: null, allowZero: true, why: '' },
    { kind: 'product', line: 3, name: 'Rce', choices: [{ id: 'p7', label: 'Rice' }], allowNew: false, why: '' },
    { kind: 'ask', field: 'document', label: 'Invoice', question: '?', options: [{ id: 'inv-1', label: 'INV-1' }] },
    { kind: 'party', side: 'customer', current: null, newAllowed: true, why: '' },
  ];

  it('turns good answers into the named edits the chat makes', () => {
    expect(editsForAnswers(fields, ['1,250.5', '0', 'p7', 'inv-1', 'Kumar Stores'])).toEqual({
      problems: [],
      edits: [
        { op: 'set', line: 1, field: 'quantity', value: 1250.5 },
        { op: 'set', line: 2, field: 'quantity', value: 0 },
        { op: 'use_product', line: 3, productId: 'p7', label: 'Rice' },
        { op: 'header', field: 'document', value: 'inv-1' },
        { op: 'header', field: 'customer', value: 'Kumar Stores' },
      ],
    });
  });

  it('says every problem, by line, and never trusts a choice that was not offered', () => {
    const out = editsForAnswers(fields, ['0', 'lots', 'p-other', 'inv-9', '']);
    expect(out.problems).toEqual([
      'Line 1 (Sugar): give the quantity as a number above zero.',
      'Line 2 (Salt): give the quantity as a number.',
      'Line 3 (Rce): choose a product from the list, or leave it out.',
      'Choose the invoice from the list.',
      'Choose the customer.',
    ]);
  });

  it('a new product only where allowed; leave out always', () => {
    const product: MissingField = { kind: 'product', line: 3, name: 'Rce', choices: [], allowNew: false, why: '' };
    expect(editsForAnswers([product], [ADD_NEW]).problems).toHaveLength(1);
    expect(editsForAnswers([{ ...product, allowNew: true }], [ADD_NEW]).edits).toEqual([{ op: 'make_new', line: 3, value: true }]);
    expect(editsForAnswers([product], [LEAVE_OUT]).edits).toEqual([{ op: 'remove', line: 3 }]);
  });
});
