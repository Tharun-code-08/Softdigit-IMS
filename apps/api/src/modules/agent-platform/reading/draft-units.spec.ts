import { asShown, settleUnits, type ProductFacts } from './draft-units';
import { applyDraftEdits, draftBlockers, type DraftLine, type ReadingDraft } from './reading-draft';

const line = (extra: Partial<DraftLine>): DraftLine =>
  ({ index: 1, name: 'Sugar', written: 'Sugar', productId: 'kg', label: 'Sugar (S)', suggestions: [], isNew: false, unit: null, quantity: 1, rate: null, rateFromCatalog: false, sellingPrice: null, removed: false, removedWhy: null, doubts: [], ...extra }) as DraftLine;
const draft = (extra: Partial<DraftLine>) => ({ reading: true, version: 1, action: 'purchase_order', supplier: { id: 's', name: 'Kumar' }, lines: [line(extra)] }) as unknown as ReadingDraft;
const products = new Map<string, ProductFacts>([
  ['kg', { uom: 'KG', price: 45 }],
  ['pcs', { uom: 'pcs', price: 9 }],
  ['box', { uom: 'pcs', price: 10, units: [{ factor: 12, uom: { code: 'BOX' } }] }],
]);
const settled = (d: ReadingDraft) => {
  settleUnits(d, products);
  return d;
};
const edit = (d: ReadingDraft, ...edits: Parameters<typeof applyDraftEdits>[1]) => settled(applyDraftEdits(d, edits, '2026-12-31'));
const figures = (d: ReadingDraft) => [d.lines[0]!.quantity, d.lines[0]!.unit, d.lines[0]!.rate];

describe("a draft's lines in their products' units", () => {
  it('stays right however often the draft is worked out again', () => {
    const d = settled(settled(draft({ productId: 'pcs', quantity: 2, unit: 'dozen', rate: 96 })));
    expect(figures(d)).toEqual([24, 'pcs', 8]);
    expect(figures(settled(settled(draft({ productId: 'box', quantity: 2, unit: 'Box' }))))).toEqual([2, 'BOX', 120]);
  });
  it('changes the figure that was written, in chat, and the one shown, on the web', () => {
    const d = settled(draft({ quantity: 500, unit: 'g' }));
    expect(figures(d)).toEqual([0.5, 'KG', 45]);
    expect(figures(edit(d, { op: 'set', line: 1, field: 'quantity', value: 300 }))).toEqual([0.3, 'KG', 45]);
    expect(figures(edit(d, ...asShown(d, [{ op: 'set', line: 1, field: 'quantity', value: 0.6 }])))).toEqual([0.6, 'KG', 45]);
  });
  it('asks how many are in a box, and shares the price of the box over them', () => {
    const d = settled(draft({ productId: 'pcs', quantity: 2, unit: 'Box', rate: 120 }));
    expect(draftBlockers(d).map((b) => b.text).join()).toContain('how many pcs are in one Box?');
    expect(figures(edit(d, { op: 'set', line: 1, field: 'pack', value: 12 }))).toEqual([24, 'pcs', 10]);
  });
  it('keeps what the boxes cost when the number in one is corrected', () => {
    const twelve = edit(settled(draft({ productId: 'pcs', quantity: 2, unit: 'Box', rate: 120 })), { op: 'set', line: 1, field: 'pack', value: 12 });
    expect(figures(edit(twelve, { op: 'set', line: 1, field: 'pack', value: 10 }))).toEqual([20, 'pcs', 12]);
  });
  it('asks what the price was for when the quantity is given in another unit instead', () => {
    const d = settled(draft({ productId: 'pcs', quantity: 2, unit: 'Box', rate: 120 }));
    const other = edit(d, { op: 'set', line: 1, field: 'quantity', value: 24 }, { op: 'set', line: 1, field: 'unit', value: 'pcs' });
    expect(draftBlockers(other).map((b) => b.text).join()).toContain('the price of 1 pcs?');
    expect(draftBlockers(edit(other, { op: 'set', line: 1, field: 'rate', value: 10 }))).toEqual([]);
  });
  it('works a line out again for another product', () => {
    const d = settled(draft({ productId: 'pcs', quantity: 2, unit: 'dozen', rate: 96 }));
    expect(figures(edit(d, { op: 'use_product', line: 1, productId: 'box', label: 'Biscuit' }))).toEqual([24, 'pcs', 8]);
  });
});
